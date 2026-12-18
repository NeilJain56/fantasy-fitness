import type { MatchupWindowStatus, WeekWindow } from "./types.js";

const LOCAL_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_HOUR = 3_600_000;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getDateTimePartsFormatter(timeZone: string): Intl.DateTimeFormat {
  if (!isValidTimeZone(timeZone)) {
    throw new RangeError(`Invalid IANA timezone: "${timeZone}".`);
  }
  const existing = formatterCache.get(timeZone);
  if (existing) {
    return existing;
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  formatterCache.set(timeZone, formatter);
  return formatter;
}

function parseLocalDateParts(localDate: string): { year: number; month: number; day: number } {
  const match = LOCAL_DATE_REGEX.exec(localDate);
  if (!match) {
    throw new RangeError(`Invalid localDate format "${localDate}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() !== month - 1 ||
    utcCheck.getUTCDate() !== day
  ) {
    throw new RangeError(`Non-existent calendar date "${localDate}".`);
  }
  return { year, month, day };
}

function formatUtcDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isValidLocalDate(localDate: string): boolean {
  if (typeof localDate !== "string") {
    return false;
  }
  const match = LOCAL_DATE_REGEX.exec(localDate);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcCheck = new Date(Date.UTC(year, month - 1, day));
  return (
    utcCheck.getUTCFullYear() === year &&
    utcCheck.getUTCMonth() === month - 1 &&
    utcCheck.getUTCDate() === day
  );
}

export function isValidTimeZone(timeZone: string): boolean {
  if (typeof timeZone !== "string" || timeZone.trim().length === 0) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function addCalendarDays(localDate: string, deltaDays: number): string {
  if (!Number.isInteger(deltaDays)) {
    throw new RangeError(`deltaDays must be an integer, received ${deltaDays}.`);
  }
  const { year, month, day } = parseLocalDateParts(localDate);
  const date = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatUtcDate(date);
}

export function getMondayOnOrBefore(localDate: string): string {
  const { year, month, day } = parseLocalDateParts(localDate);
  const date = new Date(Date.UTC(year, month - 1, day));
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return addCalendarDays(localDate, -daysSinceMonday);
}

function getZonedDateParts(
  utcMs: number,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const formatter = getDateTimePartsFormatter(timeZone);
  const parts = formatter.formatToParts(new Date(utcMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    const val = Number(part.value);
    if (part.type === "year") year = val;
    else if (part.type === "month") month = val;
    else if (part.type === "day") day = val;
    else if (part.type === "hour") hour = val === 24 ? 0 : val;
    else if (part.type === "minute") minute = val;
    else if (part.type === "second") second = val;
  }

  return { year, month, day, hour, minute, second };
}

export function getLocalDateInTimeZone(isoTimestamp: string, timeZone: string): string {
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`Invalid ISO timestamp "${isoTimestamp}".`);
  }
  const parts = getZonedDateParts(ms, timeZone);
  const y = String(parts.year).padStart(4, "0");
  const m = String(parts.month).padStart(2, "0");
  const d = String(parts.day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function assertValidDayResetHour(dayResetHour: number): number {
  if (!Number.isInteger(dayResetHour) || dayResetHour < 0 || dayResetHour > 12) {
    throw new RangeError(`dayResetHour must be an integer between 0 and 12, got ${dayResetHour}.`);
  }
  return dayResetHour;
}

export function getShiftedLocalDateInTimeZone(
  isoTimestamp: string,
  timeZone: string,
  dayResetHour = 0,
): string {
  const reset = assertValidDayResetHour(dayResetHour);
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`Invalid ISO timestamp "${isoTimestamp}".`);
  }
  const parts = getZonedDateParts(ms, timeZone);
  const localDate = `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  return parts.hour < reset ? addCalendarDays(localDate, -1) : localDate;
}

export function localDateTimeToUtcIso(
  localDate: string,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): string {
  const { year, month, day } = parseLocalDateParts(localDate);
  if (
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59 ||
    !Number.isInteger(second) ||
    second < 0 ||
    second > 59
  ) {
    throw new RangeError(`Invalid wall time ${hour}:${minute}:${second}.`);
  }

  // Validate timezone eagerly before iterating.
  getDateTimePartsFormatter(timeZone);

  const targetAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  let guessMs = targetAsUtcMs;
  const seenGuesses = new Set<number>();

  for (let i = 0; i < 6; i++) {
    const observed = getZonedDateParts(guessMs, timeZone);
    const observedAsUtcMs = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
    );
    const diffMs = targetAsUtcMs - observedAsUtcMs;
    if (diffMs === 0) {
      return new Date(guessMs).toISOString();
    }
    const nextGuessMs = guessMs + diffMs;
    // Detect wall-time gap oscillation (e.g. midnight spring-forward 23:00 <-> 01:00)
    // and settle on the first valid post-gap instant where observed >= target.
    if (seenGuesses.has(nextGuessMs)) {
      const candidateMs = Math.max(guessMs, nextGuessMs);
      const candidateObserved = getZonedDateParts(candidateMs, timeZone);
      const candidateUtcMs = Date.UTC(
        candidateObserved.year,
        candidateObserved.month - 1,
        candidateObserved.day,
        candidateObserved.hour,
        candidateObserved.minute,
        candidateObserved.second,
      );
      if (candidateUtcMs >= targetAsUtcMs) {
        return new Date(candidateMs).toISOString();
      }
      guessMs = candidateMs;
      break;
    }
    seenGuesses.add(guessMs);
    guessMs = nextGuessMs;
  }

  return new Date(guessMs).toISOString();
}

function parseFiniteUtcMs(isoTimestamp: string, label: string): number {
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`Invalid ${label} timestamp "${isoTimestamp}".`);
  }
  return ms;
}

