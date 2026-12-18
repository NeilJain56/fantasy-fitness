import type { DailyMetricSnapshot, WorkoutEvent } from "@fantasy-fitness/scoring-engine";
import { isValidLocalDate } from "@fantasy-fitness/scoring-engine";
import { ConnectorValidationError } from "./errors.js";
import type { ConnectorContext, NormalizedPayload, WearableConnector } from "./index.js";
import { buildWorkoutKey } from "./keys.js";
import { assertCleanObjectKeys, normalizeStandardMetricsPayload } from "./validation.js";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeStravaActivity(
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

  const rawId = rawActivity.id ?? rawActivity.externalId;
  let externalId: string;
  if (typeof rawId === "number" && Number.isSafeInteger(rawId) && rawId > 0) {
    externalId = String(rawId);
  } else if (typeof rawId === "string" && rawId.trim().length >= 1 && rawId.trim().length <= 256) {
    externalId = rawId.trim();
  } else {
    throw new ConnectorValidationError(
      "INVALID_WORKOUT",
      `${indexPath}.id must be a positive integer or non-empty string.`,
      `${indexPath}.id`,
    );
  }
  if (externalId.includes("\0")) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      `${indexPath}.id cannot contain null bytes.`,
      `${indexPath}.id`,
    );
  }

  const rawType = rawActivity.sport_type ?? rawActivity.type;
  if (typeof rawType !== "string" || rawType.trim().length === 0) {
    throw new ConnectorValidationError(
      "INVALID_WORKOUT",
      `${indexPath}.sport_type must be a non-empty string.`,
      `${indexPath}.sport_type`,
    );
  }
  const type = rawType.trim().slice(0, 64);

  const rawStart = rawActivity.start_date ?? rawActivity.startedAt;
  if (typeof rawStart !== "string") {
    throw new ConnectorValidationError(
      "INVALID_TIMESTAMP",
      `${indexPath}.start_date must be an ISO-8601 UTC timestamp.`,
      `${indexPath}.start_date`,
    );
  }
  const hasOffset = /(?:Z|[+-]\d{2}:\d{2})$/.test(rawStart);
  const parsedMs = Date.parse(rawStart);
  if (!hasOffset || !isValidLocalDate(rawStart.slice(0, 10)) || !Number.isFinite(parsedMs)) {
    throw new ConnectorValidationError(
      "INVALID_TIMESTAMP",
      `${indexPath}.start_date must be a valid ISO-8601 timestamp with timezone offset.`,
      `${indexPath}.start_date`,
    );
  }
  const startedAt = new Date(parsedMs).toISOString();

  const rawDuration =
    rawActivity.moving_time ?? rawActivity.elapsed_time ?? rawActivity.durationSec;
  if (
    typeof rawDuration !== "number" ||
    !Number.isFinite(rawDuration) ||
    rawDuration < 1 ||
    rawDuration > 86_400
  ) {
    throw new ConnectorValidationError(
      "OUT_OF_RANGE",
      `${indexPath}.moving_time must be between 1 and 86400 seconds.`,
      `${indexPath}.moving_time`,
    );
  }
  const durationSec = Math.round(rawDuration);

  const rawZone2 = rawActivity.zone2Minutes ?? rawActivity.zone2_minutes;
  let zone2Minutes: number | undefined;
  if (rawZone2 !== undefined && rawZone2 !== null) {
    if (
      typeof rawZone2 !== "number" ||
      !Number.isFinite(rawZone2) ||
      rawZone2 < 0 ||
      rawZone2 > 1440
    ) {
      throw new ConnectorValidationError(
        "OUT_OF_RANGE",
        `${indexPath}.zone2Minutes must be between 0 and 1440.`,
        `${indexPath}.zone2Minutes`,
      );
    }
    zone2Minutes = Math.round(rawZone2);
  }

  const rawAvgHr = rawActivity.average_heartrate ?? rawActivity.avgHr;
  let avgHr: number | undefined;
  if (rawAvgHr !== undefined && rawAvgHr !== null) {
    if (
      typeof rawAvgHr !== "number" ||
      !Number.isFinite(rawAvgHr) ||
      rawAvgHr < 25 ||
      rawAvgHr > 240
    ) {
      throw new ConnectorValidationError(
        "OUT_OF_RANGE",
        `${indexPath}.average_heartrate must be between 25 and 240.`,
        `${indexPath}.average_heartrate`,
      );
    }
    avgHr = Math.round(rawAvgHr);
  }

  const rawKcal = rawActivity.calories ?? rawActivity.kilojoules ?? rawActivity.activeKcal;
  let activeKcal: number | undefined;
  if (rawKcal !== undefined && rawKcal !== null) {
    if (
      typeof rawKcal !== "number" ||
      !Number.isFinite(rawKcal) ||
      rawKcal < 0 ||
      rawKcal > 15_000
    ) {
      throw new ConnectorValidationError(
        "OUT_OF_RANGE",
        `${indexPath}.calories must be between 0 and 15000.`,
        `${indexPath}.calories`,
      );
    }
    activeKcal = Math.round(rawKcal);
  }

  return {
    idempotencyKey: buildWorkoutKey(userId, "strava", externalId),
    userId,
    source: "strava",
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

export class StravaConnector implements WearableConnector {
  readonly source = "strava" as const;
  readonly provenance = "oauth" as const;

  normalize(rawPayload: unknown, context: ConnectorContext): NormalizedPayload {
    let rawActivities: unknown[] | null = null;
    let snapshots: DailyMetricSnapshot[] = [];

    if (Array.isArray(rawPayload)) {
      rawActivities = rawPayload;
    } else if (isPlainRecord(rawPayload)) {
      assertCleanObjectKeys(rawPayload, "strava");
      if (Array.isArray(rawPayload.activities)) {
        rawActivities = rawPayload.activities;
      } else {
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
    } else {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        "Strava payload must be an activity array or JSON object.",
      );
    }

    if (rawActivities.length === 0) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        "Strava activities payload must contain at least one activity.",
      );
    }
    if (rawActivities.length > 100) {
      throw new ConnectorValidationError(
        "OUT_OF_RANGE",
        "Strava payload cannot exceed 100 activities per request.",
        "activities",
      );
    }

    const workouts: WorkoutEvent[] = [];
    const seenKeys = new Set<string>();
    for (let i = 0; i < rawActivities.length; i++) {
      const workout = normalizeStravaActivity(rawActivities[i], `activities[${i}]`, context.userId);
      if (!seenKeys.has(workout.idempotencyKey)) {
        seenKeys.add(workout.idempotencyKey);
        workouts.push(workout);
      }
    }

    snapshots = [];
    return {
      source: this.source,
      provenance: this.provenance,
      snapshots,
      workouts,
    };
  }
}
