import {
  type DailyMetricSnapshot,
  isValidLocalDate,
  type Provenance,
  type WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";
import { ConnectorValidationError } from "./errors.js";
import { buildDailySnapshotKey, buildWorkoutKey } from "./keys.js";

const FORGED_SCORE_KEYS = new Set([
  "points",
  "fantasypoints",
  "score",
  "totalpoints",
  "allypoints",
  "owntotalpoints",
  "provenance",
  "userid",
  "idempotencykey",
]);

const PROTOTYPE_POLLUTION_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// Requires explicit timezone offset (Z or +/-HH:MM) so workouts never have ambiguous wall time.
const ISO_TIMESTAMP_WITH_OFFSET_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export const MAX_DAYS_PER_PAYLOAD = 14;
export const MAX_WORKOUTS_PER_PAYLOAD = 100;

/**
 * Largest believable per-day totals. Anything above is a sensor glitch, a double-counted source,
 * or a forged payload; the phone clamps to these before upload (see native-health.ts).
 */
export const DAILY_METRIC_CAPS = {
  steps: 100_000,
  /** 18 hours. */
  sleepMinutes: 1080,
  zone2Minutes: 1440,
  activeMinutes: 1440,
  workoutCount: 30,
} as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function assertCleanObjectKeys(obj: Record<string, unknown>, path: string): void {
  for (const key of Object.keys(obj)) {
    if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        `Disallowed property "${key}" at ${path}.`,
        `${path}.${key}`,
      );
    }
    const normalized = key.trim().toLowerCase();
    if (FORGED_SCORE_KEYS.has(normalized)) {
      throw new ConnectorValidationError(
        "FORGED_SCORE_FIELD",
        `Client payloads cannot supply server-authoritative field "${key}".`,
        `${path}.${key}`,
      );
    }
  }
}

function assertFiniteRange(
  value: unknown,
  field: string,
  min: number,
  max: number,
  integerOnly = false,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      `${field} must be a finite number.`,
      field,
    );
  }
  if (integerOnly && !Number.isInteger(value)) {
    throw new ConnectorValidationError("OUT_OF_RANGE", `${field} must be an integer.`, field);
  }
  if (value < min || value > max) {
    throw new ConnectorValidationError(
      "OUT_OF_RANGE",
      `${field} must be between ${min} and ${max}, received ${value}.`,
      field,
    );
  }
  return value;
}

function assertOptionalFiniteRange(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  return assertFiniteRange(value, field, min, max);
}

function assertSafeString(value: unknown, field: string, minLen: number, maxLen: number): string {
  if (typeof value !== "string") {
    throw new ConnectorValidationError("INVALID_PAYLOAD", `${field} must be a string.`, field);
  }
  if (value.includes("\0")) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      `${field} cannot contain null bytes.`,
      field,
    );
  }
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    throw new ConnectorValidationError(
      "OUT_OF_RANGE",
      `${field} length must be between ${minLen} and ${maxLen} characters.`,
      field,
    );
  }
  return trimmed;
}

function normalizeDayInput(
  rawDay: unknown,
  indexPath: string,
  userId: string,
  source: string,
  provenance: Provenance,
): DailyMetricSnapshot {
  if (!isPlainRecord(rawDay)) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      `${indexPath} must be a JSON object.`,
      indexPath,
    );
  }
  assertCleanObjectKeys(rawDay, indexPath);

  const localDate = rawDay.localDate;
  if (typeof localDate !== "string" || !isValidLocalDate(localDate)) {
    throw new ConnectorValidationError(
      "INVALID_DATE",
      `${indexPath}.localDate must be a valid YYYY-MM-DD calendar date.`,
      `${indexPath}.localDate`,
    );
  }

  const steps =
    rawDay.steps === undefined
      ? 0
      : assertFiniteRange(rawDay.steps, `${indexPath}.steps`, 0, DAILY_METRIC_CAPS.steps);
  const sleepMinutes =
    rawDay.sleepMinutes === undefined
      ? 0
      : assertFiniteRange(
          rawDay.sleepMinutes,
          `${indexPath}.sleepMinutes`,
          0,
          DAILY_METRIC_CAPS.sleepMinutes,
        );
  const zone2Minutes =
    rawDay.zone2Minutes === undefined
      ? 0
      : assertFiniteRange(
          rawDay.zone2Minutes,
          `${indexPath}.zone2Minutes`,
          0,
          DAILY_METRIC_CAPS.zone2Minutes,
        );
  const activeMinutes =
    rawDay.activeMinutes === undefined
      ? 0
      : assertFiniteRange(
          rawDay.activeMinutes,
          `${indexPath}.activeMinutes`,
          0,
          DAILY_METRIC_CAPS.activeMinutes,
        );
  const workoutCount =
    rawDay.workoutCount === undefined
      ? 0
      : assertFiniteRange(
          rawDay.workoutCount,
          `${indexPath}.workoutCount`,
          0,
          DAILY_METRIC_CAPS.workoutCount,
          true,
        );

  const vo2Max = assertOptionalFiniteRange(rawDay.vo2Max, `${indexPath}.vo2Max`, 10, 100);
  const restingHr = assertOptionalFiniteRange(rawDay.restingHr, `${indexPath}.restingHr`, 25, 220);

  return {
    idempotencyKey: buildDailySnapshotKey(userId, source, localDate),
    userId,
    source,
    localDate,
    steps,
    sleepMinutes,
    zone2Minutes,
    activeMinutes,
    workoutCount,
    ...(vo2Max !== undefined ? { vo2Max } : {}),
    ...(restingHr !== undefined ? { restingHr } : {}),
    provenance,
  };
}

