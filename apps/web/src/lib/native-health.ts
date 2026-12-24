import {
  Health,
  type HealthDataType,
  type HealthPlugin,
  type HealthSample,
  type Workout,
} from "@capgo/capacitor-health";
import {
  type NativeHealthDayPayload,
  type NativeHealthQuantitySample,
  type NativeHealthRawData,
  type NativeHealthSleepSample,
  type NativeHealthSource,
  type NativeHealthWorkoutSample,
  normalizeNativeHealthSamples,
} from "@fantasy-fitness/connectors/native-health";
import {
  addCalendarDays,
  assertValidDayResetHour,
  getShiftedLocalDateInTimeZone,
  localDateTimeToUtcIso,
} from "@fantasy-fitness/scoring-engine";
import {
  type BackgroundHealthSyncConfig,
  configureBackgroundHealthSync,
  type NativeDailyStepBucket,
  type NativeManualEntryWindow,
  type ReadDailyStepsOptions,
  readNativeDailySteps,
  readNativeManualEntries,
} from "./background-sync.js";
import {
  ensureNativeSyncToken,
  getApiBaseUrl,
  getLastNativeSyncAt,
  getNativePlatform,
  isNativeApp,
  type NativePlatformName,
  setLastNativeSyncAt,
  setNativeWatchConnected,
} from "./native-platform.js";

// Opening the app syncs again once 15 minutes have passed (background syncs fill the gaps between).
export const NATIVE_SYNC_THROTTLE_MS = 15 * 60 * 1000;
const ROLLING_SYNC_DAYS = 7;
const MAX_WORKOUT_PAGES = 5;
const STEP_SOURCE_SAMPLE_LIMIT = 1000;

// Only what scoring uses and every supported watch provides. Exercise minutes (Apple only) and VO2 Max
// (too few watches) are not requested: Active and Zone 2 minutes come from recorded workouts.
const READ_SCOPES: HealthDataType[] = [
  "steps",
  "sleep",
  "workouts",
  "heartRate",
  "restingHeartRate",
];

export function getNativeReadScopes(_platform: NativePlatformName): HealthDataType[] {
  return READ_SCOPES;
}

export interface NativeHealthAvailability {
  available: boolean;
  platform: NativePlatformName;
  source: NativeHealthSource | null;
  reason?: string | undefined;
}

/** What one health data type returned from the OS on the last sync (counts only, never values). */
export interface NativeHealthReadReportEntry {
  type: NativeHealthReadType;
  /** Raw records the OS returned (day buckets for steps). */
  count: number;
  /** Apps that wrote the records, e.g. "Connect" (Garmin) or "Apple Watch". */
  sources: string[];
  /** Set when the read failed; the sync carries on with the other types. */
  error?: string | undefined;
  /** Start time of the newest record, so a missing night or a stalled watch app shows up. */
  latestAt?: string | undefined;
}

/** One day's totals from the last on-device sync. */
export type NativeHealthDayTotals = NativeHealthDayPayload;

export type NativeHealthReadType =
  "steps" | "sleep" | "workouts" | "heartRate" | "restingHeartRate";

export interface NativeHealthSyncSummary {
  skipped: boolean;
  skipReason?: "not_native" | "throttled" | "no_data" | "cancelled" | undefined;
  source: NativeHealthSource | null;
  daysSynced: number;
  workoutsSynced: number;
  skippedLockedCount: number;
  syncedAt: string | null;
  /** Per-type read results from this sync; absent when the sync never read the OS. */
  readReport?: NativeHealthReadReportEntry[] | undefined;
  /** Daily totals this sync built, oldest first, so every day is visible rather than only today. */
  days?: NativeHealthDayTotals[] | undefined;
}

