import {
  getLocalDateInTimeZone,
  getShiftedLocalDateInTimeZone,
  type SyncTrustSummary,
} from "@fantasy-fitness/scoring-engine";
import type { AppTab } from "./types.js";

export interface TimeZoneOption {
  value: string;
  label: string;
}

export const COMMON_TIMEZONES: readonly TimeZoneOption[] = [
  { value: "America/Los_Angeles", label: "Pacific Time (America/Los_Angeles)" },
  { value: "America/Phoenix", label: "Arizona / Phoenix — No DST (America/Phoenix)" },
  { value: "America/Denver", label: "Mountain Time (America/Denver)" },
  { value: "America/Chicago", label: "Central Time (America/Chicago)" },
  { value: "America/New_York", label: "Eastern Time (America/New_York)" },
  { value: "America/Anchorage", label: "Alaska Time (America/Anchorage)" },
  { value: "Pacific/Honolulu", label: "Hawaii Time (Pacific/Honolulu)" },
  { value: "Europe/London", label: "UK / London (Europe/London)" },
  { value: "Europe/Paris", label: "Central Europe (Europe/Paris)" },
  { value: "Asia/Tokyo", label: "Japan (Asia/Tokyo)" },
  { value: "Australia/Sydney", label: "Sydney (Australia/Sydney)" },
  { value: "UTC", label: "UTC" },
];

export function getTimeZoneOptions(currentTimeZone?: string): TimeZoneOption[] {
  const trimmed = currentTimeZone?.trim();
  if (!trimmed || COMMON_TIMEZONES.some((tz) => tz.value === trimmed)) {
    return [...COMMON_TIMEZONES];
  }
  return [{ value: trimmed, label: `Local (${trimmed})` }, ...COMMON_TIMEZONES];
}

