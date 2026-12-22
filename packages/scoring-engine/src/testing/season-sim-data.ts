/**
 * Simulated people and watch lenses shared by the season simulation test and the demo-league seed
 * script. Each person has one "true" set of days; a watch lens turns that into what the watch writes
 * to Apple Health or Health Connect. Deterministic: the same seeds give the same data.
 *
 * Not exported from the package index: test and tooling use only.
 */
import { localDateTimeToUtcIso } from "../calendar.js";
import type { DailyMetricSnapshot, WorkoutEvent } from "../types.js";

export const SIM_TIME_ZONE = "America/Chicago";
export const SIM_SEASON_START = "2027-01-04"; // a Monday
export const SIM_TOTAL_WEEKS = 16;
export const SIM_PRESEASON_DAYS = 28; // feeds the 28-day resting-HR baseline from week 1

// ---------------------------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------------------------

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function gaussian(rng: Rng, mean: number, sd: number): number {
  const u = Math.max(rng(), 1e-12);
  const v = rng();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

export function addDays(localDate: string, days: number): string {
  const d = new Date(`${localDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------------------------
// The person: what they actually did, independent of the watch
// ---------------------------------------------------------------------------------------------

export type ActivityLevel = "low" | "typical" | "high";
export type WatchId = "apple" | "garmin" | "whoop" | "pixel";

export const WATCHES: readonly WatchId[] = ["apple", "garmin", "whoop", "pixel"];
export const LEVELS: readonly ActivityLevel[] = ["low", "typical", "high"];

export interface LevelProfile {
  stepsMean: number;
  stepsSd: number;
  sleepMean: number;
  sleepSd: number;
  workoutDayProb: number;
  twoADayProb: number;
  workoutMinMean: number;
  workoutMinSd: number;
  walkProb: number;
  restingHrBase: number;
  restingHrDriftPerDay: number;
}

export const LEVEL_PROFILES: Record<ActivityLevel, LevelProfile> = {
  low: {
    stepsMean: 5000,
    stepsSd: 1500,
    sleepMean: 385,
    sleepSd: 45,
    workoutDayProb: 0.2,
    twoADayProb: 0,
    workoutMinMean: 30,
    workoutMinSd: 8,
    walkProb: 0.3,
    restingHrBase: 70,
    restingHrDriftPerDay: 0,
  },
  typical: {
    stepsMean: 8500,
    stepsSd: 2000,
    sleepMean: 425,
    sleepSd: 35,
    workoutDayProb: 0.5,
    twoADayProb: 0.05,
    workoutMinMean: 42,
    workoutMinSd: 10,
    walkProb: 0.45,
    restingHrBase: 62,
    restingHrDriftPerDay: -0.01,
  },
  high: {
    stepsMean: 12000,
    stepsSd: 2500,
    sleepMean: 455,
    sleepSd: 30,
    workoutDayProb: 0.85,
    twoADayProb: 0.25,
    workoutMinMean: 55,
    workoutMinSd: 12,
    walkProb: 0.5,
    restingHrBase: 54,
    restingHrDriftPerDay: -0.02,
  },
};

/** Fraction of an intentional workout spent in the Zone 2 band, from dense in-workout HR. */
export const WORKOUT_TYPES: readonly { type: string; zone2Fraction: number }[] = [
  { type: "running", zone2Fraction: 0.5 },
  { type: "cycling", zone2Fraction: 0.6 },
  { type: "strength_training", zone2Fraction: 0.1 },
  { type: "hiit", zone2Fraction: 0.2 },
  { type: "elliptical", zone2Fraction: 0.55 },
];
export const WALK_ZONE2_FRACTION = 0.3;

export interface TrueWorkout {
  type: string;
  startHour: number;
  startMinute: number;
  durationMin: number;
  zone2Fraction: number;
  incidentalWalk: boolean;
}

export interface TrueDay {
  localDate: string;
  steps: number;
  sleepMinutes: number;
  restingHr: number;
  workouts: TrueWorkout[];
}

export interface PersonSpec {
  seed: number;
  /** First Monday of the season (YYYY-MM-DD). Defaults to the simulation's 2027-01-04. */
  seasonStart?: string | undefined;
  /** Season weeks to generate after the 28-day preseason. Defaults to 16. */
  totalWeeks?: number | undefined;
  level: ActivityLevel;
  /** Season week (1-based) in which the person is sick: little movement, no workouts, HR up. */
  sickWeek?: number | undefined;
}

export function simulateTruth(spec: PersonSpec): TrueDay[] {
  const rng = mulberry32(spec.seed);
  const profile = LEVEL_PROFILES[spec.level];
  const firstDate = addDays(spec.seasonStart ?? SIM_SEASON_START, -SIM_PRESEASON_DAYS);
  const totalDays = SIM_PRESEASON_DAYS + (spec.totalWeeks ?? SIM_TOTAL_WEEKS) * 7;
  const days: TrueDay[] = [];
  for (let i = 0; i < totalDays; i++) {
    const localDate = addDays(firstDate, i);
    const seasonWeek = i >= SIM_PRESEASON_DAYS ? Math.floor((i - SIM_PRESEASON_DAYS) / 7) + 1 : 0;
    const sick = spec.sickWeek !== undefined && seasonWeek === spec.sickWeek;

    const steps = Math.round(clamp(gaussian(rng, profile.stepsMean, profile.stepsSd), 800, 30000));
    const sleepMinutes = Math.round(
      clamp(gaussian(rng, profile.sleepMean, profile.sleepSd), 180, 660),
    );
    const restingHr = Math.round(
      gaussian(rng, profile.restingHrBase + profile.restingHrDriftPerDay * i, 1.5),
    );

    const workouts: TrueWorkout[] = [];
    if (rng() < profile.workoutDayProb) {
      const kind = pick(rng, WORKOUT_TYPES);
      workouts.push({
        type: kind.type,
        startHour: 6,
        startMinute: 30,
        durationMin: Math.round(
          clamp(gaussian(rng, profile.workoutMinMean, profile.workoutMinSd), 12, 120),
        ),
        zone2Fraction: kind.zone2Fraction,
        incidentalWalk: false,
      });
      if (rng() < profile.twoADayProb) {
        const second = pick(rng, WORKOUT_TYPES);
        workouts.push({
          type: second.type,
          startHour: 18,
          startMinute: 0,
          durationMin: Math.round(clamp(gaussian(rng, 35, 8), 12, 90)),
          zone2Fraction: second.zone2Fraction,
          incidentalWalk: false,
        });
      }
    }
    if (rng() < profile.walkProb) {
      workouts.push({
        type: "walking",
        startHour: 12,
        startMinute: 15,
        durationMin: Math.round(clamp(gaussian(rng, 22, 5), 10, 45)),
        zone2Fraction: WALK_ZONE2_FRACTION,
        incidentalWalk: true,
      });
    }

    days.push(
      sick
        ? {
            localDate,
            steps: Math.round(steps * 0.3),
            sleepMinutes: Math.round(sleepMinutes * 1.1),
            restingHr: restingHr + 6,
            workouts: [],
          }
        : { localDate, steps, sleepMinutes, restingHr, workouts },
    );
  }
  return days;
}

// ---------------------------------------------------------------------------------------------
// The watch lens: what each watch actually delivers to Apple Health / Health Connect
// ---------------------------------------------------------------------------------------------

export interface WatchLens {
  source: string;
  /** Steps that reach the health store, as a share of steps really walked. */
  stepsFactor: number;
  /** Chance an unplanned walk becomes a recorded workout (auto-detection or a confirmed prompt). */
  walkCaptureProb: number;
  /** Chance the companion app rewrites a workout under a new externalId (Garmin Connect). */
  rewriteProb: number;
  /** Extra all-day Zone 2 minutes the watch's own daily total carries (must be ignored). */
  allDayZone2Extra: number;
  /** Writes an Exercise-ring style activeMinutes daily total (Apple only; must be ignored). */
  writesExerciseMinutes: boolean;
}

export const WATCH_LENSES: Record<WatchId, WatchLens> = {
  // iPhone: Apple Watch prompts "Looks like you're walking" and logs the walk only if accepted.
  apple: {
    source: "apple_healthkit",
    stepsFactor: 1,
    walkCaptureProb: 0.5,
    rewriteProb: 0,
    allDayZone2Extra: 20,
    writesExerciseMinutes: true,
  },
  // Android: Garmin Move IQ events never become Garmin Connect activities; workouts are sometimes
  // rewritten under a new ID when edited or re-synced.
  garmin: {
    source: "health_connect",
    stepsFactor: 1,
    walkCaptureProb: 0,
    rewriteProb: 0.15,
    allDayZone2Extra: 15,
    writesExerciseMinutes: false,
  },
  // iPhone: WHOOP counts steps (since 2025) and writes them to Apple Health when Steps sharing is
  // on, so steps arrive in full; activities are auto-detected. (On Android WHOOP steps often never
  // reach Health Connect; the report's stepsFactor 0.7 table models phone-only steps.)
  whoop: {
    source: "apple_healthkit",
    stepsFactor: 1,
    walkCaptureProb: 0.8,
    rewriteProb: 0,
    allDayZone2Extra: 10,
    writesExerciseMinutes: false,
  },
  // Android: Fitbit auto exercise recognition logs walks of roughly 10+ minutes.
  pixel: {
    source: "health_connect",
    stepsFactor: 1,
    walkCaptureProb: 0.9,
    rewriteProb: 0,
    allDayZone2Extra: 5,
    writesExerciseMinutes: false,
  },
};

export interface DeliveredData {
  snapshots: DailyMetricSnapshot[];
  workouts: WorkoutEvent[];
  /** Ground truth after de-duplication: minutes of each distinct recorded workout per local date. */
  expectedActiveByDate: Map<string, number>;
  expectedZone2ByDate: Map<string, number>;
  rewriteCount: number;
}

export function deliver(
  userId: string,
  watch: WatchId,
  truth: readonly TrueDay[],
  lensSeed: number,
  lensOverride: Partial<WatchLens> = {},
  timeZone: string = SIM_TIME_ZONE,
): DeliveredData {
  const lens = { ...WATCH_LENSES[watch], ...lensOverride };
  const rng = mulberry32(lensSeed);
  const snapshots: DailyMetricSnapshot[] = [];
  const workouts: WorkoutEvent[] = [];
  const expectedActiveByDate = new Map<string, number>();
  const expectedZone2ByDate = new Map<string, number>();
  let rewriteCount = 0;

  for (const day of truth) {
    const recorded = day.workouts.filter((w) => !w.incidentalWalk || rng() < lens.walkCaptureProb);
    let recordedSec = 0;
    let recordedZone2 = 0;
    recorded.forEach((w, idx) => {
      const durationSec = w.durationMin * 60;
      const zone2Minutes = Math.round(w.durationMin * w.zone2Fraction);
      const startedAt = localDateTimeToUtcIso(
        day.localDate,
        w.startHour,
        w.startMinute,
        0,
        timeZone,
      );
      const externalId = `${watch}-${userId}-${day.localDate}-${idx}`;
      const base: WorkoutEvent = {
        idempotencyKey: `${userId}:${lens.source}:${externalId}`,
        userId,
        source: lens.source,
        externalId,
        type: w.type,
        startedAt,
        durationSec,
        zone2Minutes,
        provenance: "watch",
      };
      workouts.push(base);
      // Walking workouts score only their steps: no Active minutes, Zone 2 or workout bonus.
      if (w.type !== "walking") {
        recordedSec += durationSec;
        recordedZone2 += zone2Minutes;
      }
      if (rng() < lens.rewriteProb) {
        // Garmin Connect rewrite: same session, new ID, timestamps nudged by the re-sync.
        rewriteCount += 1;
        const rewrittenId = `${externalId}-rewrite`;
        workouts.push({
          ...base,
          externalId: rewrittenId,
          idempotencyKey: `${userId}:${lens.source}:${rewrittenId}`,
          startedAt: new Date(Date.parse(startedAt) + 45_000).toISOString(),
        });
      }
    });
    expectedActiveByDate.set(day.localDate, Math.round(recordedSec / 60));
    expectedZone2ByDate.set(day.localDate, recordedZone2);

    snapshots.push({
      idempotencyKey: `${userId}:${lens.source}:${day.localDate}`,
      userId,
      source: lens.source,
      localDate: day.localDate,
      steps: Math.round(day.steps * lens.stepsFactor),
      sleepMinutes: day.sleepMinutes,
      // Daily totals the cross-watch rules must ignore: all-day Zone 2 and Apple's Exercise ring.
      zone2Minutes: recordedZone2 + lens.allDayZone2Extra,
      activeMinutes: lens.writesExerciseMinutes ? Math.round(recordedSec / 60) + 15 : 0,
      workoutCount: recorded.length,
      restingHr: day.restingHr,
      provenance: "watch",
    });
  }
  return { snapshots, workouts, expectedActiveByDate, expectedZone2ByDate, rewriteCount };
}