export interface NativeHealthSyncDeps {
  isNative: () => boolean;
  getPlatform: () => NativePlatformName;
  healthPlugin: Pick<
    HealthPlugin,
    | "isAvailable"
    | "requestAuthorization"
    | "queryAggregated"
    | "readSamples"
    | "queryWorkouts"
    | "openHealthConnectSettings"
  >;
  getApiBaseUrl: () => string;
  fetchFn: typeof fetch;
  getLastSyncAt: (expectedUid?: string) => Promise<string | null>;
  setLastSyncAt: (iso: string, uid?: string) => Promise<void>;
  setWatchConnected: (connected: boolean, uid?: string) => Promise<void>;
  ensureToken: (
    getFirebaseIdToken: () => Promise<string>,
    forceRotate?: boolean,
    userId?: string,
    rejectedToken?: string,
  ) => Promise<string>;
  now: () => Date;
  /** Hands the native background sync what it needs after a foreground sync. Optional in tests. */
  configureBackgroundSync?: (config: BackgroundHealthSyncConfig) => Promise<void>;
  /**
   * Native daily steps (reset-hour days, hand-entered steps left out). Resolves null when the
   * native method is missing, and the health plugin's hourly totals are used instead.
   */
  readDailySteps?: (options: ReadDailyStepsOptions) => Promise<NativeDailyStepBucket[] | null>;
  /** Native list of hand-entered sleep/workout windows; null when the native method is missing. */
  readManualEntries?: (options: {
    startDate: string;
    endDate: string;
  }) => Promise<NativeManualEntryWindow[] | null>;
}

function getDefaultDeps(): NativeHealthSyncDeps {
  return {
    isNative: isNativeApp,
    getPlatform: getNativePlatform,
    healthPlugin: Health,
    getApiBaseUrl,
    fetchFn: (...args) => fetch(...args),
    getLastSyncAt: getLastNativeSyncAt,
    setLastSyncAt: setLastNativeSyncAt,
    setWatchConnected: setNativeWatchConnected,
    ensureToken: (getFirebaseIdToken, forceRotate, userId, rejectedToken) =>
      ensureNativeSyncToken(getFirebaseIdToken, getNativePlatform(), {
        forceRotate,
        rejectedToken,
        userId,
      }),
    now: () => new Date(),
    configureBackgroundSync: configureBackgroundHealthSync,
    readDailySteps: readNativeDailySteps,
    readManualEntries: readNativeManualEntries,
  };
}

function resolveHealthSource(platform: NativePlatformName): NativeHealthSource | null {
  if (platform === "ios") return "apple_healthkit";
  if (platform === "android") return "health_connect";
  return null;
}

function extractEntryMetadata(record: unknown): {
  wasUserEntered?: boolean | undefined;
  recordingMethod?: string | undefined;
} {
  if (!record || typeof record !== "object") return {};
  const obj = record as Record<string, unknown>;
  const meta =
    obj.metadata && typeof obj.metadata === "object"
      ? (obj.metadata as Record<string, unknown>)
      : null;

  const rawUserEntered = obj.wasUserEntered ?? meta?.wasUserEntered ?? meta?.HKWasUserEntered;
  const normalizedUserEntered =
    typeof rawUserEntered === "string" ? rawUserEntered.trim().toLowerCase() : "";
  // iOS Health.swift serializes HKMetadataKeyWasUserEntered as string "1"
  const wasUserEntered =
    rawUserEntered === true ||
    rawUserEntered === 1 ||
    normalizedUserEntered === "true" ||
    normalizedUserEntered === "1" ||
    normalizedUserEntered === "yes";

  const rawMethod = obj.recordingMethod ?? meta?.recordingMethod;
  let recordingMethod: string | undefined;
  // Android Health Connect Metadata.RECORDING_METHOD_MANUAL_ENTRY === 3
  if (rawMethod === 3 || rawMethod === "3") {
    recordingMethod = "manual";
  } else if (typeof rawMethod === "string" && rawMethod.trim().length > 0) {
    recordingMethod = rawMethod.trim();
  }

  return {
    ...(wasUserEntered ? { wasUserEntered: true } : {}),
    ...(recordingMethod !== undefined ? { recordingMethod } : {}),
  };
}

