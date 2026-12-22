import { describe, expect, it } from "vitest";
import {
  buildSeasonWeeks,
  computeIrPassScore,
  computeLeagueMedianScore,
  computeWinProbability,
  LEAGUE_MEDIAN_OPPONENT_ID,
  resolveAllyFlexBonus,
  scoreUserWeek,
  scoreWeeklyMatchup,
  type WeeklyUserScoreBreakdown,
} from "./index.js";

function makeWeeklyBreakdown(
  userId: string,
  categories: { steps: number; sleep: number; zone2Minutes: number; activeMinutes: number },
  bonuses = 5,
): WeeklyUserScoreBreakdown {
  const ownTotalPoints =
    categories.steps +
    categories.sleep +
    categories.zone2Minutes +
    categories.activeMinutes +
    bonuses;
  return {
    userId,
    weekNumber: 1,
    rulesetVersion: 1,
    dailyBreakdowns: [],
    categories,
    consistencyStreakDays: bonuses >= 5 ? 5 : 2,
    consistencyBonusPoints: bonuses >= 5 ? 5 : 0,
    cardioTrendPoints: bonuses >= 9 ? 4 : 0,
    ownTotalPoints,
    resolvedDayCount: 5,
  };
}

describe("Ally Flex, IR passes, League Median & Matchup evaluation", () => {
  const leagueMembers = ["u-alice", "u-bob", "u-carol", "u-dave"];
  const [week1] = buildSeasonWeeks({
    seasonStartDate: "2026-04-06",
    totalWeeks: 1,
    timeZone: "UTC",
    statCorrectionHours: 36,
  });

  it("awards 0.5x ally category points, zeroes opponent picks, and rejects mismatched pickerId", () => {
    const alice = makeWeeklyBreakdown("u-alice", {
      steps: 40,
      sleep: 20,
      zone2Minutes: 15,
      activeMinutes: 40,
    }); // own 120
    const bob = makeWeeklyBreakdown("u-bob", {
      steps: 70,
      sleep: 25,
      zone2Minutes: 27,
      activeMinutes: 50,
    }); // own 177
    const carol = makeWeeklyBreakdown("u-carol", {
      steps: 60,
      sleep: 35,
      zone2Minutes: 18,
      activeMinutes: 30,
    }); // own 148

    const breakdowns = new Map([
      ["u-alice", alice],
      ["u-bob", bob],
      ["u-carol", carol],
    ]);

    const validBonus = resolveAllyFlexBonus({
      pick: {
        pickerId: "u-alice",
        targetUserId: "u-carol",
        opponentUserId: "u-bob",
        metricCategory: "sleep",
      },
      expectedPickerId: "u-alice",
      leagueMemberIds: leagueMembers,
      opponentUserId: "u-bob",
      memberBreakdowns: breakdowns,
    });
    expect(validBonus.valid).toBe(true);
    expect(validBonus.points).toBe(17.5);

    // Tampered pick stored opponentUserId: null, but matchup passes real opponentUserId: "u-bob"
    const tamperedOpponent = resolveAllyFlexBonus({
      pick: {
        pickerId: "u-alice",
        targetUserId: "u-bob",
        opponentUserId: null,
        metricCategory: "steps",
      },
      expectedPickerId: "u-alice",
      leagueMemberIds: leagueMembers,
      opponentUserId: "u-bob",
      memberBreakdowns: breakdowns,
    });
    expect(tamperedOpponent.valid).toBe(false);
    expect(tamperedOpponent.errorCode).toBe("CANNOT_PICK_OPPONENT");
    expect(tamperedOpponent.points).toBe(0);

    // Tampered/forged pickerId ("u-carol" targeting "u-alice" evaluated on Alice's side) -> PICKER_MISMATCH
    if (!week1) throw new Error("week1 missing");
    const matchupForgery = scoreWeeklyMatchup({
      window: week1,
      nowUtcIso: "2026-04-10T12:00:00.000Z",
      homeUserId: "u-alice",
      awayUserId: "u-bob",
      leagueMemberIds: leagueMembers,
      memberBreakdowns: breakdowns,
      homeAllyPick: {
        pickerId: "u-carol",
        targetUserId: "u-alice",
        opponentUserId: "u-bob",
        metricCategory: "steps",
      },
    });
    expect(matchupForgery.home.allyFlex.valid).toBe(false);
    expect(matchupForgery.home.allyFlex.errorCode).toBe("PICKER_MISMATCH");
    expect(matchupForgery.home.allyFlex.points).toBe(0);
    expect(matchupForgery.home.totalPoints).toBe(120);
  });

  it("lets a valid Ally Flex bonus decide a 1v1 matchup inside scoreWeeklyMatchup", () => {
    if (!week1) throw new Error("week1 missing");
    // Alice own = 120, Bob own = 135; Alice banks half of Carol's steps (+20) -> 140 beats Bob 135!
    const alice = makeWeeklyBreakdown("u-alice", {
      steps: 40,
      sleep: 20,
      zone2Minutes: 15,
      activeMinutes: 40,
    });
    const bob = makeWeeklyBreakdown("u-bob", {
      steps: 45,
      sleep: 25,
      zone2Minutes: 20,
      activeMinutes: 40,
    });
    const carol = makeWeeklyBreakdown("u-carol", {
      steps: 40,
      sleep: 20,
      zone2Minutes: 10,
      activeMinutes: 20,
    });

    const res = scoreWeeklyMatchup({
      window: week1,
      nowUtcIso: "2026-04-15T00:00:00.000Z",
      homeUserId: "u-alice",
      awayUserId: "u-bob",
      leagueMemberIds: leagueMembers,
      memberBreakdowns: { "u-alice": alice, "u-bob": bob, "u-carol": carol },
      homeAllyPick: {
        pickerId: "u-alice",
        targetUserId: "u-carol",
        opponentUserId: "u-bob",
        metricCategory: "steps",
      },
    });

    expect(res.home.allyFlex.points).toBe(20);
    expect(res.home.totalPoints).toBe(140);
    expect(res.away.totalPoints).toBe(135);
    expect(res.finalWinnerId).toBe("u-alice");
  });

  it("handles IR pass liveTotal > floor (Math.max), IR pass floor < total, and exact final ties", () => {
    if (!week1) throw new Error("week1 missing");

    const alice = makeWeeklyBreakdown("u-alice", {
      steps: 50,
      sleep: 25,
      zone2Minutes: 20,
      activeMinutes: 40,
    }); // 140 live vs IR floor 98 (140 * 0.7) -> keeps 140!
    const bob = makeWeeklyBreakdown("u-bob", {
      steps: 50,
      sleep: 25,
      zone2Minutes: 20,
      activeMinutes: 40,
    }); // 140 tie!

    const tieWithIrLiveAboveFloor = scoreWeeklyMatchup({
      window: week1,
      nowUtcIso: "2026-04-15T00:00:00.000Z",
      homeUserId: "u-alice",
      awayUserId: "u-bob",
      leagueMemberIds: leagueMembers,
      memberBreakdowns: { "u-alice": alice, "u-bob": bob },
      homeIrTrailingTotals: [140, 140, 140, 140],
    });

    expect(tieWithIrLiveAboveFloor.home.irPassApplied).toBe(true);
    expect(tieWithIrLiveAboveFloor.home.irPassFloorPoints).toBe(98);
    expect(tieWithIrLiveAboveFloor.home.totalPoints).toBe(140);
    expect(tieWithIrLiveAboveFloor.isTie).toBe(true);
    expect(tieWithIrLiveAboveFloor.provisionalWinnerId).toBeNull();
    expect(tieWithIrLiveAboveFloor.finalWinnerId).toBeNull();
    expect(tieWithIrLiveAboveFloor.homeWinProbability).toBe(0.5);

    const carol = makeWeeklyBreakdown("u-carol", {
      steps: 60,
      sleep: 35,
      zone2Minutes: 20,
      activeMinutes: 40,
    });
    const week1FallbackAndRollover = scoreWeeklyMatchup({
      window: week1,
      nowUtcIso: "2026-04-15T00:00:00.000Z",
      homeUserId: "u-alice",
      awayUserId: "u-bob",
      leagueMemberIds: leagueMembers,
      memberBreakdowns: { "u-alice": alice, "u-bob": bob, "u-carol": carol },
      homeAllyPick: {
        pickerId: "u-alice",
        targetUserId: "u-carol",
        opponentUserId: "u-bob",
        metricCategory: "sleep",
      },
      homeAllyAutoRolledOver: true,
      homeIrTrailingTotals: [],
      homeIrFallbackFloorPoints: 185,
    });
    expect(week1FallbackAndRollover.home.allyFlex.isAutoRolledOver).toBe(true);
    expect(week1FallbackAndRollover.home.allyFlex.points).toBe(17.5);
    expect(week1FallbackAndRollover.home.irPassFloorPoints).toBe(185);
    expect(week1FallbackAndRollover.home.totalPoints).toBe(185);
  });

  it("computes IR trailing 70% floor, Week-1 fallback floor, and exact odd/even League Median", () => {
    expect(computeIrPassScore([100, 120, 140, 160])).toBe(91);
    expect(computeIrPassScore([50, 100, 120, 140, 160])).toBe(91);
    expect(computeIrPassScore([])).toBe(0);
    expect(computeIrPassScore([], 0.7, 94.5)).toBe(94.5);

    expect(computeLeagueMedianScore([150, 90, 120])).toBe(120);
    expect(computeLeagueMedianScore([150, 90, 110, 130])).toBe(120);
    expect(() => computeLeagueMedianScore([-10])).toThrow(RangeError);
  });

  it("flips matchup winner during 36h stat-correction window when late sync arrives and locks on final", () => {
    if (!week1) throw new Error("week1 missing");

    const aliceLow = makeWeeklyBreakdown("u-alice", {
      steps: 45,
      sleep: 20,
      zone2Minutes: 12,
      activeMinutes: 30,
    });
    const bob = makeWeeklyBreakdown("u-bob", {
      steps: 50,
      sleep: 25,
      zone2Minutes: 15,
      activeMinutes: 35,
    });

    const correctingBeforeSync = scoreWeeklyMatchup({
      window: week1,
      nowUtcIso: "2026-04-13T12:00:00.000Z",
      homeUserId: "u-alice",
      awayUserId: "u-bob",
      leagueMemberIds: leagueMembers,
      memberBreakdowns: { "u-alice": aliceLow, "u-bob": bob },
    });
    expect(correctingBeforeSync.status).toBe("correcting");
    expect(correctingBeforeSync.provisionalWinnerId).toBe("u-bob");
    expect(correctingBeforeSync.finalWinnerId).toBeNull();

    const aliceLateSync = scoreUserWeek({
      userId: "u-alice",
      window: week1,
      timeZone: "UTC",
      snapshots: week1.localDates.slice(0, 6).map((localDate, idx) => ({
        idempotencyKey: `a-${idx}`,
        userId: "u-alice",
        source: "apple_shortcut",
        localDate,
        steps: 10000,
        sleepMinutes: 450,
        zone2Minutes: 25,
        activeMinutes: 32,
        workoutCount: 1,
        provenance: "shortcut",
      })),
    });

    const finalizedAfterSync = scoreWeeklyMatchup({
      window: week1,
      nowUtcIso: "2026-04-14T12:00:00.000Z",
      homeUserId: "u-alice",
      awayUserId: "u-bob",
      leagueMemberIds: leagueMembers,
      memberBreakdowns: { "u-alice": aliceLateSync, "u-bob": bob },
    });
    expect(finalizedAfterSync.status).toBe("final");
    expect(finalizedAfterSync.home.totalPoints).toBeGreaterThan(
      finalizedAfterSync.away.totalPoints,
    );
    expect(finalizedAfterSync.finalWinnerId).toBe("u-alice");
  });

  it("evaluates League Median ghost matchups and guards invalid IDs / prototype keys / NaN points", () => {
    if (!week1) throw new Error("week1 missing");

    const alice = makeWeeklyBreakdown(
      "u-alice",
      { steps: 10, sleep: 5, zone2Minutes: 0, activeMinutes: 5 },
      0,
    );
    const carol = makeWeeklyBreakdown("u-carol", {
      steps: 40,
      sleep: 20,
      zone2Minutes: 10,
      activeMinutes: 20,
    });
    const dave = makeWeeklyBreakdown("u-dave", {
      steps: 60,
      sleep: 30,
      zone2Minutes: 20,
      activeMinutes: 40,
    });

    const medianMatchup = scoreWeeklyMatchup({
      window: week1,
      nowUtcIso: "2026-04-15T00:00:00.000Z",
      homeUserId: "u-alice",
      awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
      leagueMemberIds: ["u-alice", "u-carol", "u-dave"],
      memberBreakdowns: { "u-alice": alice, "u-carol": carol, "u-dave": dave },
      homeAllyPick: {
        pickerId: "u-alice",
        targetUserId: "u-dave",
        opponentUserId: null,
        metricCategory: "steps",
      },
      homeIrTrailingTotals: [140, 140, 140, 140],
    });

    expect(medianMatchup.away.isLeagueMedian).toBe(true);
    expect(medianMatchup.away.totalPoints).toBe(95);
    expect(medianMatchup.home.irPassApplied).toBe(true);
    expect(medianMatchup.home.totalPoints).toBe(98);
    expect(medianMatchup.finalWinnerId).toBe("u-alice");

    // Prototype key safety + self matchup rejection + negative/NaN rejection
    expect(() =>
      scoreWeeklyMatchup({
        window: week1,
        nowUtcIso: "2026-04-15T00:00:00.000Z",
        homeUserId: "u-alice",
        awayUserId: "u-alice",
        leagueMemberIds: leagueMembers,
        memberBreakdowns: {},
      }),
    ).toThrow(RangeError);

    expect(() =>
      scoreWeeklyMatchup({
        window: week1,
        nowUtcIso: "2026-04-15T00:00:00.000Z",
        homeUserId: "constructor",
        awayUserId: "toString",
        leagueMemberIds: ["constructor", "toString"],
        memberBreakdowns: {},
      }),
    ).not.toThrow();

    expect(() =>
      scoreWeeklyMatchup({
        window: week1,
        nowUtcIso: "2026-04-15T00:00:00.000Z",
        homeUserId: "u-alice",
        awayUserId: "u-bob",
        leagueMemberIds: leagueMembers,
        memberBreakdowns: {
          "u-alice": { ...alice, ownTotalPoints: -5 },
        },
      }),
    ).toThrow(RangeError);
  });

  it("bounds mid-week win probabilities to [0.01, 0.99] and resolves exact final outcomes", () => {
    const mid = computeWinProbability(500, 0, 0.5);
    expect(mid.homeWinProbability).toBe(0.99);
    expect(mid.awayWinProbability).toBe(0.01);

    expect(computeWinProbability(120, 115, 1)).toEqual({
      homeWinProbability: 1,
      awayWinProbability: 0,
    });
    expect(computeWinProbability(115, 115, 1)).toEqual({
      homeWinProbability: 0.5,
      awayWinProbability: 0.5,
    });
  });
});
