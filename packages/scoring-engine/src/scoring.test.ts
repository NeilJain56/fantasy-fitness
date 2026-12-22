import { describe, expect, it } from "vitest";
import {
  buildSeasonWeeks,
  computeTrailingCardioBaseline,
  type DailyMetricSnapshot,
  DEFAULT_SCORING_RULESET,
  mergeDailySnapshotsForWeek,
  type Provenance,
  resolveDailySnapshotsForWeek,
  SCORING_PRESETS,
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

  it("scores the sleep bell curve (5 pts for 7–9h, 3 pts over 9h) and supports custom caps", () => {
    expect(scoreDailySleep(0)).toBe(0);
    expect(scoreDailySleep(299)).toBe(0);
    expect(scoreDailySleep(300)).toBe(2);
    expect(scoreDailySleep(419)).toBe(2);
    expect(scoreDailySleep(420)).toBe(5);
    expect(scoreDailySleep(480)).toBe(5);
    expect(scoreDailySleep(540)).toBe(5);
    expect(scoreDailySleep(541)).toBe(3);
    expect(scoreDailySleep(720)).toBe(3);
    expect(scoreDailySleep(541, { ...DEFAULT_SCORING_RULESET, sleepOverMaxPoints: 5 })).toBe(5);
  });

  it("scores weekly Zone 2 minutes with 180 min/wk cap (27 pts max)", () => {
    expect(scoreWeeklyZone2(0)).toBe(0);
    expect(scoreWeeklyZone2(90)).toBe(13.5);
    expect(scoreWeeklyZone2(180)).toBe(27);
    expect(scoreWeeklyZone2(360)).toBe(27);
  });

  it("scores active minutes (45 min/day cap) + workout bonus (daily cap 1 = 14.25 pts max)", () => {
    expect(scoreDailyActiveAndWorkouts(40, 0)).toEqual({
      activePoints: 10,
      workoutBonusPoints: 0,
      totalPoints: 10,
    });
    expect(scoreDailyActiveAndWorkouts(60, 1)).toEqual({
      activePoints: 11.25,
      workoutBonusPoints: 3,
      totalPoints: 14.25,
    });
    expect(scoreDailyActiveAndWorkouts(150, 4)).toEqual({
      activePoints: 11.25,
      workoutBonusPoints: 3,
      totalPoints: 14.25,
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

describe("cross-watch metrics (every week)", () => {
  const [week] = buildSeasonWeeks({
    seasonStartDate: "2026-12-28",
    totalWeeks: 1,
    timeZone: "UTC",
  });
  const [earlierWeek] = buildSeasonWeeks({
    seasonStartDate: "2026-04-06",
    totalWeeks: 1,
    timeZone: "UTC",
  });
  const watchDay = (localDate: string, overrides: Partial<DailyMetricSnapshot> = {}) =>
    makeSnapshot({
      idempotencyKey: `watch-${localDate}`,
      source: "apple_healthkit",
      provenance: "watch",
      localDate,
      steps: 8000,
      // Apple Watch Exercise ring minutes and all-day Zone 2: not available from every watch
      activeMinutes: 50,
      zone2Minutes: 25,
      workoutCount: 1,
      vo2Max: 48,
      restingHr: 60,
      ...overrides,
    });
  const watchWorkout = (
    externalId: string,
    startedAt: string,
    durationSec: number,
    zone2Minutes?: number,
  ): WorkoutEvent => ({
    idempotencyKey: `key-${externalId}`,
    userId: "u-alice",
    source: "apple_healthkit",
    externalId,
    type: "running",
    startedAt,
    durationSec,
    ...(zone2Minutes !== undefined ? { zone2Minutes } : {}),
    provenance: "watch",
  });

  it("takes watch-day Active and Zone 2 minutes from recorded workouts only", () => {
    if (!week) throw new Error("week missing");
    const score = scoreUserWeek({
      userId: "u-alice",
      window: week,
      timeZone: "UTC",
      snapshots: [watchDay("2026-12-28"), watchDay("2026-12-29")],
      workouts: [watchWorkout("run", "2026-12-28T12:00:00.000Z", 1800, 12)],
    });
    const [mon, tue] = score.dailyBreakdowns;
    expect(mon).toMatchObject({ activeMinutes: 30, zone2Minutes: 12, qualifyingWorkoutCount: 1 });
    // No recorded workout: Exercise ring minutes and all-day Zone 2 no longer count
    expect(tue).toMatchObject({ activeMinutes: 0, zone2Minutes: 0, steps: 8000 });
    // Steps still carry the consistency day
    expect(tue?.isConsistencyDay).toBe(true);
  });

  it("gives walking workouts nothing beyond their steps, whichever watch logged them", () => {
    if (!week) throw new Error("week missing");
    const walk = (externalId: string, startedAt: string, durationSec: number): WorkoutEvent => ({
      ...watchWorkout(externalId, startedAt, durationSec, 8),
      type: "walking",
    });
    const score = scoreUserWeek({
      userId: "u-alice",
      window: week,
      timeZone: "UTC",
      // The watch's own workoutCount includes the walk and a 10-minute session.
      snapshots: [
        watchDay("2026-12-28", { workoutCount: 1 }),
        watchDay("2026-12-29", { workoutCount: 3 }),
      ],
      workouts: [
        walk("mon-walk", "2026-12-28T12:00:00.000Z", 1800),
        walk("tue-walk", "2026-12-29T07:00:00.000Z", 1500),
        watchWorkout("tue-short", "2026-12-29T09:00:00.000Z", 600, 2),
        watchWorkout("tue-run", "2026-12-29T18:00:00.000Z", 2400, 20),
      ],
    });
    const [mon, tue] = score.dailyBreakdowns;
    expect(mon).toMatchObject({ activeMinutes: 0, zone2Minutes: 0, qualifyingWorkoutCount: 0 });
    expect(mon?.workoutBonusPoints).toBe(0);
    // Run (40 min) + short session (10 min) count toward Active; only the run earns the bonus.
    expect(tue).toMatchObject({ activeMinutes: 50, zone2Minutes: 22, qualifyingWorkoutCount: 1 });
    expect(tue?.activePoints).toBe(11.25);
  });

  it("applies to every week, whatever its start date", () => {
    if (!earlierWeek) throw new Error("earlier week missing");
    const score = scoreUserWeek({
      userId: "u-alice",
      window: earlierWeek,
      timeZone: "UTC",
      snapshots: [watchDay("2026-04-07")],
      workouts: [],
    });
    expect(score.dailyBreakdowns[1]).toMatchObject({ activeMinutes: 0, zone2Minutes: 0 });
  });

  it("scores the cardio trend from resting HR only, ignoring VO2 Max", () => {
    if (!week) throw new Error("week missing");
    const score = (restingHr: number) =>
      scoreUserWeek({
        userId: "u-alice",
        window: week,
        timeZone: "UTC",
        snapshots: [watchDay("2026-12-28", { restingHr, vo2Max: 55 })],
        workouts: [],
        // VO2 Max improved, resting HR worse than baseline
        baseline: { avgVo2Max: 45, avgRestingHr: 58 },
      }).cardioTrendPoints;
    expect(score(62)).toBe(0);
    expect(score(56)).toBe(DEFAULT_SCORING_RULESET.cardioTrendWeeklyBonus);
  });

  it("never overrides manual patches", () => {
    if (!week) throw new Error("week missing");
    const score = scoreUserWeek({
      userId: "u-alice",
      window: week,
      timeZone: "UTC",
      snapshots: [
        makeSnapshot({
          idempotencyKey: "manual-mon",
          source: "manual",
          provenance: "manual",
          localDate: "2026-12-28",
          activeMinutes: 40,
          zone2Minutes: 20,
          workoutCount: 0,
        }),
      ],
      workouts: [],
    });
    expect(score.dailyBreakdowns[0]).toMatchObject({ activeMinutes: 40, zone2Minutes: 20 });
  });
});

describe("watch workouts rewritten under new IDs", () => {
  it("counts a same-source workout once when a copy overlaps it, but keeps back-to-back sessions", () => {
    const [week] = buildSeasonWeeks({
      seasonStartDate: "2026-04-06",
      totalWeeks: 1,
      timeZone: "UTC",
    });
    if (!week) throw new Error("week missing");
    const workout = (externalId: string, startedAt: string, durationSec: number): WorkoutEvent => ({
      idempotencyKey: `key-${externalId}`,
      userId: "u-alice",
      source: "apple_healthkit",
      externalId,
      type: "running",
      startedAt,
      durationSec,
      provenance: "watch",
    });
    const snapshot = makeSnapshot({
      idempotencyKey: "watch-mon",
      source: "apple_healthkit",
      provenance: "watch",
      localDate: "2026-04-06",
      activeMinutes: 45,
      workoutCount: 1,
    });

    const rewritten = scoreUserWeek({
      userId: "u-alice",
      window: week,
      timeZone: "UTC",
      snapshots: [snapshot],
      workouts: [
        workout("garmin-original", "2026-04-06T12:00:00.000Z", 2700),
        // Garmin Connect re-wrote the same run after the Apple Health link was reset
        workout("garmin-rewrite", "2026-04-06T12:00:00.000Z", 2700),
      ],
    });
    expect(rewritten.dailyBreakdowns[0]?.qualifyingWorkoutCount).toBe(1);

    const twoSessions = scoreUserWeek({
      userId: "u-alice",
      window: week,
      timeZone: "UTC",
      snapshots: [snapshot],
      workouts: [
        workout("run", "2026-04-06T12:00:00.000Z", 2700),
        workout("lift", "2026-04-06T12:50:00.000Z", 1800),
      ],
    });
    expect(twoSessions.dailyBreakdowns[0]?.qualifyingWorkoutCount).toBe(2);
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
    });
    const resolvedB = resolveDailySnapshotsForWeek({
      userId: "u-alice",
      window: week1,
      snapshots: [oauth, manual, shortcut],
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
    });
    expect(tieWinner[0]?.source).toBe("fitbit");
  });

  it("always excludes simulator provenance AND simulator source, and rejects prototype provenance", () => {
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
      }),
    ).toEqual([]);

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

  it("averages multi-day Resting HR readings, ignores VO2 Max, and guards IEEE-754 float drift", () => {
    // HR mean [60, 62] = 61 > baseline 58 -> 0
    const belowBaseline = [
      makeSnapshot({ localDate: "2026-04-06", vo2Max: 42, restingHr: 60 }),
      makeSnapshot({ localDate: "2026-04-07", vo2Max: 48, restingHr: 62 }),
    ];
    expect(scoreWeeklyCardioTrend(belowBaseline, { avgVo2Max: 46, avgRestingHr: 58 })).toBe(0);

    // VO2 Max improved but no resting HR baseline: VO2 Max is not scored
    const vo2Only = [
      makeSnapshot({ localDate: "2026-04-06", vo2Max: 50, restingHr: 62 }),
      makeSnapshot({ localDate: "2026-04-07", vo2Max: 52, restingHr: 62 }),
    ];
    expect(scoreWeeklyCardioTrend(vo2Only, { avgVo2Max: 46 })).toBe(0);

    // Holding the baseline is not enough: mean [56, 60] = 58 equals baseline 58 -> 0
    const meetsHr = [
      makeSnapshot({ localDate: "2026-04-06", restingHr: 56 }),
      makeSnapshot({ localDate: "2026-04-07", restingHr: 60 }),
    ];
    expect(scoreWeeklyCardioTrend(meetsHr, { avgRestingHr: 58 })).toBe(0);
    // Resting HR mean [56, 58] = 57 is 1 bpm below baseline 58 (fails if `/ hrCount` omitted)
    const droppedHr = [
      makeSnapshot({ localDate: "2026-04-06", restingHr: 56 }),
      makeSnapshot({ localDate: "2026-04-07", restingHr: 58 }),
    ];
    expect(scoreWeeklyCardioTrend(droppedHr, { avgRestingHr: 58 })).toBe(4);
    expect(scoreWeeklyCardioTrend(droppedHr, { avgRestingHr: 57.9 })).toBe(0);

    // Exactly 1 bpm below in decimals (57.3 * 7 / 7 vs 58.3) passes the float tolerance
    const droppedFloat = Array.from({ length: 7 }, (_, i) =>
      makeSnapshot({ localDate: `2026-04-0${i + 6}`, restingHr: 57.3 }),
    );
    expect(scoreWeeklyCardioTrend(droppedFloat, { avgRestingHr: 58.3 })).toBe(4);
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

describe("Beta PMF v2: field-level merge, presets, SyncTrustSummary, OAuth workout credit & 28d baseline", () => {
  const [week1] = buildSeasonWeeks({
    seasonStartDate: "2026-04-06",
    totalWeeks: 1,
    timeZone: "UTC",
  });

  it("merges Strava oauth workouts/Z2 + Apple Watch shortcut steps/sleep while allowing manual 0m gap-fills without overwriting automated fields", () => {
    if (!week1) throw new Error("week1 missing");

    const stravaSnap = makeSnapshot({
      idempotencyKey: "strava-mon",
      source: "strava",
      provenance: "oauth",
      localDate: "2026-04-06",
      steps: 0,
      sleepMinutes: 0,
      zone2Minutes: 45,
      activeMinutes: 60,
      workoutCount: 1,
    });
    const watchSnap = makeSnapshot({
      idempotencyKey: "watch-mon",
      source: "apple_shortcut",
      provenance: "shortcut",
      localDate: "2026-04-06",
      steps: 10000,
      sleepMinutes: 450,
      zone2Minutes: 0,
      activeMinutes: 25,
      workoutCount: 1,
    });
    // Tuesday: watch synced steps & sleep (activeMinutes: 0, zone2Minutes: 0) + manual patched Zone 2 & lifting workout
    const watchTue = makeSnapshot({
      idempotencyKey: "watch-tue",
      source: "health_auto_export",
      provenance: "shortcut",
      localDate: "2026-04-07",
      steps: 8000,
      sleepMinutes: 440,
      zone2Minutes: 0,
      activeMinutes: 0,
      workoutCount: 0,
    });
    const manualTuePatch = makeSnapshot({
      idempotencyKey: "man-tue",
      source: "manual",
      provenance: "manual",
      localDate: "2026-04-07",
      steps: 25000, // Blocked from overwriting watchTue 8000!
      sleepMinutes: 0,
      zone2Minutes: 30, // Gap-filled!
      activeMinutes: 50, // Gap-filled!
      workoutCount: 1, // Gap-filled because watchTue had 0 active/workouts!
    });

    const merged = mergeDailySnapshotsForWeek({
      userId: "u-alice",
      window: week1,
      snapshots: [manualTuePatch, stravaSnap, watchSnap, watchTue],
    });
    expect(merged).toHaveLength(2);
    expect(merged[0]?.snapshot.steps).toBe(10000);
    expect(merged[0]?.snapshot.sleepMinutes).toBe(450);
    expect(merged[0]?.snapshot.zone2Minutes).toBe(45);
    expect(merged[0]?.snapshot.activeMinutes).toBe(60);

    expect(merged[1]?.snapshot.steps).toBe(8000); // NOT 25000!
    expect(merged[1]?.snapshot.zone2Minutes).toBe(30);
    expect(merged[1]?.snapshot.activeMinutes).toBe(50);
    expect(merged[1]?.manualPatchedFields).toEqual([
      "zone2Minutes",
      "activeMinutes",
      "workoutCount",
    ]);

    // Wednesday: OAuth workout-only event (e.g. Strava ride) credits activeMinutes & zone2Minutes automatically
    const stravaWedWorkout: WorkoutEvent = {
      idempotencyKey: "w-strava-wed",
      userId: "u-alice",
      source: "strava",
      externalId: "strava-99",
      type: "ride",
      startedAt: "2026-04-08T14:00:00.000Z",
      durationSec: 3600,
      zone2Minutes: 40,
      provenance: "oauth",
    };

    const weekScore = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [manualTuePatch, stravaSnap, watchSnap, watchTue],
      workouts: [stravaWedWorkout],
    });

    expect(weekScore.dailyBreakdowns[2]?.source).toBe("strava");
    expect(weekScore.dailyBreakdowns[2]?.activeMinutes).toBe(60);
    expect(weekScore.dailyBreakdowns[2]?.zone2Minutes).toBe(40);
    expect(weekScore.dailyBreakdowns[1]?.manualPatchedFields).toContain("zone2Minutes");
    expect(weekScore.syncTrust).toEqual({
      oauthDays: 2, // Mon (oauth+shortcut, 0 manual) & Wed (oauth)
      watchDays: 0,
      manualDays: 0,
      patchedDays: 1, // Tue patched manually
      simulatorDays: 0,
      scoredDays: 3,
      tier: "hybrid",
    });

    const autoOnlyScore = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [stravaSnap, watchSnap],
      workouts: [stravaWedWorkout],
    });
    expect(autoOnlyScore.syncTrust?.tier).toBe("watch_synced");

    const pureOauthScore = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [stravaSnap],
      workouts: [stravaWedWorkout],
    });
    expect(pureOauthScore.syncTrust?.tier).toBe("verified_oauth");

    // Manual vo2Max/restingHr gap-fill MUST downgrade verified_oauth -> hybrid (anti-sandbagging invariant)
    const manualCardioPatch = makeSnapshot({
      idempotencyKey: "man-vo2",
      source: "manual",
      provenance: "manual",
      localDate: "2026-04-06",
      steps: 0,
      sleepMinutes: 0,
      zone2Minutes: 0,
      activeMinutes: 0,
      workoutCount: 0,
      vo2Max: 52,
      restingHr: 48,
    });
    const cardioHybrid = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [stravaSnap, manualCardioPatch],
    });
    expect(cardioHybrid.syncTrust?.tier).toBe("hybrid");
    expect(cardioHybrid.dailyBreakdowns[0]?.manualPatchedFields).toEqual(["vo2Max", "restingHr"]);

    // Pure shortcut -> watch_synced (watchDays: 1); hybrid with separate manual day -> hybrid; manual-only -> manual_only; no-data / all-zero -> no_data
    const watchOnly = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [watchSnap],
    });
    expect(watchOnly.syncTrust).toEqual({
      oauthDays: 0,
      watchDays: 1,
      manualDays: 0,
      patchedDays: 0,
      simulatorDays: 0,
      scoredDays: 1,
      tier: "watch_synced",
    });

    const manualWed = makeSnapshot({
      idempotencyKey: "man-wed",
      source: "manual",
      provenance: "manual",
      localDate: "2026-04-08",
      steps: 7000,
      sleepMinutes: 420,
      zone2Minutes: 0,
      activeMinutes: 30,
      workoutCount: 1,
    });
    expect(
      scoreUserWeek({ userId: "u-alice", window: week1, timeZone: "UTC", snapshots: [manualWed] })
        .syncTrust?.tier,
    ).toBe("manual_only");
    expect(
      scoreUserWeek({
        userId: "u-alice",
        window: week1,
        timeZone: "UTC",
        snapshots: [watchSnap, manualWed],
      }).syncTrust?.tier,
    ).toBe("hybrid");

    const allZeroOauth = makeSnapshot({
      idempotencyKey: "zero-oauth",
      source: "strava",
      provenance: "oauth",
      localDate: "2026-04-09",
      steps: 0,
      sleepMinutes: 0,
      zone2Minutes: 0,
      activeMinutes: 0,
      workoutCount: 0,
    });
    const zeroScore = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [allZeroOauth],
    });
    expect(zeroScore.syncTrust?.tier).toBe("no_data");
    expect(zeroScore.syncTrust?.scoredDays).toBe(0);
    // All-zero oauth snapshot on Wednesday does NOT pollute manual-only Wednesday into hybrid
    expect(
      scoreUserWeek({
        userId: "u-alice",
        window: week1,
        timeZone: "UTC",
        snapshots: [{ ...allZeroOauth, localDate: "2026-04-08" }, manualWed],
      }).syncTrust?.tier,
    ).toBe("manual_only");
  });

  it("blocks manual workout/active stacking on OAuth/shortcut workout days without double-counting OAuth snapshots, and allows multi-provider OAuth workouts", () => {
    if (!week1) throw new Error("week1 missing");

    // 1. OAuth WorkoutEvent overrides manual activeMinutes/zone2Minutes/workoutCount even when manual logged huge numbers
    const manualInflated = makeSnapshot({
      idempotencyKey: "man-thu",
      source: "manual",
      provenance: "manual",
      localDate: "2026-04-09",
      steps: 0,
      sleepMinutes: 0,
      activeMinutes: 120,
      zone2Minutes: 90,
      workoutCount: 3,
    });
    const stravaThuWorkout: WorkoutEvent = {
      idempotencyKey: "w-strava-thu",
      userId: "u-alice",
      source: "strava",
      externalId: "strava-thu",
      type: "run",
      startedAt: "2026-04-09T12:00:00.000Z",
      durationSec: 1800, // 30 mins
      zone2Minutes: 20,
      provenance: "oauth",
    };
    const overrideRes = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [manualInflated],
      workouts: [stravaThuWorkout],
      ruleset: { ...DEFAULT_SCORING_RULESET, workoutBonusDailyCap: 3 },
    });
    expect(overrideRes.dailyBreakdowns[3]?.activeMinutes).toBe(30);
    expect(overrideRes.dailyBreakdowns[3]?.zone2Minutes).toBe(20);
    expect(overrideRes.dailyBreakdowns[3]?.qualifyingWorkoutCount).toBe(1);
    expect(overrideRes.syncTrust?.tier).toBe("verified_oauth");

    // 2. Multi-provider OAuth: Fitbit oauth snapshot (workoutCount: 0) + Strava oauth WorkoutEvent MUST count Strava's workout!
    const fitbitFri = makeSnapshot({
      idempotencyKey: "fitbit-fri",
      source: "fitbit",
      provenance: "oauth",
      localDate: "2026-04-10",
      steps: 10000,
      sleepMinutes: 450,
      zone2Minutes: 25,
      activeMinutes: 40,
      workoutCount: 0,
    });
    const stravaFriWorkout: WorkoutEvent = {
      idempotencyKey: "w-strava-fri",
      userId: "u-alice",
      source: "strava",
      externalId: "strava-fri",
      type: "ride",
      startedAt: "2026-04-10T15:00:00.000Z",
      durationSec: 2400, // must NOT double-count fitbit's already oauth activeMinutes: 40!
      zone2Minutes: 20,
      provenance: "oauth",
    };
    // 3. Shortcut snapshot (activeMinutes: 40, workoutCount: 0) blocks manual snapshot workoutCount: 2
    const shortcutSat = makeSnapshot({
      idempotencyKey: "sc-sat",
      source: "apple_shortcut",
      provenance: "shortcut",
      localDate: "2026-04-11",
      steps: 8000,
      sleepMinutes: 450,
      zone2Minutes: 10,
      activeMinutes: 40,
      workoutCount: 0,
    });
    const manualSat = makeSnapshot({
      idempotencyKey: "man-sat",
      source: "manual",
      provenance: "manual",
      localDate: "2026-04-11",
      workoutCount: 2,
    });

    const multiRes = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [fitbitFri, shortcutSat, manualSat],
      workouts: [stravaFriWorkout],
    });
    expect(multiRes.dailyBreakdowns[4]?.activeMinutes).toBe(40); // Non-stacking oauth!
    expect(multiRes.dailyBreakdowns[4]?.zone2Minutes).toBe(25);
    expect(multiRes.dailyBreakdowns[4]?.qualifyingWorkoutCount).toBe(1); // Strava workout counted!
    expect(multiRes.dailyBreakdowns[5]?.qualifyingWorkoutCount).toBe(0); // Manual blocked!
  });

  it("validates all 4 SCORING_PRESETS and boosts strength, endurance & casual profiles under tailored presets", () => {
    for (const preset of Object.values(SCORING_PRESETS)) {
      expect(() => validateScoringRuleset(preset.ruleset)).not.toThrow();
    }
    if (!week1) throw new Error("week1 missing");

    const lifterSnaps = week1.localDates.slice(0, 4).map((localDate, idx) =>
      makeSnapshot({
        idempotencyKey: `lift-${idx}`,
        localDate,
        steps: 5500,
        sleepMinutes: 460,
        zone2Minutes: 10,
        activeMinutes: 75,
        workoutCount: 2,
      }),
    );
    expect(
      scoreUserWeek({
        userId: "u-alice",
        window: week1,
        timeZone: "UTC",
        snapshots: lifterSnaps,
        ruleset: SCORING_PRESETS.strength.ruleset,
      }).ownTotalPoints,
    ).toBeGreaterThan(
      scoreUserWeek({
        userId: "u-alice",
        window: week1,
        timeZone: "UTC",
        snapshots: lifterSnaps,
        ruleset: SCORING_PRESETS.balanced.ruleset,
      }).ownTotalPoints + 40,
    );

    const enduranceSnaps = week1.localDates.slice(0, 6).map((localDate, idx) =>
      makeSnapshot({
        idempotencyKey: `end-${idx}`,
        localDate,
        steps: 9000,
        sleepMinutes: 460,
        zone2Minutes: 55, // 330m/wk beats balanced 180m cap
        activeMinutes: 110, // > 60m cap
        workoutCount: 2,
      }),
    );
    expect(
      scoreUserWeek({
        userId: "u-alice",
        window: week1,
        timeZone: "UTC",
        snapshots: enduranceSnaps,
        ruleset: SCORING_PRESETS.endurance.ruleset,
      }).ownTotalPoints,
    ).toBeGreaterThan(
      scoreUserWeek({
        userId: "u-alice",
        window: week1,
        timeZone: "UTC",
        snapshots: enduranceSnaps,
        ruleset: SCORING_PRESETS.balanced.ruleset,
      }).ownTotalPoints + 50,
    );

    const casualSnaps = week1.localDates.slice(0, 4).map((localDate, idx) =>
      makeSnapshot({
        idempotencyKey: `cas-${idx}`,
        localDate,
        steps: 7000,
        sleepMinutes: 365, // 6h05m -> full 5 pts in casual vs 2 pts in balanced
        zone2Minutes: 0,
        activeMinutes: 20,
        workoutCount: 1, // 6 pts in casual vs 3 pts + 4-day streak +10!
      }),
    );
    expect(
      scoreUserWeek({
        userId: "u-alice",
        window: week1,
        timeZone: "UTC",
        snapshots: casualSnaps,
        ruleset: SCORING_PRESETS.casual.ruleset,
      }).ownTotalPoints,
    ).toBeGreaterThan(
      scoreUserWeek({
        userId: "u-alice",
        window: week1,
        timeZone: "UTC",
        snapshots: casualSnaps,
        ruleset: SCORING_PRESETS.balanced.ruleset,
      }).ownTotalPoints + 30,
    );
  });

  it("computes trailing 28-day CardioBaseline honoring exact inclusive/exclusive calendar boundaries", () => {
    // currentWeekStartLocalDate = 2026-04-06 -> 28d inclusive window is [2026-03-09 .. 2026-04-05]
    const exactInLower = makeSnapshot({
      idempotencyKey: "in-lower",
      localDate: "2026-03-09",
      vo2Max: 44,
      restingHr: 60,
    });
    const exactInUpper = makeSnapshot({
      idempotencyKey: "in-upper",
      localDate: "2026-04-05",
      vo2Max: 48,
      restingHr: 56,
    });
    const exactOutLower = makeSnapshot({
      idempotencyKey: "out-lower",
      localDate: "2026-03-08",
      vo2Max: 20,
      restingHr: 95,
    });
    const currentWeekSnap = makeSnapshot({
      idempotencyKey: "curr",
      localDate: "2026-04-06",
      vo2Max: 90,
      restingHr: 35,
    });

    const baseline = computeTrailingCardioBaseline({
      userId: "u-alice",
      currentWeekStartLocalDate: "2026-04-06",
      snapshots: [exactInLower, exactInUpper, exactOutLower, currentWeekSnap],
    });
    expect(baseline).toEqual({ avgVo2Max: 46, avgRestingHr: 58 });

    expect(
      computeTrailingCardioBaseline({
        userId: "u-alice",
        currentWeekStartLocalDate: "2026-04-06",
        snapshots: [currentWeekSnap, exactOutLower],
      }),
    ).toBeUndefined();

    expect(() =>
      computeTrailingCardioBaseline({
        userId: "u-alice",
        currentWeekStartLocalDate: "2026-04-06",
        snapshots: [],
        lookbackDays: 0,
      }),
    ).toThrow(RangeError);
  });

  it("enforces dayResetHour=8 across week start and end boundaries", () => {
    if (!week1) throw new Error("week1 missing");
    // In America/Phoenix (UTC-7), week starts 2026-04-06 08:00 local = 2026-04-06T15:00:00Z,
    // and ends 2026-04-13 08:00 local = 2026-04-13T15:00:00Z.
    const preStartMon3Am: WorkoutEvent = {
      idempotencyKey: "ns-pre",
      userId: "u-alice",
      source: "apple_shortcut",
      externalId: "ns-pre",
      type: "run",
      startedAt: "2026-04-06T10:00:00.000Z", // 03:00 AM Apr 6 -> belongs to prior week!
      durationSec: 1800,
      provenance: "shortcut",
    };
    const sunShiftPostMidnight3Am: WorkoutEvent = {
      idempotencyKey: "ns-sun",
      userId: "u-alice",
      source: "apple_shortcut",
      externalId: "ns-sun",
      type: "run",
      startedAt: "2026-04-13T10:00:00.000Z", // 03:00 AM Apr 13 -> belongs to Sunday 2026-04-12 shift!
      durationSec: 1800,
      provenance: "shortcut",
    };
    const midWeekTue1Am: WorkoutEvent = {
      idempotencyKey: "ns-1",
      userId: "u-alice",
      source: "apple_shortcut",
      externalId: "ns-run-1",
      type: "run",
      startedAt: "2026-04-07T08:00:00.000Z", // 01:00 AM Apr 7 -> Monday 2026-04-06 shift!
      durationSec: 1800,
      provenance: "shortcut",
    };
    const res = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      memberTimeZone: "America/Phoenix",
      dayResetHour: 8,
      snapshots: [],
      workouts: [preStartMon3Am, midWeekTue1Am, sunShiftPostMidnight3Am],
    });
    expect(res.dailyBreakdowns[0]?.qualifyingWorkoutCount).toBe(1); // Only Tue 1 AM, NOT Mon 3 AM preStart!
    expect(res.dailyBreakdowns[1]?.qualifyingWorkoutCount).toBe(0);
    expect(res.dailyBreakdowns[6]?.localDate).toBe("2026-04-12");
    expect(res.dailyBreakdowns[6]?.qualifyingWorkoutCount).toBe(1); // Sunday night shift!
  });
});