export function getTodayLocalDate(
  timeZone: string,
  now: Date = new Date(),
  dayResetHour = 0,
): string {
  try {
    return getShiftedLocalDateInTimeZone(now.toISOString(), timeZone, dayResetHour);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function getDefaultSeasonStartMonday(timeZone: string, now: Date = new Date()): string {
  const todayYmd = getTodayLocalDate(timeZone, now);
  const noonUtc = new Date(`${todayYmd}T12:00:00.000Z`);
  if (Number.isNaN(noonUtc.getTime())) {
    return todayYmd;
  }
  const day = noonUtc.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const daysUntilMonday = (1 - day + 7) % 7;
  noonUtc.setUTCDate(noonUtc.getUTCDate() + daysUntilMonday);
  return noonUtc.toISOString().slice(0, 10);
}

export function formatCalendarDate(ymd: string, includeWeekday = true): string {
  const trimmed = ymd.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return ymd;
  }
  const parsed = new Date(`${trimmed}T12:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    return ymd;
  }
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    ...(includeWeekday ? { weekday: "short" } : {}),
    month: "short",
    day: "numeric",
  }).format(parsed);
}

export function formatCalendarRange(startYmd: string, endYmd: string): string {
  const startLabel = formatCalendarDate(startYmd, false);
  const endLabel = formatCalendarDate(endYmd, false);
  return `${startLabel} – ${endLabel}`;
}

export interface LockCountdownDisplay {
  locked: boolean;
  msRemaining: number;
  label: string;
  shortLabel: string;
}

export function formatLockCountdown(
  lockUtcIso: string,
  now: Date = new Date(),
): LockCountdownDisplay {
  const targetMs = Date.parse(lockUtcIso);
  if (Number.isNaN(targetMs)) {
    return { locked: false, msRemaining: 0, label: "Pending", shortLabel: "Pending" };
  }
  const diffMs = targetMs - now.getTime();
  if (diffMs <= 0) {
    return { locked: true, msRemaining: 0, label: "Locked", shortLabel: "Locked" };
  }
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) {
    return { locked: false, msRemaining: diffMs, label: "Locks in <1m", shortLabel: "<1m" };
  }
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days >= 1) {
    const short = hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    return { locked: false, msRemaining: diffMs, label: `Locks in ${short}`, shortLabel: short };
  }
  if (hours >= 1) {
    const short = minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    return { locked: false, msRemaining: diffMs, label: `Locks in ${short}`, shortLabel: short };
  }
  return {
    locked: false,
    msRemaining: diffMs,
    label: `Locks in ${minutes}m`,
    shortLabel: `${minutes}m`,
  };
}

export function formatLocalDateTime(utcIso: string, timeZone?: string): string {
  const parsed = new Date(utcIso);
  if (Number.isNaN(parsed.getTime())) {
    return utcIso;
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      ...(timeZone ? { timeZone } : {}),
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(parsed);
  } catch {
    return parsed.toLocaleString();
  }
}

export function formatShortLocalDate(utcIso: string, timeZone?: string): string {
  const parsed = new Date(utcIso);
  if (Number.isNaN(parsed.getTime())) {
    return utcIso;
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      ...(timeZone ? { timeZone } : {}),
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(parsed);
  } catch {
    return parsed.toLocaleString();
  }
}

export function formatIrPassCount(count: number): string {
  const normalized = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  return normalized === 1 ? "1 pass" : `${normalized} passes`;
}

export function isInAppWebView(userAgent: string, isNative = false): boolean {
  if (isNative || !userAgent) return false;
  return /(Instagram|FBAN|FBAV|BytedanceWebview|musical_ly|TikTok|Snapchat|\bLine\/|LinkedInApp|;\s*wv\b)/i.test(
    userAgent,
  );
}

export function describeSyncTrust(
  syncTrust: SyncTrustSummary | undefined,
  isLeagueMedian = false,
): { label: string; stampClass: string; detail: string } {
  if (isLeagueMedian) {
    return {
      label: "LEAGUE BENCHMARK",
      stampClass: "stamp stamp-dark",
      detail: "Weekly league median benchmark score",
    };
  }
  if (!syncTrust || syncTrust.tier === "no_data") {
    return {
      label: "NO DATA",
      stampClass: "stamp stamp-upcoming",
      detail: "No activity synced yet this week",
    };
  }
  const verifiedDays = syncTrust.oauthDays + syncTrust.watchDays;
  if (syncTrust.tier === "verified_oauth" || syncTrust.tier === "watch_synced") {
    return {
      label: "VERIFIED WATCH",
      stampClass: "stamp stamp-turf",
      detail: `${verifiedDays}d verified watch sync`,
    };
  }
  if (syncTrust.tier === "hybrid") {
    return {
      label: "HYBRID",
      stampClass: "stamp stamp-navy",
      detail: `${verifiedDays}d watch · ${syncTrust.patchedDays}d patched${
        syncTrust.manualDays > 0 ? ` · ${syncTrust.manualDays}d manual` : ""
      }`,
    };
  }
  return {
    label: "MANUAL",
    stampClass: "stamp stamp-correcting",
    detail: `${syncTrust.manualDays}d manual entry`,
  };
}

export function hoursMinutesToSleepMinutes(hours: number, minutes: number): number {
  const safeHours = Number.isFinite(hours) ? Math.max(0, Math.min(24, Math.trunc(hours))) : 0;
  const safeMinutes = Number.isFinite(minutes) ? Math.max(0, Math.min(59, Math.trunc(minutes))) : 0;
  return Math.min(1440, safeHours * 60 + safeMinutes);
}

export function sleepMinutesToHoursMinutes(totalMinutes: number): {
  hours: number;
  minutes: number;
} {
  const clamped = Number.isFinite(totalMinutes)
    ? Math.max(0, Math.min(1440, Math.round(totalMinutes)))
    : 0;
  return {
    hours: Math.floor(clamped / 60),
    minutes: clamped % 60,
  };
}

export function extractJoinCodeFromSearch(search: string): string | null {
  try {
    const raw = new URLSearchParams(search).get("join");
    const trimmed = raw?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

const VALID_APP_TABS: ReadonlySet<AppTab> = new Set<AppTab>([
  "leagues",
  "matchup",
  "ally-sync",
  "standings",
  "settings",
]);

export function extractTabFromSearch(search: string): AppTab | null {
  try {
    const raw = new URLSearchParams(search).get("tab");
    const normalized = raw?.trim().toLowerCase();
    if (!normalized || !VALID_APP_TABS.has(normalized as AppTab)) {
      return null;
    }
    return normalized as AppTab;
  } catch {
    return null;
  }
}

/**
 * Decides whether a signed-in member who landed on the bare app root (for example via the
 * marketing site's "Log in" button) should skip the Leagues list and go straight into their
 * league. Explicit deep links (`?tab=`, `?join=`, other paths) and the demo host are respected.
 */
export function shouldAutoEnterLeague(input: {
  pathname: string;
  search: string;
  isDemoHost: boolean;
  leagueCount: number;
}): boolean {
  if (input.isDemoHost || input.leagueCount < 1) {
    return false;
  }
  if (input.pathname !== "/" && input.pathname !== "") {
    return false;
  }
  try {
    const params = new URLSearchParams(input.search);
    return !params.has("tab") && !params.has("join");
  } catch {
    return false;
  }
}

const EXPLICIT_PROD_HOSTS: ReadonlySet<string> = new Set([
  "app.fantasyfitness.club",
  "fantasy-fitness.cloud.run",
]);

export function isDemoHostLocation(
  hostname: string,
  search: string,
  hostMode?: "app" | "demo",
  options?: { isNative?: boolean },
): boolean {
  const normalizedHost = hostname.trim().toLowerCase();
  if (EXPLICIT_PROD_HOSTS.has(normalizedHost)) {
    return false;
  }
  if (hostMode === "demo") {
    return true;
  }
  if (
    normalizedHost === "demo.fantasyfitness.club" ||
    normalizedHost === "try-fantasy-fitness.cloud.run" ||
    normalizedHost === "demo-fantasy-fitness.cloud.run"
  ) {
    return true;
  }
  if (options?.isNative) {
    return false;
  }
  if (normalizedHost === "localhost" || normalizedHost === "127.0.0.1") {
    try {
      return new URLSearchParams(search).get("demo") === "1";
    } catch {
      return false;
    }
  }
  return false;
}

export async function runWithFreshToken<T>(
  getToken: (forceRefresh?: boolean) => Promise<string>,
  fn: (token: string) => Promise<T>,
  isUnauthorizedError: (err: unknown) => boolean,
): Promise<T> {
  const initialToken = await getToken();
  try {
    return await fn(initialToken);
  } catch (err: unknown) {
    if (isUnauthorizedError(err)) {
      const refreshedToken = await getToken(true);
      return await fn(refreshedToken);
    }
    throw err;
  }
}

export function buildJoinShareUrl(origin: string, inviteCode: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return `${cleanOrigin}/?join=${encodeURIComponent(inviteCode.trim())}`;
}

export function buildAllyHypeMessage(params: {
  targetName: string;
  metricLabel: string;
  leagueName: string;
  weekNumber: number;
}): string {
  return `Week ${params.weekNumber} · ${params.leagueName}: Riding with ${params.targetName}'s ${params.metricLabel} in the FLEX slot. Lock it in before Monday!`;
}

const LEDGER_PROVENANCE_RANK: Record<string, number> = {
  oauth: 5,
  watch: 4,
  shortcut: 3,
  manual: 2,
  simulator: 1,
};

export interface LedgerSnapshotLike {
  userId: string;
  localDate: string;
  steps?: number | undefined;
  sleepMinutes?: number | undefined;
  zone2Minutes?: number | undefined;
  activeMinutes?: number | undefined;
  workoutMinutes?: number | undefined;
  vo2Max?: number | undefined;
  restingHr?: number | undefined;
  provenance: string;
  source?: string | undefined;
  updatedAt?: string | undefined;
}

export interface LedgerWorkoutLike {
  localDate?: string | undefined;
  startedAt: string;
  durationSec: number;
}

export interface ResolvedLedgerRow<T extends LedgerSnapshotLike = LedgerSnapshotLike> {
  snapshot: T;
  workoutCount: number;
  workoutMinutes: number;
}

export function resolvePersonalLedgerRows<T extends LedgerSnapshotLike>(params: {
  snapshots: readonly T[];
  workouts: readonly LedgerWorkoutLike[];
  timeZone: string;
  fallbackWorkoutCounts?: ReadonlyMap<string, number> | undefined;
  maxDays?: number | undefined;
}): ResolvedLedgerRow<T>[] {
  const byDate = new Map<string, T>();
  for (const snap of params.snapshots) {
    const existing = byDate.get(snap.localDate);
    if (!existing) {
      byDate.set(snap.localDate, snap);
      continue;
    }
    const newRank = LEDGER_PROVENANCE_RANK[snap.provenance] ?? 0;
    const oldRank = LEDGER_PROVENANCE_RANK[existing.provenance] ?? 0;
    if (
      newRank > oldRank ||
      (newRank === oldRank && (snap.updatedAt ?? "") >= (existing.updatedAt ?? ""))
    ) {
      byDate.set(snap.localDate, snap);
    }
  }

  const workoutCountByDate = new Map<string, number>();
  const workoutSecondsByDate = new Map<string, number>();
  for (const w of params.workouts) {
    const dateKey = w.localDate ?? getLocalDateInTimeZone(w.startedAt, params.timeZone);
    workoutCountByDate.set(dateKey, (workoutCountByDate.get(dateKey) ?? 0) + 1);
    workoutSecondsByDate.set(dateKey, (workoutSecondsByDate.get(dateKey) ?? 0) + w.durationSec);
  }

  const maxDays = params.maxDays ?? 7;
  return [...byDate.values()]
    .sort((a, b) => (a.localDate < b.localDate ? 1 : a.localDate > b.localDate ? -1 : 0))
    .slice(0, maxDays)
    .map((snapshot) => {
      const fromWorkoutsCount = workoutCountByDate.get(snapshot.localDate);
      const fromFallbackCount = params.fallbackWorkoutCounts?.get(snapshot.localDate);
      const workoutCount = fromWorkoutsCount ?? fromFallbackCount ?? 0;
      const secs = workoutSecondsByDate.get(snapshot.localDate);
      const workoutMinutes =
        secs !== undefined ? Math.round(secs / 60) : (snapshot.workoutMinutes ?? 0);
      return {
        snapshot,
        workoutCount,
        workoutMinutes,
      };
    });
}