function mapSleepSamples(samples: HealthSample[]): NativeHealthSleepSample[] {
  const out: NativeHealthSleepSample[] = [];
  for (const sample of samples) {
    const meta = extractEntryMetadata(sample);
    if (sample.hasStageData && Array.isArray(sample.stages) && sample.stages.length > 0) {
      for (const stage of sample.stages) {
        out.push({
          startDate: stage.startDate,
          endDate: stage.endDate,
          stage: stage.stage,
          ...(sample.sourceName ? { sourceName: sample.sourceName } : {}),
          ...meta,
        });
      }
      continue;
    }
    // Skip records lacking stage data and an explicit sleepState so Android OUT_OF_BED/UNKNOWN
    // records are never defaulted to asleep downstream.
    if (sample.sleepState === undefined) {
      continue;
    }
    out.push({
      startDate: sample.startDate,
      endDate: sample.endDate,
      stage: sample.sleepState,
      ...(sample.sourceName ? { sourceName: sample.sourceName } : {}),
      ...meta,
    });
  }
  return out;
}

function mapQuantitySamples(samples: HealthSample[]): NativeHealthQuantitySample[] {
  return samples.map((sample) => ({
    startDate: sample.startDate,
    endDate: sample.endDate,
    value: sample.value,
    ...(sample.sourceName ? { sourceName: sample.sourceName } : {}),
    ...extractEntryMetadata(sample),
  }));
}

const MANUAL_MATCH_SLACK_MS = 1000;

/** Flags samples that fall inside a hand-entered window of the same kind, so scoring skips them. */
export function markManual<
  T extends { startDate?: string | undefined; endDate?: string | undefined },
>(
  samples: T[],
  windows: NativeManualEntryWindow[] | null,
  kind: NativeManualEntryWindow["kind"],
): Array<T & { wasUserEntered?: boolean }> {
  const spans = (windows ?? [])
    .filter((w) => w.kind === kind)
    .map((w) => ({ start: Date.parse(w.startDate), end: Date.parse(w.endDate) }))
    .filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end));
  if (spans.length === 0) return samples;
  return samples.map((sample) => {
    const start = Date.parse(sample.startDate ?? "");
    const end = Date.parse(sample.endDate ?? "");
    if (!Number.isFinite(start) || !Number.isFinite(end)) return sample;
    const manual = spans.some(
      (w) => start >= w.start - MANUAL_MATCH_SLACK_MS && end <= w.end + MANUAL_MATCH_SLACK_MS,
    );
    return manual ? { ...sample, wasUserEntered: true } : sample;
  });
}

function mapWorkouts(workouts: Workout[]): NativeHealthWorkoutSample[] {
  return workouts.map((workout) => ({
    ...(workout.platformId ? { externalId: workout.platformId } : {}),
    type: workout.workoutType,
    startDate: workout.startDate,
    endDate: workout.endDate,
    ...(Number.isFinite(workout.duration) && workout.duration > 0
      ? { durationSec: workout.duration }
      : {}),
    ...(workout.totalEnergyBurned !== undefined ? { activeKcal: workout.totalEnergyBurned } : {}),
    ...(workout.sourceName ? { sourceName: workout.sourceName } : {}),
    ...extractEntryMetadata(workout),
  }));
}

export async function checkNativeHealthAvailability(
  customDeps?: Partial<NativeHealthSyncDeps>,
): Promise<NativeHealthAvailability> {
  const deps = { ...getDefaultDeps(), ...customDeps };
  const platform = deps.getPlatform();
  const source = resolveHealthSource(platform);
  if (!deps.isNative() || !source) {
    return {
      available: false,
      platform,
      source: null,
      reason: "Install the Scrimmage iOS or Android app to sync directly from your watch.",
    };
  }
  try {
    const result = await deps.healthPlugin.isAvailable();
    return {
      available: result.available,
      platform,
      source,
      ...(result.reason ? { reason: result.reason } : {}),
    };
  } catch (err) {
    return {
      available: false,
      platform,
      source,
      reason: err instanceof Error ? err.message : "Health service is unavailable on this device.",
    };
  }
}