describe("watch provenance precedence & dual-connector rollover", () => {
  const [week1] = buildSeasonWeeks({
    seasonStartDate: "2026-04-06",
    totalWeeks: 1,
    timeZone: "UTC",
  });
  if (!week1) {
    throw new Error("Expected week1");
  }

  it("ranks oauth > watch > shortcut > manual > simulator and sets watch_synced tier for pure watch days", () => {
    const watchBeatsShortcut = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [
        makeSnapshot({
          idempotencyKey: "k-manual",
          source: "manual",
          provenance: "manual",
          steps: 15000,
          activeMinutes: 60,
          sleepMinutes: 480,
          zone2Minutes: 45,
        }),
        makeSnapshot({
          idempotencyKey: "k-shortcut",
          source: "apple_shortcut",
          provenance: "shortcut",
          steps: 7000,
          activeMinutes: 25,
          sleepMinutes: 400,
          zone2Minutes: 10,
        }),
        makeSnapshot({
          idempotencyKey: "k-watch",
          source: "apple_healthkit",
          provenance: "watch",
          steps: 11000,
          activeMinutes: 55,
          sleepMinutes: 450,
          zone2Minutes: 35,
        }),
      ],
      workouts: [
        {
          idempotencyKey: "w-watch-1",
          externalId: "w-watch-1",
          userId: "u-alice",
          source: "apple_healthkit",
          type: "run",
          startedAt: "2026-04-06T07:00:00.000Z",
          durationSec: 3300, // 55m recorded watch workout
          zone2Minutes: 35,
          provenance: "watch",
        },
      ],
    });
    expect(watchBeatsShortcut.dailyBreakdowns[0]?.steps).toBe(11000);
    expect(watchBeatsShortcut.dailyBreakdowns[0]?.activeMinutes).toBe(55);
    expect(watchBeatsShortcut.dailyBreakdowns[0]?.sleepMinutes).toBe(450);
    expect(watchBeatsShortcut.dailyBreakdowns[0]?.zone2Minutes).toBe(35);
    expect(watchBeatsShortcut.dailyBreakdowns[0]?.provenance).toBe("watch");
    expect(watchBeatsShortcut.syncTrust).toEqual({
      oauthDays: 0,
      watchDays: 1,
      manualDays: 0,
      patchedDays: 0,
      simulatorDays: 0,
      scoredDays: 1,
      tier: "watch_synced",
    });

    const oauthBeatsWatch = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [
        makeSnapshot({
          idempotencyKey: "k-watch-2",
          source: "apple_healthkit",
          provenance: "watch",
          steps: 12000,
          activeMinutes: 55,
          sleepMinutes: 460,
          zone2Minutes: 35,
        }),
        makeSnapshot({
          idempotencyKey: "k-oauth-2",
          source: "fitbit",
          provenance: "oauth",
          steps: 9000,
          activeMinutes: 45,
          sleepMinutes: 430,
          zone2Minutes: 25,
        }),
      ],
    });
    expect(oauthBeatsWatch.dailyBreakdowns[0]?.steps).toBe(9000);
    expect(oauthBeatsWatch.dailyBreakdowns[0]?.provenance).toBe("oauth");
    expect(oauthBeatsWatch.syncTrust?.tier).toBe("verified_oauth");
  });

  it("blocks manual workout override when a watch snapshot owns activeMinutes/workoutCount and marks watch+manual gap-fill as hybrid", () => {
    const res = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [
        makeSnapshot({
          idempotencyKey: "k-watch-lock",
          source: "health_connect",
          provenance: "watch",
          steps: 8000,
          activeMinutes: 30,
          workoutCount: 0,
        }),
      ],
      workouts: [
        {
          idempotencyKey: "w-manual",
          externalId: "w-manual",
          userId: "u-alice",
          source: "manual",
          type: "run",
          startedAt: "2026-04-06T12:00:00.000Z",
          durationSec: 3600,
          provenance: "manual",
        },
      ],
    });
    expect(res.dailyBreakdowns[0]?.qualifyingWorkoutCount).toBe(0);
    expect(res.syncTrust?.patchedDays).toBe(0);
    expect(res.syncTrust?.watchDays).toBe(1);

    const hybrid = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [
        makeSnapshot({
          idempotencyKey: "k-watch-day",
          source: "apple_healthkit",
          provenance: "watch",
          localDate: "2026-04-06",
          steps: 9000,
          activeMinutes: 35,
        }),
        makeSnapshot({
          idempotencyKey: "k-manual-gap",
          source: "manual",
          provenance: "manual",
          localDate: "2026-04-07",
          steps: 8000,
          activeMinutes: 25,
        }),
      ],
    });
    expect(hybrid.syncTrust?.tier).toBe("hybrid");
    expect(hybrid.syncTrust?.watchDays).toBe(1);
    expect(hybrid.syncTrust?.manualDays).toBe(1);
  });

  it("preserves higher watch activeMinutes and zone2Minutes when OAuth workouts are shorter, upgrades when OAuth is higher, and overrides manual", () => {
    const oauthShorter = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [
        makeSnapshot({
          idempotencyKey: "k-watch-dual",
          source: "apple_healthkit",
          provenance: "watch",
          steps: 10000,
          activeMinutes: 55,
          zone2Minutes: 35,
          workoutCount: 0,
        }),
      ],
      workouts: [
        {
          idempotencyKey: "w-watch-dual",
          externalId: "w-watch-dual",
          userId: "u-alice",
          source: "apple_healthkit",
          type: "run",
          startedAt: "2026-04-06T07:00:00.000Z",
          durationSec: 3300, // 55m recorded watch workout
          zone2Minutes: 35,
          provenance: "watch",
        },
        {
          idempotencyKey: "w-strava-short",
          externalId: "w-strava-short",
          userId: "u-alice",
          source: "strava",
          type: "run",
          startedAt: "2026-04-06T14:00:00.000Z",
          durationSec: 1800, // 30m < 55m
          zone2Minutes: 20, // 20m < 35m
          provenance: "oauth",
        },
      ],
    });
    expect(oauthShorter.dailyBreakdowns[0]?.activeMinutes).toBe(55);
    expect(oauthShorter.dailyBreakdowns[0]?.fieldProvenance?.activeMinutes).toBe("watch");
    expect(oauthShorter.dailyBreakdowns[0]?.zone2Minutes).toBe(35);
    expect(oauthShorter.dailyBreakdowns[0]?.fieldProvenance?.zone2Minutes).toBe("watch");

    const oauthLonger = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [
        makeSnapshot({
          idempotencyKey: "k-watch-dual-2",
          source: "apple_healthkit",
          provenance: "watch",
          steps: 10000,
          activeMinutes: 30,
          zone2Minutes: 15,
          workoutCount: 0,
        }),
      ],
      workouts: [
        {
          idempotencyKey: "w-strava-long",
          externalId: "w-strava-long",
          userId: "u-alice",
          source: "strava",
          type: "ride",
          startedAt: "2026-04-06T14:00:00.000Z",
          durationSec: 3900, // 65m > 30m
          zone2Minutes: 40, // 40m > 15m
          provenance: "oauth",
        },
      ],
    });
    expect(oauthLonger.dailyBreakdowns[0]?.activeMinutes).toBe(65);
    expect(oauthLonger.dailyBreakdowns[0]?.fieldProvenance?.activeMinutes).toBe("oauth");
    expect(oauthLonger.dailyBreakdowns[0]?.zone2Minutes).toBe(40);
    expect(oauthLonger.dailyBreakdowns[0]?.fieldProvenance?.zone2Minutes).toBe("oauth");

    const oauthOverridesManual = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: [
        makeSnapshot({
          idempotencyKey: "k-manual-cheat",
          source: "manual",
          provenance: "manual",
          steps: 5000,
          activeMinutes: 90,
          zone2Minutes: 60,
          workoutCount: 0,
        }),
      ],
      workouts: [
        {
          idempotencyKey: "w-strava-truth",
          externalId: "w-strava-truth",
          userId: "u-alice",
          source: "strava",
          type: "run",
          startedAt: "2026-04-06T14:00:00.000Z",
          durationSec: 1800,
          zone2Minutes: 20,
          provenance: "oauth",
        },
      ],
    });
    expect(oauthOverridesManual.dailyBreakdowns[0]?.activeMinutes).toBe(30);
    expect(oauthOverridesManual.dailyBreakdowns[0]?.fieldProvenance?.activeMinutes).toBe("oauth");
    expect(oauthOverridesManual.dailyBreakdowns[0]?.zone2Minutes).toBe(20);
    expect(oauthOverridesManual.dailyBreakdowns[0]?.fieldProvenance?.zone2Minutes).toBe("oauth");
  });
});
