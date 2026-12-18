export interface TimeZoneOption {
  value: string;
  label: string;
}

export const COMMON_TIMEZONES: readonly TimeZoneOption[] = [
  { value: "America/Los_Angeles", label: "Pacific Time (America/Los_Angeles)" },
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

export function getTodayLocalDate(timeZone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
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
  return `WEEK ${params.weekNumber} ALLY FLEX (${params.leagueName}): I'm riding with ${params.targetName}'s ${params.metricLabel} this week — bring it home!`;
}
