import { createHash } from "node:crypto";
import {
  type DailyMetricSnapshot,
  isValidLocalDate,
  localDateTimeToUtcIso,
  type WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";
import { ConnectorValidationError } from "./errors.js";
import type { ConnectorContext, NormalizedPayload, WearableConnector } from "./index.js";
import { buildDailySnapshotKey, buildWorkoutKey } from "./keys.js";
import { normalizeStandardMetricsPayload } from "./validation.js";

export type MockArchetype = "runner" | "sleeper" | "balanced" | "lifter";

export interface GenerateMockWeekInput {
  userId: string;
  localDates: readonly string[];
  timeZone?: string | undefined;
  seed?: number | undefined;
  archetype?: MockArchetype | undefined;
}

function makeSeededPrng(seedKey: string): () => number {
  const digest = createHash("sha256").update(seedKey, "utf8").digest();
  let state = digest.readUInt32BE(0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDeterministicMockWeek(input: GenerateMockWeekInput): NormalizedPayload {
  if (!input.userId || input.userId.includes("\0")) {
    throw new ConnectorValidationError("INVALID_PAYLOAD", "Valid userId is required.", "userId");
  }
  if (input.localDates.length === 0 || input.localDates.length > 14) {
    throw new ConnectorValidationError(
      "OUT_OF_RANGE",
      "localDates must contain between 1 and 14 calendar dates.",
      "localDates",
    );
  }
  const archetype = input.archetype ?? "balanced";
  const seed = input.seed ?? 1;
  const timeZone = input.timeZone ?? "UTC";
  const rand = makeSeededPrng(`${input.userId}\0${input.localDates[0]}\0${archetype}\0${seed}`);

  const profile =
    archetype === "runner"
      ? {
          baseSteps: 11200,
          baseSleep: 430,
          baseZone2: 32,
          baseActive: 48,
          workoutProb: 0.78,
          workoutType: "run",
          baseVo2: 51,
          baseHr: 51,
        }
      : archetype === "sleeper"
        ? {
            baseSteps: 7600,
            baseSleep: 475,
            baseZone2: 18,
            baseActive: 28,
            workoutProb: 0.55,
            workoutType: "walk",
            baseVo2: 43,
            baseHr: 58,
          }
        : archetype === "lifter"
          ? {
              baseSteps: 8400,
              baseSleep: 455,
              baseZone2: 15,
              baseActive: 52,
              workoutProb: 0.8,
              workoutType: "strength",
              baseVo2: 45,
              baseHr: 56,
            }
          : {
              baseSteps: 9600,
              baseSleep: 450,
              baseZone2: 24,
              baseActive: 38,
              workoutProb: 0.7,
              workoutType: "cycle",
              baseVo2: 47,
              baseHr: 55,
            };

  const snapshots: DailyMetricSnapshot[] = [];
  const workouts: WorkoutEvent[] = [];

  for (const localDate of input.localDates) {
    if (!isValidLocalDate(localDate)) {
      throw new ConnectorValidationError(
        "INVALID_DATE",
        `Invalid localDate "${localDate}" in mock week generator.`,
        "localDate",
      );
    }

    const jitter = rand();
    const hasWorkout = rand() < profile.workoutProb;
    const steps = Math.round(profile.baseSteps + (jitter - 0.45) * 4200);
    const sleepMinutes = Math.round(profile.baseSleep + (rand() - 0.5) * 90);
    const zone2Minutes = Math.max(0, Math.round(profile.baseZone2 + (rand() - 0.45) * 24));
    const activeMinutes = Math.max(10, Math.round(profile.baseActive + (rand() - 0.4) * 30));

    snapshots.push({
      idempotencyKey: buildDailySnapshotKey(input.userId, "simulator", localDate),
      userId: input.userId,
      source: "simulator",
      localDate,
      steps: Math.max(1200, steps),
      sleepMinutes: Math.max(240, Math.min(600, sleepMinutes)),
      zone2Minutes,
      activeMinutes,
      workoutCount: hasWorkout ? 1 : 0,
      vo2Max: Math.round((profile.baseVo2 + (rand() - 0.4) * 1.4) * 10) / 10,
      restingHr: Math.round(profile.baseHr + (rand() - 0.5) * 4),
      provenance: "simulator",
    });

    if (hasWorkout) {
      const externalId = `sim-${input.userId}-${localDate}-1`;
      workouts.push({
        idempotencyKey: buildWorkoutKey(input.userId, "simulator", externalId),
        userId: input.userId,
        source: "simulator",
        externalId,
        type: profile.workoutType,
        startedAt: localDateTimeToUtcIso(localDate, 12, 0, 0, timeZone),
        durationSec: Math.max(1200, activeMinutes * 60),
        zone2Minutes,
        activeKcal: Math.round(activeMinutes * 8.5),
        provenance: "simulator",
      });
    }
  }

  return {
    source: "simulator",
    provenance: "simulator",
    snapshots,
    workouts,
  };
}

export class SimulatorConnector implements WearableConnector {
  readonly source = "simulator" as const;
  readonly provenance = "simulator" as const;

  normalize(rawPayload: unknown, context: ConnectorContext): NormalizedPayload {
    const normalized = normalizeStandardMetricsPayload({
      rawPayload,
      userId: context.userId,
      source: this.source,
      provenance: this.provenance,
    });
    return {
      source: this.source,
      provenance: this.provenance,
      snapshots: normalized.snapshots,
      workouts: normalized.workouts,
    };
  }
}