function normalizeWorkoutInput(
  rawWorkout: unknown,
  indexPath: string,
  userId: string,
  source: string,
  provenance: Provenance,
): WorkoutEvent {
  if (!isPlainRecord(rawWorkout)) {
    throw new ConnectorValidationError(
      "INVALID_WORKOUT",
      `${indexPath} must be a JSON object.`,
      indexPath,
    );
  }
  assertCleanObjectKeys(rawWorkout, indexPath);

  const externalId = assertSafeString(rawWorkout.externalId, `${indexPath}.externalId`, 1, 256);
  const type = assertSafeString(rawWorkout.type, `${indexPath}.type`, 1, 64);

  const startedAt = rawWorkout.startedAt;
  if (
    typeof startedAt !== "string" ||
    !ISO_TIMESTAMP_WITH_OFFSET_REGEX.test(startedAt) ||
    !isValidLocalDate(startedAt.slice(0, 10)) ||
    !Number.isFinite(Date.parse(startedAt))
  ) {
    throw new ConnectorValidationError(
      "INVALID_TIMESTAMP",
      `${indexPath}.startedAt must be an ISO-8601 timestamp with a valid calendar date and timezone offset.`,
      `${indexPath}.startedAt`,
    );
  }

  const durationSec = assertFiniteRange(
    rawWorkout.durationSec,
    `${indexPath}.durationSec`,
    1,
    86_400,
  );
  const zone2Minutes = assertOptionalFiniteRange(
    rawWorkout.zone2Minutes,
    `${indexPath}.zone2Minutes`,
    0,
    1440,
  );
  const activeKcal = assertOptionalFiniteRange(
    rawWorkout.activeKcal,
    `${indexPath}.activeKcal`,
    0,
    15_000,
  );
  const avgHr = assertOptionalFiniteRange(rawWorkout.avgHr, `${indexPath}.avgHr`, 25, 240);

  return {
    idempotencyKey: buildWorkoutKey(userId, source, externalId),
    userId,
    source,
    externalId,
    type,
    startedAt: new Date(Date.parse(startedAt)).toISOString(),
    durationSec,
    ...(zone2Minutes !== undefined ? { zone2Minutes } : {}),
    ...(activeKcal !== undefined ? { activeKcal } : {}),
    ...(avgHr !== undefined ? { avgHr } : {}),
    provenance,
  };
}

export function normalizeStandardMetricsPayload(params: {
  rawPayload: unknown;
  userId: string;
  source: string;
  provenance: Provenance;
}): { snapshots: DailyMetricSnapshot[]; workouts: WorkoutEvent[] } {
  if (!isPlainRecord(params.rawPayload)) {
    throw new ConnectorValidationError("INVALID_PAYLOAD", "Ingest payload must be a JSON object.");
  }
  assertCleanObjectKeys(params.rawPayload, "payload");

  const { rawPayload } = params;
  const snapshots: DailyMetricSnapshot[] = [];
  const seenLocalDates = new Set<string>();

  if (rawPayload.days !== undefined) {
    if (rawPayload.localDate !== undefined) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        "Payload cannot combine batch 'days' array with top-level 'localDate'.",
        "days",
      );
    }
    if (!Array.isArray(rawPayload.days)) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        "payload.days must be an array.",
        "days",
      );
    }
    if (rawPayload.days.length > MAX_DAYS_PER_PAYLOAD) {
      throw new ConnectorValidationError(
        "OUT_OF_RANGE",
        `payload.days cannot exceed ${MAX_DAYS_PER_PAYLOAD} days per request.`,
        "days",
      );
    }
    for (let i = 0; i < rawPayload.days.length; i++) {
      const snap = normalizeDayInput(
        rawPayload.days[i],
        `days[${i}]`,
        params.userId,
        params.source,
        params.provenance,
      );
      if (seenLocalDates.has(snap.localDate)) {
        throw new ConnectorValidationError(
          "INVALID_PAYLOAD",
          `Duplicate localDate "${snap.localDate}" inside a single ingest payload.`,
          `days[${i}].localDate`,
        );
      }
      seenLocalDates.add(snap.localDate);
      snapshots.push(snap);
    }
  } else if (rawPayload.localDate !== undefined) {
    const { workouts: _workouts, source: _source, ...singleDayFields } = rawPayload;
    const snap = normalizeDayInput(
      singleDayFields,
      "payload",
      params.userId,
      params.source,
      params.provenance,
    );
    snapshots.push(snap);
  }

  const workouts: WorkoutEvent[] = [];
  const seenWorkoutKeys = new Set<string>();
  if (rawPayload.workouts !== undefined) {
    if (!Array.isArray(rawPayload.workouts)) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        "payload.workouts must be an array.",
        "workouts",
      );
    }
    if (rawPayload.workouts.length > MAX_WORKOUTS_PER_PAYLOAD) {
      throw new ConnectorValidationError(
        "OUT_OF_RANGE",
        `payload.workouts cannot exceed ${MAX_WORKOUTS_PER_PAYLOAD} events per request.`,
        "workouts",
      );
    }
    for (let i = 0; i < rawPayload.workouts.length; i++) {
      const workout = normalizeWorkoutInput(
        rawPayload.workouts[i],
        `workouts[${i}]`,
        params.userId,
        params.source,
        params.provenance,
      );
      if (!seenWorkoutKeys.has(workout.idempotencyKey)) {
        seenWorkoutKeys.add(workout.idempotencyKey);
        workouts.push(workout);
      }
    }
  }

  if (snapshots.length === 0 && workouts.length === 0) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      "Payload must contain at least one daily metric snapshot (days/localDate) or workout.",
    );
  }

  return { snapshots, workouts };
}
