import {
  type DailyMetricSnapshot,
  getLocalDateInTimeZone,
  isValidLocalDate,
  type WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";
import { ConnectorValidationError } from "./errors.js";
import type { ConnectorContext, NormalizedPayload, WearableConnector } from "./index.js";
import { buildDailySnapshotKey, buildWorkoutKey } from "./keys.js";
import {
  assertCleanObjectKeys,
  MAX_DAYS_PER_PAYLOAD,
  MAX_WORKOUTS_PER_PAYLOAD,
  normalizeStandardMetricsPayload,
} from "./validation.js";

const WORKOUT_BONUS_MIN_SECONDS = 1200;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertRange(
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

function parseFitbitVo2Max(raw: unknown, field: string): number | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw === "number") {
    return Math.round(assertRange(raw, field, 10, 100) * 10) / 10;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const rangeMatch = /^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/.exec(trimmed);
    if (rangeMatch?.[1] && rangeMatch[2]) {
      const low = Number(rangeMatch[1]);
      const high = Number(rangeMatch[2]);
      const mid = (low + high) / 2;
      return Math.round(assertRange(mid, field, 10, 100) * 10) / 10;
    }
    const single = Number(trimmed);
    if (Number.isFinite(single)) {
      return Math.round(assertRange(single, field, 10, 100) * 10) / 10;
    }
  }
  throw new ConnectorValidationError(
    "INVALID_PAYLOAD",
    `${field} must be a valid VO2 score.`,
    field,
  );
}

function normalizeFitbitActivity(
  rawActivity: unknown,
  indexPath: string,
  userId: string,
): WorkoutEvent {
  if (!isPlainRecord(rawActivity)) {
    throw new ConnectorValidationError(
      "INVALID_WORKOUT",
      `${indexPath} must be a JSON object.`,
      indexPath,
    );
  }
  assertCleanObjectKeys(rawActivity, indexPath);

  const rawId = rawActivity.logId ?? rawActivity.externalId ?? rawActivity.id;
  let externalId: string;
  if (typeof rawId === "number" && Number.isSafeInteger(rawId) && rawId > 0) {
    externalId = String(rawId);
  } else if (typeof rawId === "string" && rawId.trim().length >= 1 && rawId.trim().length <= 256) {
    externalId = rawId.trim();
  } else {
    throw new ConnectorValidationError(
      "INVALID_WORKOUT",
      `${indexPath}.logId must be a positive integer or non-empty string.`,
      `${indexPath}.logId`,
    );
  }
  if (externalId.includes("\0")) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      `${indexPath}.logId cannot contain null bytes.`,
      `${indexPath}.logId`,
    );
  }

  const rawType = rawActivity.activityName ?? rawActivity.name ?? rawActivity.type;
  if (typeof rawType !== "string" || rawType.trim().length === 0) {
    throw new ConnectorValidationError(
      "INVALID_WORKOUT",
      `${indexPath}.activityName must be a non-empty string.`,
      `${indexPath}.activityName`,
    );
  }
  const type = rawType.trim().slice(0, 64);

  const rawStart = rawActivity.startTime ?? rawActivity.startedAt;
  if (typeof rawStart !== "string") {
    throw new ConnectorValidationError(
      "INVALID_TIMESTAMP",
      `${indexPath}.startTime must be an ISO-8601 timestamp with timezone offset.`,
      `${indexPath}.startTime`,
    );
  }
  const hasOffset = /(?:Z|[+-]\d{2}:\d{2})$/.test(rawStart);
  const parsedMs = Date.parse(rawStart);
  if (!hasOffset || !isValidLocalDate(rawStart.slice(0, 10)) || !Number.isFinite(parsedMs)) {
    throw new ConnectorValidationError(
      "INVALID_TIMESTAMP",
      `${indexPath}.startTime must be a valid ISO-8601 timestamp with timezone offset.`,
      `${indexPath}.startTime`,
    );
  }
  const startedAt = new Date(parsedMs).toISOString();

  let durationSec: number;
  if (rawActivity.durationSec !== undefined) {
    durationSec = Math.round(
      assertRange(rawActivity.durationSec, `${indexPath}.durationSec`, 1, 86_400),
    );
  } else {
    const rawDurationMs = rawActivity.activeDuration ?? rawActivity.duration;
    const msNum = assertRange(rawDurationMs, `${indexPath}.duration`, 1000, 86_400 * 1000);
    durationSec = Math.max(1, Math.round(msNum / 1000));
  }

  let zone2Minutes: number | undefined;
  if (rawActivity.zone2Minutes !== undefined) {
    zone2Minutes = Math.round(
      assertRange(rawActivity.zone2Minutes, `${indexPath}.zone2Minutes`, 0, 1440),
    );
  } else if (Array.isArray(rawActivity.heartRateZones)) {
    for (const z of rawActivity.heartRateZones) {
      if (
        isPlainRecord(z) &&
        typeof z.name === "string" &&
        z.name.toLowerCase().includes("fat burn")
      ) {
        if (typeof z.minutes === "number" && Number.isFinite(z.minutes)) {
          zone2Minutes = Math.min(1440, Math.max(0, Math.round(z.minutes)));
        }
      }
    }
  }

  const rawKcal = rawActivity.calories ?? rawActivity.activeKcal;
  const activeKcal =
    rawKcal !== undefined && rawKcal !== null
      ? Math.round(assertRange(rawKcal, `${indexPath}.calories`, 0, 15_000))
      : undefined;

  const rawAvgHr = rawActivity.averageHeartRate ?? rawActivity.avgHr;
  const avgHr =
    rawAvgHr !== undefined && rawAvgHr !== null
      ? Math.round(assertRange(rawAvgHr, `${indexPath}.averageHeartRate`, 25, 240))
      : undefined;

  return {
    idempotencyKey: buildWorkoutKey(userId, "fitbit", externalId),
    userId,
    source: "fitbit",
    externalId,
    type,
    startedAt,
    durationSec,
    ...(zone2Minutes !== undefined ? { zone2Minutes } : {}),
    ...(activeKcal !== undefined ? { activeKcal } : {}),
    ...(avgHr !== undefined ? { avgHr } : {}),
    provenance: "oauth",
  };
}