export interface BuildSeasonWeeksInput {
  seasonStartDate: string;
  totalWeeks?: number | undefined;
  timeZone: string;
  statCorrectionHours?: number | undefined;
}

export function buildSeasonWeeks(input: BuildSeasonWeeksInput): WeekWindow[] {
  const totalWeeks = input.totalWeeks ?? 16;
  const statCorrectionHours = input.statCorrectionHours ?? 36;

  if (!Number.isInteger(totalWeeks) || totalWeeks < 1 || totalWeeks > 52) {
    throw new RangeError(`totalWeeks must be an integer between 1 and 52, got ${totalWeeks}.`);
  }
  if (
    !Number.isFinite(statCorrectionHours) ||
    statCorrectionHours < 0 ||
    statCorrectionHours > 168
  ) {
    throw new RangeError(
      `statCorrectionHours must be between 0 and 168, got ${statCorrectionHours}.`,
    );
  }
  if (!isValidTimeZone(input.timeZone)) {
    throw new RangeError(`Invalid IANA timezone: "${input.timeZone}".`);
  }

  const week1Monday = getMondayOnOrBefore(input.seasonStartDate);
  const weeks: WeekWindow[] = [];

  for (let idx = 0; idx < totalWeeks; idx++) {
    const startLocalDate = addCalendarDays(week1Monday, idx * 7);
    const localDates: string[] = [];
    for (let d = 0; d < 7; d++) {
      localDates.push(addCalendarDays(startLocalDate, d));
    }
    const endLocalDate = localDates[6] as string;
    const nextMondayLocalDate = addCalendarDays(startLocalDate, 7);

    const windowStartUtc = localDateTimeToUtcIso(startLocalDate, 0, 0, 0, input.timeZone);
    const windowEndUtc = localDateTimeToUtcIso(nextMondayLocalDate, 0, 0, 0, input.timeZone);
    const startMs = Date.parse(windowStartUtc);
    const endMs = Date.parse(windowEndUtc);
    const durationHours = Math.round(((endMs - startMs) / MS_PER_HOUR) * 100) / 100;
    const statCorrectionEndsAtUtc = new Date(
      endMs + statCorrectionHours * MS_PER_HOUR,
    ).toISOString();

    weeks.push({
      weekNumber: idx + 1,
      startLocalDate,
      endLocalDate,
      localDates,
      windowStartUtc,
      windowEndUtc,
      allyPickLockUtc: windowStartUtc,
      statCorrectionEndsAtUtc,
      durationHours,
    });
  }

  return weeks;
}

