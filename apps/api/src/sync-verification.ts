import type { Provenance } from "@fantasy-fitness/scoring-engine";
import type { AppStore } from "./store.js";

export type SyncVerificationMethod = "oauth" | "watch_token" | "snapshot";
export type WatchSyncSource = "apple_healthkit" | "health_connect";
export type SyncConnectionStatus = "verified" | "token_only_no_data" | "not_connected";

export interface SyncLatestPull {
  localDate: string;
  source: WatchSyncSource;
  steps: number;
  sleepMinutes: number;
  zone2Minutes: number;
  activeMinutes: number;
  workoutCount: number;
  restingHr: number | null;
  vo2Max: number | null;
}

export interface SyncVerificationStatus {
  checkedAt: string;
  status: SyncConnectionStatus;
  verified: boolean;
  activeSource: WatchSyncSource | null;
  activeDeviceLabel: string | null;
  lastDeviceSyncAt: string | null;
  watchSnapshotCount: number;
  watchWorkoutCount: number;
  latestPull: SyncLatestPull | null;
  // Backwards-compatible summary fields
  methods: SyncVerificationMethod[];
  /** Always empty: the Strava/Fitbit connectors are retired. Kept for older clients. */
  connectedProviders: string[];
  verifiedTokenCount: number;
  realSnapshotCount: number;
  latestSnapshotDate: string | null;
  latestProvenance: Provenance | null;
  verifiedAt: string | null;
}

function maxIso(current: string | null, candidate: string | undefined): string | null {
  if (!candidate) return current;
  if (!current) return candidate;
  const currentMs = Date.parse(current);
  const candidateMs = Date.parse(candidate);
  if (Number.isNaN(candidateMs)) return current;
  if (Number.isNaN(currentMs)) return candidate;
  return candidateMs > currentMs ? candidate : current;
}

function toWatchSyncSource(source: string): WatchSyncSource {
  return source === "health_connect" ? "health_connect" : "apple_healthkit";
}

export async function computeUserSyncVerification(
  store: AppStore,
  userId: string,
  nowUtcIso?: string,
): Promise<SyncVerificationStatus> {
  const checkedAt = nowUtcIso ?? new Date().toISOString();
  const [ingestTokens, snapshots, workouts] = await Promise.all([
    store.listIngestTokens(userId),
    store.listUserSnapshots(userId),
    store.listUserWorkouts(userId),
  ]);

  const activeTokens = ingestTokens.filter((t) => t.revokedAt === undefined);
  const verifiedTokens = activeTokens.filter((t) => t.lastUsedAt !== undefined);
  const watchSnapshots = snapshots.filter((s) => s.provenance === "watch");
  const watchWorkouts = workouts.filter((w) => w.provenance === "watch");

  let lastDeviceSyncAt: string | null = null;
  let activeDeviceLabel: string | null = null;
  let activeDeviceTimeMs = -1;

  for (const tok of verifiedTokens) {
    lastDeviceSyncAt = maxIso(lastDeviceSyncAt, tok.lastUsedAt);
    const ms = tok.lastUsedAt ? Date.parse(tok.lastUsedAt) : Number.NaN;
    if (!Number.isNaN(ms) && ms >= activeDeviceTimeMs) {
      activeDeviceTimeMs = ms;
      activeDeviceLabel = tok.label;
    }
  }

  if (activeDeviceLabel === null && activeTokens.length > 0) {
    for (const tok of activeTokens) {
      const ms = Date.parse(tok.createdAt);
      if (!Number.isNaN(ms) && ms >= activeDeviceTimeMs) {
        activeDeviceTimeMs = ms;
        activeDeviceLabel = tok.label;
      }
    }
    if (activeDeviceLabel === null) {
      activeDeviceLabel = activeTokens[0]?.label ?? null;
    }
  }

  let latestPull: SyncLatestPull | null = null;
  let latestProvenance: Provenance | null = null;

  const firstSnap = watchSnapshots[0];
  const firstWorkout = watchWorkouts[0];
  if (firstSnap) {
    let bestSnap = firstSnap;
    for (const snap of watchSnapshots.slice(1)) {
      if (snap.localDate > bestSnap.localDate) {
        bestSnap = snap;
      }
    }
    latestProvenance = bestSnap.provenance;
    latestPull = {
      localDate: bestSnap.localDate,
      source: toWatchSyncSource(bestSnap.source),
      steps: bestSnap.steps,
      sleepMinutes: bestSnap.sleepMinutes,
      zone2Minutes: bestSnap.zone2Minutes,
      activeMinutes: bestSnap.activeMinutes,
      workoutCount: bestSnap.workoutCount,
      restingHr: bestSnap.restingHr ?? null,
      vo2Max: bestSnap.vo2Max ?? null,
    };
  } else if (firstWorkout) {
    let bestWorkout = firstWorkout;
    let bestMs = Date.parse(bestWorkout.startedAt);
    for (const w of watchWorkouts.slice(1)) {
      const wMs = Date.parse(w.startedAt);
      if (
        (!Number.isNaN(wMs) && (Number.isNaN(bestMs) || wMs > bestMs)) ||
        (Number.isNaN(wMs) && Number.isNaN(bestMs) && w.startedAt > bestWorkout.startedAt)
      ) {
        bestWorkout = w;
        bestMs = wMs;
      }
    }
    const latestDate = bestWorkout.startedAt.slice(0, 10);
    const sameDayWorkouts = watchWorkouts.filter((w) => w.startedAt.slice(0, 10) === latestDate);
    const totalDurationSec = sameDayWorkouts.reduce((sum, w) => sum + w.durationSec, 0);
    latestProvenance = bestWorkout.provenance;
    latestPull = {
      localDate: latestDate,
      source: toWatchSyncSource(bestWorkout.source),
      steps: 0,
      sleepMinutes: 0,
      zone2Minutes: 0,
      activeMinutes: Math.round(totalDurationSec / 60),
      workoutCount: sameDayWorkouts.length,
      restingHr: null,
      vo2Max: null,
    };
  }

  const verified = watchSnapshots.length > 0 || watchWorkouts.length > 0;
  const status: SyncConnectionStatus = verified
    ? "verified"
    : activeTokens.length > 0
      ? "token_only_no_data"
      : "not_connected";

  const methods: SyncVerificationMethod[] = [];
  if (verified && verifiedTokens.length > 0) {
    methods.push("watch_token");
  }
  if (verified) {
    methods.push("snapshot");
  }

  return {
    checkedAt,
    status,
    verified,
    activeSource: latestPull?.source ?? null,
    activeDeviceLabel,
    lastDeviceSyncAt,
    watchSnapshotCount: watchSnapshots.length,
    watchWorkoutCount: watchWorkouts.length,
    latestPull,
    methods,
    connectedProviders: [],
    verifiedTokenCount: verifiedTokens.length,
    realSnapshotCount: watchSnapshots.length,
    latestSnapshotDate: latestPull?.localDate ?? null,
    latestProvenance,
    verifiedAt: verified ? lastDeviceSyncAt : null,
  };
}