export async function requestNativeHealthPermissions(
  customDeps?: Partial<NativeHealthSyncDeps>,
): Promise<{ granted: boolean; deniedScopes: string[]; openSettingsAvailable: boolean }> {
  const deps = { ...getDefaultDeps(), ...customDeps };
  const platform = deps.getPlatform();
  const scopes = getNativeReadScopes(platform);
  if (!deps.isNative()) {
    return { granted: false, deniedScopes: [...scopes], openSettingsAvailable: false };
  }
  // Strictly read-only scopes — Scrimmage never requests write access
  const status = await deps.healthPlugin.requestAuthorization({
    read: scopes,
  });
  const granted =
    READ_SCOPES.some((s) => status.readAuthorized.includes(s)) ||
    // iOS HealthKit does not expose read-authorization denial directly; treat any non-denied core scope as allowed (WHOOP-safe when steps is toggled off)
    (platform === "ios" && READ_SCOPES.some((s) => !status.readDenied.includes(s)));
  return {
    granted,
    deniedScopes: status.readDenied,
    openSettingsAvailable: platform === "android",
  };
}

export async function openNativeHealthSettings(
  customDeps?: Partial<NativeHealthSyncDeps>,
): Promise<void> {
  const deps = { ...getDefaultDeps(), ...customDeps };
  if (deps.isNative() && deps.getPlatform() === "android") {
    await deps.healthPlugin.openHealthConnectSettings();
  }
}

function buildAlignedRollingWindow(
  nowDate: Date,
  timeZone: string,
  dayResetHour?: number,
): { startIso: string; endIso: string; dayWindows: Array<{ startIso: string; endIso: string }> } {
  const resetHour = assertValidDayResetHour(dayResetHour ?? 0);
  const nowMs = nowDate.getTime();
  const endIso = nowDate.toISOString();
  const todayLocal = getShiftedLocalDateInTimeZone(endIso, timeZone, resetHour);
  const startLocalDate = addCalendarDays(todayLocal, -(ROLLING_SYNC_DAYS - 1));
  const startIso = localDateTimeToUtcIso(startLocalDate, resetHour, 0, 0, timeZone);

  const dayWindows: Array<{ startIso: string; endIso: string }> = [];
  for (let i = 0; i < ROLLING_SYNC_DAYS; i++) {
    const dayDate = addCalendarDays(startLocalDate, i);
    const nextDayDate = addCalendarDays(dayDate, 1);
    const dayStartIso = localDateTimeToUtcIso(dayDate, resetHour, 0, 0, timeZone);
    if (Date.parse(dayStartIso) >= nowMs) continue;
    const rawDayEndIso = localDateTimeToUtcIso(nextDayDate, resetHour, 0, 0, timeZone);
    const dayEndIso = Date.parse(rawDayEndIso) > nowMs ? endIso : rawDayEndIso;
    dayWindows.push({ startIso: dayStartIso, endIso: dayEndIso });
  }
  return { startIso, endIso, dayWindows };
}

type StepAggResult = Awaited<ReturnType<HealthPlugin["queryAggregated"]>>;

/**
 * Steps per day for the window. Prefers the app's native reader, whose days start at the league's
 * reset hour and which leaves out hand-entered steps. Without it (older builds), falls back to the
 * health plugin's hourly totals so each hour still lands on the right league day.
 */
async function readStepBuckets(
  deps: NativeHealthSyncDeps,
  startIso: string,
  endIso: string,
  timeZone: string,
): Promise<StepAggResult> {
  const native = deps.readDailySteps
    ? await deps.readDailySteps({ startDate: startIso, endDate: endIso, timeZone })
    : null;
  if (native !== null) {
    return {
      samples: native.map((b) => ({
        startDate: b.startDate,
        endDate: b.endDate,
        value: b.count,
        values: { sum: b.count },
        unit: "count",
      })),
    };
  }
  return deps.healthPlugin.queryAggregated({
    dataType: "steps",
    startDate: startIso,
    endDate: endIso,
    bucket: "hour",
    aggregation: "sum",
  });
}