function isRawFitbitEnvelope(payload: Record<string, unknown>): boolean {
  if (Array.isArray(payload.activities)) return true;
  if (isPlainRecord(payload.summary)) return true;
  if (Array.isArray(payload.days)) {
    return payload.days.some(
      (d) => isPlainRecord(d) && (isPlainRecord(d.summary) || d.dateTime !== undefined),
    );
  }
  return false;
}

export class FitbitConnector implements WearableConnector {
  readonly source = "fitbit" as const;
  readonly provenance = "oauth" as const;

  normalize(rawPayload: unknown, context: ConnectorContext): NormalizedPayload {
    if (!isPlainRecord(rawPayload)) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        "Fitbit payload must be a JSON object.",
      );
    }
    assertCleanObjectKeys(rawPayload, "fitbit");

    if (!isRawFitbitEnvelope(rawPayload)) {
      const standard = normalizeStandardMetricsPayload({
        rawPayload,
        userId: context.userId,
        source: this.source,
        provenance: this.provenance,
      });
      return {
        source: this.source,
        provenance: this.provenance,
        snapshots: standard.snapshots,
        workouts: standard.workouts,
      };
    }

    const rawActivities = Array.isArray(rawPayload.activities) ? rawPayload.activities : [];
    if (rawActivities.length > MAX_WORKOUTS_PER_PAYLOAD) {
      throw new ConnectorValidationError(
        "OUT_OF_RANGE",
        `Fitbit payload cannot exceed ${MAX_WORKOUTS_PER_PAYLOAD} activities per request.`,
        "activities",
      );
    }

    const workouts: WorkoutEvent[] = [];
    const seenWorkoutKeys = new Set<string>();
    const qualifyingWorkoutCountByDate = new Map<string, number>();

    for (let i = 0; i < rawActivities.length; i++) {
      const workout = normalizeFitbitActivity(rawActivities[i], `activities[${i}]`, context.userId);
      if (!seenWorkoutKeys.has(workout.idempotencyKey)) {
        seenWorkoutKeys.add(workout.idempotencyKey);
        workouts.push(workout);
        if (workout.durationSec >= WORKOUT_BONUS_MIN_SECONDS) {
          const localDate = getLocalDateInTimeZone(workout.startedAt, context.defaultTimeZone);
          qualifyingWorkoutCountByDate.set(
            localDate,
            (qualifyingWorkoutCountByDate.get(localDate) ?? 0) + 1,
          );
        }
      }
    }

    const rawDays: unknown[] = Array.isArray(rawPayload.days)
      ? rawPayload.days
      : isPlainRecord(rawPayload.summary)
        ? [rawPayload]
        : [];

    if (rawDays.length > MAX_DAYS_PER_PAYLOAD) {
      throw new ConnectorValidationError(
        "OUT_OF_RANGE",
        `Fitbit payload cannot exceed ${MAX_DAYS_PER_PAYLOAD} days per request.`,
        "days",
      );
    }

    const snapshots: DailyMetricSnapshot[] = [];
    const seenDates = new Set<string>();

    for (let i = 0; i < rawDays.length; i++) {
      const entry = rawDays[i];
      const path = `days[${i}]`;
      if (!isPlainRecord(entry)) {
        throw new ConnectorValidationError(
          "INVALID_PAYLOAD",
          `${path} must be a JSON object.`,
          path,
        );
      }
      assertCleanObjectKeys(entry, path);

      const localDateRaw = entry.localDate ?? entry.dateTime;
      if (typeof localDateRaw !== "string" || !isValidLocalDate(localDateRaw)) {
        throw new ConnectorValidationError(
          "INVALID_DATE",
          `${path}.localDate must be a valid YYYY-MM-DD calendar date.`,
          `${path}.localDate`,
        );
      }
      if (seenDates.has(localDateRaw)) {
        throw new ConnectorValidationError(
          "INVALID_PAYLOAD",
          `Duplicate localDate "${localDateRaw}" inside Fitbit payload.`,
          `${path}.localDate`,
        );
      }
      seenDates.add(localDateRaw);

      const summary = isPlainRecord(entry.summary) ? entry.summary : {};
      assertCleanObjectKeys(summary, `${path}.summary`);

      const steps = Math.round(
        assertRange(entry.steps ?? summary.steps ?? 0, `${path}.steps`, 0, 250_000),
      );
      const sleepMinutes = Math.round(
        assertRange(
          entry.sleepMinutes ?? summary.sleepMinutes ?? 0,
          `${path}.sleepMinutes`,
          0,
          1440,
        ),
      );

      let activeMinutesRaw = entry.activeMinutes;
      if (activeMinutesRaw === undefined) {
        const fairly =
          typeof summary.fairlyActiveMinutes === "number" ? summary.fairlyActiveMinutes : 0;
        const very = typeof summary.veryActiveMinutes === "number" ? summary.veryActiveMinutes : 0;
        activeMinutesRaw = Math.min(1440, fairly + very);
      }
      const activeMinutes = Math.round(
        assertRange(activeMinutesRaw, `${path}.activeMinutes`, 0, 1440),
      );

      let zone2Raw = entry.zone2Minutes ?? summary.fatBurnMinutes;
      if (zone2Raw === undefined && Array.isArray(summary.heartRateZones)) {
        for (const z of summary.heartRateZones) {
          if (
            isPlainRecord(z) &&
            typeof z.name === "string" &&
            z.name.toLowerCase().includes("fat burn")
          ) {
            if (typeof z.minutes === "number" && Number.isFinite(z.minutes)) {
              zone2Raw = z.minutes;
            }
          }
        }
      }
      const zone2Minutes = Math.round(assertRange(zone2Raw ?? 0, `${path}.zone2Minutes`, 0, 1440));

      const workoutCountRaw =
        entry.workoutCount ?? qualifyingWorkoutCountByDate.get(localDateRaw) ?? 0;
      const workoutCount = Math.round(
        assertRange(workoutCountRaw, `${path}.workoutCount`, 0, 50, true),
      );

      const vo2Max = parseFitbitVo2Max(
        entry.vo2Max ?? entry.cardioScore ?? summary.vo2Max,
        `${path}.vo2Max`,
      );
      const rawRhr = entry.restingHr ?? summary.restingHeartRate;
      const restingHr =
        rawRhr !== undefined && rawRhr !== null
          ? Math.round(assertRange(rawRhr, `${path}.restingHr`, 25, 220))
          : undefined;

      snapshots.push({
        idempotencyKey: buildDailySnapshotKey(context.userId, this.source, localDateRaw),
        userId: context.userId,
        source: this.source,
        localDate: localDateRaw,
        steps,
        sleepMinutes,
        zone2Minutes,
        activeMinutes,
        workoutCount,
        ...(vo2Max !== undefined ? { vo2Max } : {}),
        ...(restingHr !== undefined ? { restingHr } : {}),
        provenance: this.provenance,
      });
    }

    if (snapshots.length === 0 && workouts.length === 0) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        "Fitbit payload must contain at least one daily metric snapshot or activity.",
      );
    }

    return {
      source: this.source,
      provenance: this.provenance,
      snapshots,
      workouts,
    };
  }
}
