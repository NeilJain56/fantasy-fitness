import { describe, expect, it } from "vitest";
import {
  buildSeasonWeeks,
  type DailyMetricSnapshot,
  DEFAULT_SCORING_RULESET,
  type Provenance,
  resolveDailySnapshotsForWeek,
  scoreDailyActiveAndWorkouts,
  scoreDailySleep,
  scoreDailySteps,
  scoreUserWeek,
  scoreWeeklyCardioTrend,
  scoreWeeklyConsistency,
  scoreWeeklyZone2,
  validateScoringRuleset,
  type WorkoutEvent,
} from "./index.js";

function makeSnapshot(overrides: Partial<DailyMetricSnapshot> = {}): DailyMetricSnapshot {
  return {
    idempotencyKey: "snap-key-1",
    userId: "u-alice",
    source: "apple_shortcut",
    localDate: "2026-04-06",
    steps: 10000,
    sleepMinutes: 450,
    zone2Minutes: 30,
    activeMinutes: 40,
    workoutCount: 1,
    provenance: "shortcut",
    ...overrides,
  };
}

describe("universal scoring curves & bounds", () => {
  it("scores tiered steps and strictly enforces the 16k daily cap (13 pts max)", () => {
    expect(scoreDailySteps(0)).toBe(0);
    expect(scoreDailySteps(5000)).toBe(5);
    expect(scoreDailySteps(10000)).toBe(10);
    expect(scoreDailySteps(13000)).toBe(11.5);
    expect(scoreDailySteps(16000)).toBe(13);
    expect(scoreDailySteps(35000)).toBe(13);
  });

  it("scores contiguous sleep bell curve boundaries without gaps", () => {
    expect(scoreDailySleep(0)).toBe(0);
    expect(scoreDailySleep(299)).toBe(0);
    expect(scoreDailySleep(300)).toBe(2);
    expect(scoreDailySleep(419)).toBe(2);
    expect(scoreDailySleep(420)).toBe(5);
    expect(scoreDailySleep(480)).toBe(5);
    expect(scoreDailySleep(540)).toBe(5);
    expect(scoreDailySleep(541)).toBe(3);
    expect(scoreDailySleep(720)).toBe(3);
  });

  it("scores weekly Zone 2 minutes with 180 min/wk cap (27 pts max)", () => {
    expect(scoreWeeklyZone2(0)).toBe(0);
    expect(scoreWeeklyZone2(90)).toBe(13.5);
    expect(scoreWeeklyZone2(180)).toBe(27);
    expect(scoreWeeklyZone2(360)).toBe(27);
  });

  it("scores active minutes (60 min/day cap) + workout bonus (daily cap 1 = 18 pts max)", () => {
    expect(scoreDailyActiveAndWorkouts(40, 0)).toEqual({
      activePoints: 10,
      workoutBonusPoints: 0,
      totalPoints: 10,
    });
    expect(scoreDailyActiveAndWorkouts(60, 1)).toEqual({
      activePoints: 15,
      workoutBonusPoints: 3,
      totalPoints: 18,
    });
    expect(scoreDailyActiveAndWorkouts(150, 4)).toEqual({
      activePoints: 15,
      workoutBonusPoints: 3,
      totalPoints: 18,
    });
  });

  it("rejects negative, NaN, Infinity metrics, prototype provenance, and invalid rulesets everywhere", () => {
    expect(() => scoreDailySteps(-1)).toThrow(RangeError);
    expect(() => scoreDailySteps(Number.NaN)).toThrow(RangeError);
    expect(() => scoreDailySleep(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => scoreWeeklyZone2(-5)).toThrow(RangeError);
    expect(() => scoreDailyActiveAndWorkouts(30, -1)).toThrow(RangeError);
    expect(() =>
      scoreDailySteps(1000, { ...DEFAULT_SCORING_RULESET, stepsTier2Cap: 5000 }),
    ).toThrow(RangeError);
    expect(() =>
      validateScoringRuleset({
        ...DEFAULT_SCORING_RULESET,
        sleepSweetSpotMaxMinutes: 350,
      }),
    ).toThrow(RangeError);
    expect(() => scoreWeeklyConsistency([makeSnapshot({ steps: Number.NaN })])).toThrow(RangeError);
  });
});

describe("source precedence, simulator isolation & workout deduplication", () => {
  const [week1] = buildSeasonWeeks({
    seasonStartDate: "2026-04-06",
    totalWeeks: 1,
    timeZone: "America/New_York",
  });

  it("enforces oauth > shortcut > manual regardless of order and breaks ties deterministically", () => {
    if (!week1) throw new Error("week1 missing");

    const manual = makeSnapshot({
      idempotencyKey: "m-1",
      source: "manual",
      provenance: "manual",
      steps: 20000,
    });
    const shortcut = makeSnapshot({
      idempotencyKey: "s-1",
      source: "apple_shortcut",
      provenance: "shortcut",
      steps: 9000,
    });
    const oauth = makeSnapshot({
      idempotencyKey: "o-1",
      source: "strava",
      provenance: "oauth",
      steps: 11000,
    });

    const resolvedA = resolveDailySnapshotsForWeek({
      userId: "u-alice",
      window: week1,
      snapshots: [manual, shortcut, oauth],
      isDemoLeague: false,
    });
    const resolvedB = resolveDailySnapshotsForWeek({
      userId: "u-alice",
      window: week1,
      snapshots: [oauth, manual, shortcut],
      isDemoLeague: false,
    });

    expect(resolvedA).toHaveLength(1);
    expect(resolvedA[0]?.provenance).toBe("oauth");
    expect(resolvedA[0]?.steps).toBe(11000);
    expect(resolvedB[0]).toEqual(resolvedA[0]);

    const fitbit = makeSnapshot({
      idempotencyKey: "z-key",
      source: "fitbit",
      provenance: "oauth",
      steps: 7777,
    });
    const tieWinner = resolveDailySnapshotsForWeek({
      userId: "u-alice",
      window: week1,
      snapshots: [oauth, fitbit],
      isDemoLeague: false,
    });
    expect(tieWinner[0]?.source).toBe("fitbit");
  });

  it("excludes simulator provenance AND simulator source outside demo leagues, and rejects prototype provenance", () => {
    if (!week1) throw new Error("week1 missing");

    const simProvenance = makeSnapshot({
      idempotencyKey: "sim-1",
      source: "simulator",
      provenance: "simulator",
      steps: 14000,
    });
    const sneakySimSource = makeSnapshot({
      idempotencyKey: "sim-2",
      source: "simulator",
      provenance: "manual",
      steps: 14000,
    });

    expect(
      resolveDailySnapshotsForWeek({
        userId: "u-alice",
        window: week1,
        snapshots: [simProvenance, sneakySimSource],
        isDemoLeague: false,
      }),
    ).toEqual([]);

    const demoResolved = resolveDailySnapshotsForWeek({
      userId: "u-alice",
      window: week1,
      snapshots: [simProvenance],
      isDemoLeague: true,
    });
    expect(demoResolved).toHaveLength(1);
    expect(demoResolved[0]?.steps).toBe(14000);

    const protoSnap = makeSnapshot({
      provenance: "toString" as unknown as Provenance,
    });
    expect(() =>
      resolveDailySnapshotsForWeek({
        userId: "u-alice",
        window: week1,
        snapshots: [protoSnap],
      }),
    ).toThrow(RangeError);
  });

  it("enforces consistency OR semantics (activeMinutes >= 20 || steps >= 6000) and exact 5-day threshold", () => {
    const fourDays = [
      makeSnapshot({ localDate: "2026-04-06", steps: 6000, activeMinutes: 0 }),
      makeSnapshot({ localDate: "2026-04-07", steps: 0, activeMinutes: 20 }),
      makeSnapshot({ localDate: "2026-04-08", steps: 6000, activeMinutes: 0 }),
      makeSnapshot({ localDate: "2026-04-09", steps: 0, activeMinutes: 20 }),
      makeSnapshot({ localDate: "2026-04-10", steps: 5999, activeMinutes: 19 }),
    ];
    expect(scoreWeeklyConsistency(fourDays)).toEqual({ streakDays: 4, bonusPoints: 0 });

    const fiveMixedDays = [
      ...fourDays.slice(0, 4),
      makeSnapshot({ localDate: "2026-04-10", steps: 6000, activeMinutes: 0 }),
    ];
    expect(scoreWeeklyConsistency(fiveMixedDays)).toEqual({ streakDays: 5, bonusPoints: 5 });
  });

  it("averages multi-day varying VO2 Max and Resting HR readings and guards IEEE-754 float drift", () => {
    // VO2 Max mean [42, 48] = 45 < baseline 46; HR mean [60, 62] = 61 > baseline 58 -> 0
    const belowBaseline = [
      makeSnapshot({ localDate: "2026-04-06", vo2Max: 42, restingHr: 60 }),
      makeSnapshot({ localDate: "2026-04-07", vo2Max: 48, restingHr: 62 }),
    ];
    expect(scoreWeeklyCardioTrend(belowBaseline, { avgVo2Max: 46, avgRestingHr: 58 })).toBe(0);

    // VO2 Max mean [44, 48] = 46 meets baseline 46
    const meetsVo2 = [
      makeSnapshot({ localDate: "2026-04-06", vo2Max: 44, restingHr: 62 }),
      makeSnapshot({ localDate: "2026-04-07", vo2Max: 48, restingHr: 62 }),
    ];
    expect(scoreWeeklyCardioTrend(meetsVo2, { avgVo2Max: 46 })).toBe(4);

    // Resting HR mean [56, 60] = 58 meets baseline 58 (fails if `/ hrCount` omitted -> 116 > 58, or branch dropped)
    const meetsHr = [
      makeSnapshot({ localDate: "2026-04-06", restingHr: 56 }),
      makeSnapshot({ localDate: "2026-04-07", restingHr: 60 }),
    ];
    expect(scoreWeeklyCardioTrend(meetsHr, { avgRestingHr: 58 })).toBe(4);

    // Identical decimals (45.2 * 7 / 7) tolerance
    const heldFloat = Array.from({ length: 7 }, (_, i) =>
      makeSnapshot({ localDate: `2026-04-0${i + 6}`, vo2Max: 45.2 }),
    );
    expect(scoreWeeklyCardioTrend(heldFloat, { avgVo2Max: 45.2 })).toBe(4);
  });

  it("ignores cross-user data, deduplicates externalId workouts, enforces daily workout precedence & NY timezone", () => {
    if (!week1) throw new Error("week1 missing");

    const customRuleset = { ...DEFAULT_SCORING_RULESET, version: 2, workoutBonusDailyCap: 2 };
    const snapshots: DailyMetricSnapshot[] = [
      // Alice Monday: oauth with workoutCount: 0 (manual workout below must NOT award bonus)
      makeSnapshot({
        idempotencyKey: "alice-mon-oauth",
        localDate: "2026-04-06",
        source: "strava",
        provenance: "oauth",
        steps: 10000,
        sleepMinutes: 450,
        zone2Minutes: 40,
        activeMinutes: 40,
        workoutCount: 0,
      }),
      // Bob Tuesday: another user's metrics must be ignored
      makeSnapshot({
        idempotencyKey: "bob-tue",
        userId: "u-bob",
        localDate: "2026-04-07",
        steps: 25000,
        sleepMinutes: 480,
        zone2Minutes: 180,
        activeMinutes: 120,
        workoutCount: 2,
      }),
    ];

    const workouts: WorkoutEvent[] = [
      // Manual workout on Alice Monday -> overridden by Strava (oauth) snapshot with workoutCount: 0
      {
        idempotencyKey: "w-mon-manual",
        userId: "u-alice",
        source: "manual",
        externalId: "man-1",
        type: "walk",
        startedAt: "2026-04-06T16:00:00.000Z",
        durationSec: 2400,
        provenance: "manual",
      },
      // Two shortcut events with DIFFERENT idempotencyKeys but SAME externalId on Tue -> count ONLY once!
      {
        idempotencyKey: "w-tue-a",
        userId: "u-alice",
        source: "apple_shortcut",
        externalId: "hk-shared-id",
        type: "run",
        startedAt: "2026-04-07T16:00:00.000Z",
        durationSec: 1800,
        provenance: "shortcut",
      },
      {
        idempotencyKey: "w-tue-b",
        userId: "u-alice",
        source: "apple_shortcut",
        externalId: "hk-shared-id",
        type: "run",
        startedAt: "2026-04-07T16:00:00.000Z",
        durationSec: 1800,
        provenance: "shortcut",
      },
      // Distinct second workout on Tue -> counts under custom workoutBonusDailyCap: 2!
      {
        idempotencyKey: "w-tue-c",
        userId: "u-alice",
        source: "apple_shortcut",
        externalId: "hk-tue-second",
        type: "lift",
        startedAt: "2026-04-07T22:00:00.000Z",
        durationSec: 1800,
        provenance: "shortcut",
      },
      // Sunday-night NY workout inside week1 whose UTC date is Monday (2026-04-13T02:30Z = Sun 2026-04-12 22:30 EDT)
      {
        idempotencyKey: "w-sun-night-ny",
        userId: "u-alice",
        source: "apple_shortcut",
        externalId: "hk-sun-night",
        type: "run",
        startedAt: "2026-04-13T02:30:00.000Z",
        durationSec: 1800,
        provenance: "shortcut",
      },
      // Bob workout -> ignored for Alice
      {
        idempotencyKey: "w-bob",
        userId: "u-bob",
        source: "apple_shortcut",
        externalId: "hk-bob",
        type: "run",
        startedAt: "2026-04-08T16:00:00.000Z",
        durationSec: 3600,
        provenance: "shortcut",
      },
    ];

    const breakdown = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "America/New_York",
      snapshots,
      workouts,
      ruleset: customRuleset,
      isDemoLeague: false,
    });

    expect(breakdown.rulesetVersion).toBe(2);
    expect(breakdown.resolvedDayCount).toBe(1);
    expect(breakdown.dailyBreakdowns).toHaveLength(7);
    // Monday: manual workout excluded by oauth precedence
    expect(breakdown.dailyBreakdowns[0]?.qualifyingWorkoutCount).toBe(0);
    expect(breakdown.dailyBreakdowns[0]?.workoutBonusPoints).toBe(0);
    // Tuesday: duplicate externalId deduped + second distinct externalId counted => 2 * 3 = 6 pts
    expect(breakdown.dailyBreakdowns[1]?.source).toBeNull();
    expect(breakdown.dailyBreakdowns[1]?.qualifyingWorkoutCount).toBe(2);
    expect(breakdown.dailyBreakdowns[1]?.workoutBonusPoints).toBe(6);
    // Sunday 2026-04-12: late-Sunday NY workout mapped into index 6 (+3 pts)
    expect(breakdown.dailyBreakdowns[6]?.localDate).toBe("2026-04-12");
    expect(breakdown.dailyBreakdowns[6]?.qualifyingWorkoutCount).toBe(1);
    expect(breakdown.dailyBreakdowns[6]?.workoutBonusPoints).toBe(3);
    // Monday active (10) + Tuesday (6) + Sunday (3) = 19 pts
    expect(breakdown.categories.activeMinutes).toBe(19);
    expect(breakdown.ownTotalPoints).toBe(10 + 5 + 6 + 19);
  });
});
