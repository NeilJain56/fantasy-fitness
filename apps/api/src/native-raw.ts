import type {
  NativeHealthQuantitySample,
  NativeHealthRawData,
  NativeHealthSleepSample,
  NativeHealthSource,
  NativeHealthStepBucket,
  NativeHealthWorkoutSample,
} from "@fantasy-fitness/connectors/native-health";
import { isValidLocalDate, isValidTimeZone } from "@fantasy-fitness/scoring-engine";
import { HttpError } from "./http.js";

/**
 * Background syncs (iOS HealthKit background delivery, Android WorkManager) upload raw samples from
 * native code, and the server runs the same normalizer the app runs, so scoring rules live in one
 * place. Raw heart rate is read only inside workouts, so payloads stay small.
 */
export const MAX_NATIVE_RAW_BODY_BYTES = 1024 * 1024;
export const MAX_NATIVE_RAW_WINDOW_DAYS = 3;

const LIMITS = {
  steps: 64,
  sleep: 2000,
  workouts: 200,
  heartRate: 20_000,
  restingHr: 200,
} as const;

export interface NativeRawUpload {
  source: NativeHealthSource;
  timeZone: string;
  dayResetHour: number;
  fromLocalDate: string;
  raw: NativeHealthRawData;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown, max = 128): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function list(body: Record<string, unknown>, key: keyof typeof LIMITS): Record<string, unknown>[] {
  const value = body[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new HttpError(400, "INVALID_PAYLOAD", `raw.${key} must be an array.`);
  }
  if (value.length > LIMITS[key]) {
    throw new HttpError(400, "INVALID_PAYLOAD", `raw.${key} exceeds ${LIMITS[key]} entries.`);
  }
  return value.filter(isRecord);
}

function metadata(entry: Record<string, unknown>) {
  const sourceName = str(entry.sourceName);
  const recordingMethod = str(entry.recordingMethod, 64);
  return {
    ...(entry.wasUserEntered === true ? { wasUserEntered: true } : {}),
    ...(recordingMethod !== undefined ? { recordingMethod } : {}),
    ...(sourceName !== undefined ? { sourceName } : {}),
  };
}

function quantity(entry: Record<string, unknown>): NativeHealthQuantitySample | null {
  const startDate = str(entry.startDate, 40);
  const value = num(entry.value);
  if (startDate === undefined || value === undefined) return null;
  const endDate = str(entry.endDate, 40);
  return { startDate, ...(endDate !== undefined ? { endDate } : {}), value, ...metadata(entry) };
}

/** Validates and copies only known fields, so the normalizer never sees attacker-shaped input. */
export function parseNativeRawUpload(body: unknown, nowLocalDate: string): NativeRawUpload {
  if (!isRecord(body)) {
    throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
  }
  const source = body.source;
  if (source !== "apple_healthkit" && source !== "health_connect") {
    throw new HttpError(
      403,
      "FORBIDDEN_SOURCE",
      "Background syncs may only submit apple_healthkit or health_connect data.",
    );
  }
  const timeZone = str(body.timeZone, 64);
  if (timeZone === undefined || !isValidTimeZone(timeZone)) {
    throw new HttpError(400, "INVALID_TIMEZONE", "timeZone must be a valid IANA timezone.");
  }
  const dayResetHour = body.dayResetHour ?? 0;
  if (
    typeof dayResetHour !== "number" ||
    !Number.isInteger(dayResetHour) ||
    dayResetHour < 0 ||
    dayResetHour > 12
  ) {
    throw new HttpError(400, "INVALID_PAYLOAD", "dayResetHour must be an integer from 0 to 12.");
  }
  const fromLocalDate = str(body.fromLocalDate, 10);
  if (fromLocalDate === undefined || !isValidLocalDate(fromLocalDate)) {
    throw new HttpError(400, "INVALID_DATE", "fromLocalDate must be YYYY-MM-DD.");
  }
  const earliest = new Date(`${nowLocalDate}T00:00:00.000Z`);
  earliest.setUTCDate(earliest.getUTCDate() - (MAX_NATIVE_RAW_WINDOW_DAYS - 1));
  if (fromLocalDate < earliest.toISOString().slice(0, 10) || fromLocalDate > nowLocalDate) {
    throw new HttpError(
      400,
      "INVALID_DATE",
      `fromLocalDate must be within the last ${MAX_NATIVE_RAW_WINDOW_DAYS} days.`,
    );
  }
  if (!isRecord(body.raw)) {
    throw new HttpError(400, "INVALID_PAYLOAD", "raw must be an object.");
  }
  const rawBody = body.raw;

  const steps: NativeHealthStepBucket[] = [];
  for (const entry of list(rawBody, "steps")) {
    const startDate = str(entry.startDate, 40);
    const endDate = str(entry.endDate, 40);
    const count = num(entry.count);
    if (startDate && endDate && count !== undefined) {
      steps.push({ startDate, endDate, count, ...metadata(entry) });
    }
  }

  const sleep: NativeHealthSleepSample[] = [];
  for (const entry of list(rawBody, "sleep")) {
    const startDate = str(entry.startDate, 40);
    const endDate = str(entry.endDate, 40);
    const stage = str(entry.stage, 32);
    if (startDate && endDate) {
      sleep.push({ startDate, endDate, ...(stage ? { stage } : {}), ...metadata(entry) });
    }
  }

  const workouts: NativeHealthWorkoutSample[] = [];
  for (const entry of list(rawBody, "workouts")) {
    const startDate = str(entry.startDate, 40);
    const endDate = str(entry.endDate, 40);
    if (!startDate || !endDate) continue;
    const externalId = str(entry.externalId, 128);
    const durationSec = num(entry.durationSec);
    const activeKcal = num(entry.activeKcal);
    workouts.push({
      type: str(entry.type, 64) ?? "other",
      startDate,
      endDate,
      ...(externalId !== undefined ? { externalId } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
      ...(activeKcal !== undefined ? { activeKcal } : {}),
      ...metadata(entry),
    });
  }

  const heartRate = list(rawBody, "heartRate")
    .map(quantity)
    .filter((s): s is NativeHealthQuantitySample => s !== null);
  const restingHr = list(rawBody, "restingHr")
    .map(quantity)
    .filter((s): s is NativeHealthQuantitySample => s !== null);

  return {
    source,
    timeZone,
    dayResetHour,
    fromLocalDate,
    raw: { steps, sleep, workouts, heartRate, restingHr },
  };
}