export function buildMemberWeekWindow(
  leagueWeekWindow: WeekWindow,
  memberTimeZone: string,
  dayResetHour = 0,
): WeekWindow {
  const resetHour = assertValidDayResetHour(dayResetHour);
  if (!isValidTimeZone(memberTimeZone)) {
    throw new RangeError(`Invalid IANA timezone: "${memberTimeZone}".`);
  }
  const leagueEndMs = Date.parse(leagueWeekWindow.windowEndUtc);
  const leagueCorrMs = Date.parse(leagueWeekWindow.statCorrectionEndsAtUtc);
  const corrDeltaMs =
    Number.isFinite(leagueEndMs) && Number.isFinite(leagueCorrMs)
      ? Math.max(0, leagueCorrMs - leagueEndMs)
      : 36 * MS_PER_HOUR;

  const nextMondayLocalDate = addCalendarDays(leagueWeekWindow.startLocalDate, 7);
  const windowStartUtc = localDateTimeToUtcIso(
    leagueWeekWindow.startLocalDate,
    resetHour,
    0,
    0,
    memberTimeZone,
  );
  const windowEndUtc = localDateTimeToUtcIso(nextMondayLocalDate, resetHour, 0, 0, memberTimeZone);
  const startMs = Date.parse(windowStartUtc);
  const endMs = Date.parse(windowEndUtc);

  return {
    weekNumber: leagueWeekWindow.weekNumber,
    startLocalDate: leagueWeekWindow.startLocalDate,
    endLocalDate: leagueWeekWindow.endLocalDate,
    localDates: [...leagueWeekWindow.localDates],
    windowStartUtc,
    windowEndUtc,
    allyPickLockUtc: leagueWeekWindow.allyPickLockUtc,
    statCorrectionEndsAtUtc: new Date(endMs + corrDeltaMs).toISOString(),
    durationHours: Math.round(((endMs - startMs) / MS_PER_HOUR) * 100) / 100,
  };
}

export function getMatchupWindowStatus(window: WeekWindow, nowUtcIso: string): MatchupWindowStatus {
  const nowMs = parseFiniteUtcMs(nowUtcIso, "nowUtcIso");
  const startMs = parseFiniteUtcMs(window.windowStartUtc, "window.windowStartUtc");
  const endMs = parseFiniteUtcMs(window.windowEndUtc, "window.windowEndUtc");
  const correctionEndMs = parseFiniteUtcMs(
    window.statCorrectionEndsAtUtc,
    "window.statCorrectionEndsAtUtc",
  );

  if (nowMs < startMs) {
    return "upcoming";
  }
  if (nowMs < endMs) {
    return "live";
  }
  if (nowMs < correctionEndMs) {
    return "correcting";
  }
  return "final";
}

export function isTimestampInWeek(isoTimestamp: string, window: WeekWindow): boolean {
  const ms = parseFiniteUtcMs(isoTimestamp, "isoTimestamp");
  const startMs = parseFiniteUtcMs(window.windowStartUtc, "window.windowStartUtc");
  const endMs = parseFiniteUtcMs(window.windowEndUtc, "window.windowEndUtc");
  return ms >= startMs && ms < endMs;
}

export function isLocalDateInWeek(localDate: string, window: WeekWindow): boolean {
  if (!isValidLocalDate(localDate)) {
    return false;
  }
  return localDate >= window.startLocalDate && localDate <= window.endLocalDate;
}