async function collectRawHealthWindow(
  deps: NativeHealthSyncDeps,
  startIso: string,
  endIso: string,
  dayWindows: Array<{ startIso: string; endIso: string }>,
  timeZone: string,
): Promise<{
  raw: NativeHealthRawData;
  hadReadError: boolean;
  readReport: NativeHealthReadReportEntry[];
}> {
  let readErrors = 0;
  const errorsByType = new Map<NativeHealthReadType, string>();
  const recordReadError =
    <T>(type: NativeHealthReadType, fallback: T) =>
    (err: unknown): T => {
      readErrors += 1;
      if (!errorsByType.has(type)) errorsByType.set(type, describeReadError(err));
      return fallback;
    };

  type AggResult = Awaited<ReturnType<HealthPlugin["queryAggregated"]>>;
  const emptyAgg: AggResult = { samples: [] };

  const [stepsRes, stepSourceRes, sleepRes, hrDayResults, rhrRes] = await Promise.all([
    readStepBuckets(deps, startIso, endIso, timeZone).catch(recordReadError("steps", emptyAgg)),
    // Day buckets carry no source, so read raw step records to show who wrote them: steps from the
    // iPhone alone mean the watch app is not writing steps. Report-only; failures never fail the sync.
    deps.healthPlugin
      .readSamples({
        dataType: "steps",
        startDate: startIso,
        endDate: endIso,
        limit: STEP_SOURCE_SAMPLE_LIMIT,
        ascending: false,
      })
      .catch(() => ({ samples: [] as HealthSample[] })),
    deps.healthPlugin
      .readSamples({
        dataType: "sleep",
        startDate: startIso,
        endDate: endIso,
        // Apple Watch + Garmin + iPhone in-bed samples can exceed 100/night; a low cap drops the newest nights.
        limit: 5000,
        ascending: true,
      })
      .catch(recordReadError("sleep", { samples: [] as HealthSample[] })),
    // Query heart rate per local calendar day descending so newest workouts/Zone 2 never truncate
    Promise.all(
      dayWindows.map((win) =>
        deps.healthPlugin
          .readSamples({
            dataType: "heartRate",
            startDate: win.startIso,
            endDate: win.endIso,
            limit: 5000,
            ascending: false,
          })
          .catch(recordReadError("heartRate", { samples: [] as HealthSample[] })),
      ),
    ),
    deps.healthPlugin
      .readSamples({
        dataType: "restingHeartRate",
        startDate: startIso,
        endDate: endIso,
        limit: 50,
        ascending: true,
      })
      .catch(recordReadError("restingHeartRate", { samples: [] as HealthSample[] })),
  ]);

  // The health plugin never flags hand-entered sleep or workouts, so ask the app's native code.
  // A failure here is a read error (rather than letting typed-in data score).
  const manualWindows = deps.readManualEntries
    ? await deps
        .readManualEntries({ startDate: startIso, endDate: endIso })
        .catch(recordReadError("sleep", [] as NativeManualEntryWindow[]))
    : null;

  const allHeartRateSamples: HealthSample[] = [];
  for (const res of hrDayResults) {
    allHeartRateSamples.push(...res.samples);
  }

  const allWorkouts: Workout[] = [];
  let anchor: string | undefined;
  for (let page = 0; page < MAX_WORKOUT_PAGES; page++) {
    let workoutPageFailed = false;
    const workoutRes = await deps.healthPlugin
      .queryWorkouts({
        startDate: startIso,
        endDate: endIso,
        limit: 200,
        ascending: true,
        ...(anchor ? { anchor } : {}),
      })
      .catch((err: unknown) => {
        workoutPageFailed = true;
        readErrors += 1;
        if (!errorsByType.has("workouts")) errorsByType.set("workouts", describeReadError(err));
        return { workouts: [] as Workout[], anchor: undefined };
      });
    if (workoutPageFailed) break;
    allWorkouts.push(...workoutRes.workouts);
    if (!workoutRes.anchor || workoutRes.workouts.length === 0) break;
    anchor = workoutRes.anchor;
  }

  const entry = (
    type: NativeHealthReadType,
    records: ReadonlyArray<{ sourceName?: string | undefined; startDate?: string | undefined }>,
    count = records.length,
  ): NativeHealthReadReportEntry => {
    const sources = [
      ...new Set(
        records
          .map((r) => (typeof r.sourceName === "string" ? r.sourceName.trim() : ""))
          .filter((name) => name.length > 0),
      ),
    ].slice(0, 5);
    const error = errorsByType.get(type);
    const latestAt = newestStartDate(records);
    return {
      type,
      count,
      sources,
      ...(error !== undefined ? { error } : {}),
      ...(latestAt !== undefined ? { latestAt } : {}),
    };
  };
  const readReport: NativeHealthReadReportEntry[] = [
    entry(
      "steps",
      stepSourceRes.samples,
      stepsRes.samples.filter((s) => (s.values?.sum ?? s.value) > 0).length,
    ),
    entry("sleep", sleepRes.samples),
    entry("workouts", allWorkouts),
    entry("heartRate", allHeartRateSamples),
    entry("restingHeartRate", rhrRes.samples),
  ];

  return {
    hadReadError: readErrors > 0,
    readReport,
    raw: {
      steps: stepsRes.samples.map((s) => ({
        startDate: s.startDate,
        endDate: s.endDate,
        count: s.values.sum ?? s.value,
        ...extractEntryMetadata(s),
      })),
      sleep: markManual(mapSleepSamples(sleepRes.samples), manualWindows, "sleep"),
      workouts: markManual(mapWorkouts(allWorkouts), manualWindows, "workout"),
      heartRate: mapQuantitySamples(allHeartRateSamples),
      restingHr: mapQuantitySamples(rhrRes.samples),
    },
  };
}

function newestStartDate(
  records: ReadonlyArray<{ startDate?: string | undefined }>,
): string | undefined {
  let newestMs = Number.NEGATIVE_INFINITY;
  let newest: string | undefined;
  for (const record of records) {
    const ms = typeof record.startDate === "string" ? Date.parse(record.startDate) : Number.NaN;
    if (Number.isFinite(ms) && ms > newestMs) {
      newestMs = ms;
      newest = new Date(ms).toISOString();
    }
  }
  return newest;
}

function describeReadError(err: unknown): string {
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return msg.trim().slice(0, 160) || "Read failed";
}

function cancelledSummary(source: NativeHealthSource): NativeHealthSyncSummary {
  return {
    skipped: true,
    skipReason: "cancelled",
    source,
    daysSynced: 0,
    workoutsSynced: 0,
    skippedLockedCount: 0,
    syncedAt: null,
  };
}

export async function syncNativeWatchHealth(params: {
  getFirebaseIdToken: () => Promise<string>;
  timeZone: string;
  dayResetHour?: number | undefined;
  userId?: string | undefined;
  force?: boolean | undefined;
  isStale?: (() => boolean) | undefined;
  deps?: Partial<NativeHealthSyncDeps> | undefined;
}): Promise<NativeHealthSyncSummary> {
  const deps = { ...getDefaultDeps(), ...params.deps };
  const platform = deps.getPlatform();
  const source = resolveHealthSource(platform);
  if (!deps.isNative() || !source) {
    return {
      skipped: true,
      skipReason: "not_native",
      source: null,
      daysSynced: 0,
      workoutsSynced: 0,
      skippedLockedCount: 0,
      syncedAt: null,
    };
  }

  const nowDate = deps.now();
  const nowMs = nowDate.getTime();
  const resetHour = assertValidDayResetHour(params.dayResetHour ?? 0);
  if (!params.force) {
    const lastSyncIso = await deps.getLastSyncAt(params.userId);
    if (params.isStale?.()) return cancelledSummary(source);
    if (lastSyncIso) {
      const lastMs = Date.parse(lastSyncIso);
      if (Number.isFinite(lastMs)) {
        if (lastMs > nowMs) {
          return {
            skipped: true,
            skipReason: "throttled",
            source,
            daysSynced: 0,
            workoutsSynced: 0,
            skippedLockedCount: 0,
            syncedAt: lastSyncIso,
          };
        }
        const todayLocal = getShiftedLocalDateInTimeZone(
          nowDate.toISOString(),
          params.timeZone,
          resetHour,
        );
        const lastLocal = getShiftedLocalDateInTimeZone(lastSyncIso, params.timeZone, resetHour);
        if (lastLocal === todayLocal && nowMs - lastMs < NATIVE_SYNC_THROTTLE_MS) {
          return {
            skipped: true,
            skipReason: "throttled",
            source,
            daysSynced: 0,
            workoutsSynced: 0,
            skippedLockedCount: 0,
            syncedAt: lastSyncIso,
          };
        }
      }
    }
  }

  const { startIso, endIso, dayWindows } = buildAlignedRollingWindow(
    nowDate,
    params.timeZone,
    params.dayResetHour,
  );
  const { raw, hadReadError, readReport } = await collectRawHealthWindow(
    deps,
    startIso,
    endIso,
    dayWindows,
    params.timeZone,
  );
  if (params.isStale?.()) return cancelledSummary(source);

  const normalized = normalizeNativeHealthSamples(raw, {
    source,
    timeZone: params.timeZone,
    dayResetHour: params.dayResetHour,
  });

  if (normalized.batches.length === 0) {
    if (hadReadError) {
      throw new Error("Unable to read watch health data. Check permissions and try again.");
    }
    return {
      skipped: true,
      skipReason: "no_data",
      source,
      daysSynced: 0,
      workoutsSynced: 0,
      skippedLockedCount: 0,
      syncedAt: null,
      readReport,
      days: normalized.days,
    };
  }

  let syncToken = await deps.ensureToken(params.getFirebaseIdToken, false, params.userId);
  if (params.isStale?.()) return cancelledSummary(source);

  let daysSynced = 0;
  let workoutsSynced = 0;
  let skippedLockedCount = 0;
  const apiBase = deps.getApiBaseUrl();

  for (const batch of normalized.batches) {
    let retriedAuth = false;
    while (true) {
      if (params.isStale?.()) return cancelledSummary(source);
      const res = await deps.fetchFn(`${apiBase}/api/ingest/metrics`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${syncToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(batch),
      });
      if (params.isStale?.()) return cancelledSummary(source);
      if (res.status === 401 && !retriedAuth) {
        retriedAuth = true;
        // Another sync may already have replaced the token; ensureToken reuses that one if so.
        syncToken = await deps.ensureToken(
          params.getFirebaseIdToken,
          true,
          params.userId,
          syncToken,
        );
        continue;
      }
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        error?: string;
        snapshotsUpserted?: number;
        workoutsUpserted?: number;
        skippedLockedCount?: number;
      };
      if (res.status === 409 && body.code === "FINALIZED_WEEK_LOCKED") {
        // Older chunk falls entirely in a finalized week; keep syncing newer live chunks
        skippedLockedCount += batch.days.length + (batch.workouts?.length ?? 0);
        break;
      }
      if (!res.ok) {
        throw new Error(body.error ?? `Watch sync failed (${res.status}).`);
      }
      daysSynced += body.snapshotsUpserted ?? 0;
      workoutsSynced += body.workoutsUpserted ?? 0;
      skippedLockedCount += body.skippedLockedCount ?? 0;
      break;
    }
  }

  if (params.isStale?.()) return cancelledSummary(source);

  const syncedAt = nowDate.toISOString();
  if (!hadReadError) {
    await deps.setLastSyncAt(syncedAt, params.userId);
    await deps.setWatchConnected(true, params.userId);
    await deps
      .configureBackgroundSync?.({
        apiBaseUrl: apiBase,
        token: syncToken,
        timeZone: params.timeZone,
        dayResetHour: resetHour,
      })
      .catch(() => undefined);
  }
  return {
    skipped: false,
    source,
    daysSynced,
    workoutsSynced,
    skippedLockedCount,
    syncedAt,
    readReport,
    days: normalized.days,
  };
}
