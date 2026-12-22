import { describe, expect, it } from "vitest";
import {
  advancePlayoffRound,
  computeStandings,
  type FinalizedMatchupSummary,
  generateRegularSeasonSchedule,
  LEAGUE_MEDIAN_OPPONENT_ID,
  playoffMatchupsForWeek,
  replaceDepartedMemberInSchedule,
  resolvePlayoffMatchupOutcome,
  type StandingsEntry,
  seedPlayoffBracket,
} from "./index.js";

describe("round-robin & League Median schedule generation", () => {
  it("generates a full round-robin cycle with unique pairings for even 8-player leagues", () => {
    const members = ["u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8"];
    const schedule = generateRegularSeasonSchedule({
      memberIds: members,
      regularSeasonWeeks: 7,
      seed: 3,
    });

    expect(schedule).toHaveLength(7);
    const seenPairs = new Set<string>();
    for (const week of schedule) {
      expect(week.matchups).toHaveLength(4);
      const activePlayers = new Set<string>();
      for (const m of week.matchups) {
        expect(m.homeUserId).not.toBe(m.awayUserId);
        expect(m.homeUserId).not.toBe(LEAGUE_MEDIAN_OPPONENT_ID);
        expect(m.awayUserId).not.toBe(LEAGUE_MEDIAN_OPPONENT_ID);
        activePlayers.add(m.homeUserId);
        activePlayers.add(m.awayUserId);
        const pair = [m.homeUserId, m.awayUserId].sort().join("|");
        expect(seenPairs.has(pair)).toBe(false);
        seenPairs.add(pair);
      }
      expect(activePlayers.size).toBe(8);
    }
    expect(seenPairs.size).toBe(28);
  });

  it("inserts LEAGUE_MEDIAN for odd counts when enabled and skips bye slot when disabled", () => {
    const members = ["u1", "u2", "u3", "u4", "u5"];
    const withMedian = generateRegularSeasonSchedule({
      memberIds: members,
      regularSeasonWeeks: 10,
      useLeagueMedian: true,
    });

    const medianOpponentsSeen = new Map<string, number>();
    for (const week of withMedian) {
      expect(week.matchups).toHaveLength(3);
      const medianGames = week.matchups.filter((m) => m.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID);
      expect(medianGames).toHaveLength(1);
      const facedMedian = medianGames[0]?.homeUserId;
      if (facedMedian) {
        medianOpponentsSeen.set(facedMedian, (medianOpponentsSeen.get(facedMedian) ?? 0) + 1);
      }
    }
    for (const id of members) {
      expect(medianOpponentsSeen.get(id)).toBe(2);
    }

    const withTrueBye = generateRegularSeasonSchedule({
      memberIds: members,
      regularSeasonWeeks: 5,
      useLeagueMedian: false,
    });
    for (const week of withTrueBye) {
      expect(week.matchups).toHaveLength(2);
      expect(week.matchups.some((m) => m.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID)).toBe(false);
    }
  });

  it("rejects duplicate, empty, NaN seed, or reserved member IDs", () => {
    expect(() =>
      generateRegularSeasonSchedule({
        memberIds: ["u1", "u1", "u2"],
        regularSeasonWeeks: 3,
      }),
    ).toThrow(RangeError);

    expect(() =>
      generateRegularSeasonSchedule({
        memberIds: ["u1", LEAGUE_MEDIAN_OPPONENT_ID],
        regularSeasonWeeks: 3,
      }),
    ).toThrow(RangeError);

    expect(() =>
      generateRegularSeasonSchedule({
        memberIds: ["u1", "__BYE__", "u2"],
        regularSeasonWeeks: 3,
      }),
    ).toThrow(RangeError);

    expect(() =>
      generateRegularSeasonSchedule({
        memberIds: ["u1", "u2"],
        regularSeasonWeeks: 3,
        seed: Number.NaN,
      }),
    ).toThrow(RangeError);
  });
});

describe("standings tiebreakers & 4/6-team playoffs with multi-round Toilet Bowl", () => {
  it("breaks winPct ties via PF -> lower PA -> H2H (unmasked by lexical userId), counts ties & skips non-final", () => {
    // Winner IDs are intentionally lexicographically GREATER than loser IDs so removing PA or H2H tiebreakers fails:
    // - PA tiebreak: "p2" (1-1, PF 220, PA 185) beats "p1" (1-1, PF 220, PA 210), yet "p2" > "p1"
    // - H2H tiebreak: "h2" (1-1, PF 200, PA 200) beat "h1" (1-1, PF 200, PA 200) in Week 1, yet "h2" > "h1"
    // - Tie outcome + isFinal=false ignored: "t1" (0-0-1, PF 115, PA 115, streak "T1")
    const standings = computeStandings({
      memberIds: ["p1", "p2", "h1", "h2", "t1"],
      completedMatchups: [
        {
          weekNumber: 1,
          homeUserId: "p2",
          awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
          homePoints: 120,
          awayPoints: 80,
        },
        {
          weekNumber: 2,
          homeUserId: "p2",
          awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
          homePoints: 100,
          awayPoints: 105,
        },
        {
          weekNumber: 1,
          homeUserId: "p1",
          awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
          homePoints: 120,
          awayPoints: 90,
        },
        {
          weekNumber: 2,
          homeUserId: "p1",
          awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
          homePoints: 100,
          awayPoints: 120,
        },
        { weekNumber: 1, homeUserId: "h1", awayUserId: "h2", homePoints: 100, awayPoints: 110 },
        {
          weekNumber: 2,
          homeUserId: "h2",
          awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
          homePoints: 90,
          awayPoints: 100,
        },
        {
          weekNumber: 2,
          homeUserId: "h1",
          awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
          homePoints: 100,
          awayPoints: 90,
        },
        {
          weekNumber: 1,
          homeUserId: "t1",
          awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
          homePoints: 115,
          awayPoints: 115,
        },
        {
          weekNumber: 2,
          homeUserId: "t1",
          awayUserId: "p1",
          homePoints: 250,
          awayPoints: 50,
          isFinal: false,
        },
      ],
    });

    expect(standings.some((s) => s.userId === LEAGUE_MEDIAN_OPPONENT_ID)).toBe(false);
    expect(standings.map((s) => s.userId)).toEqual(["p2", "p1", "h2", "h1", "t1"]);
    expect(standings[4]?.ties).toBe(1);
    expect(standings[4]?.winPct).toBe(0.5);
    expect(standings[4]?.streak).toBe("T1");
    expect(standings[4]?.gamesPlayed).toBe(1);

    expect(() =>
      computeStandings({
        memberIds: ["p1", "p2"],
        completedMatchups: [
          { weekNumber: 1, homeUserId: "p1", awayUserId: "p1", homePoints: 100, awayPoints: 90 },
        ],
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeStandings({
        memberIds: ["p1", "p2"],
        completedMatchups: [
          { weekNumber: 1, homeUserId: "p1", awayUserId: "p2", homePoints: -1, awayPoints: 90 },
        ],
      }),
    ).toThrow(RangeError);
  });

  it("seeds 6-team championship & 6-team Toilet Bowl in a 12-player league without leaving any eliminated manager out", () => {
    const standings = Array.from({ length: 12 }, (_, idx) => ({
      rank: idx + 1,
      userId: `u-${idx + 1}`,
      wins: 15 - idx,
      losses: idx,
      ties: 0,
      gamesPlayed: 15,
      winPct: Math.round(((15 - idx) / 15) * 10000) / 10000,
      pointsFor: 1800 - idx * 40,
      pointsAgainst: 1300 + idx * 20,
      pointDiff: 500 - idx * 60,
      streak: "W1",
    }));

    const bracket = seedPlayoffBracket({
      standings,
      startWeek: 14,
    });

    expect(bracket.playoffTeams).toBe(6);
    expect(bracket.startWeek).toBe(14);
    expect(bracket.endWeek).toBe(16);
    expect(bracket.toiletBowlSeeds.map((s) => s.userId)).toEqual([
      "u-7",
      "u-8",
      "u-9",
      "u-10",
      "u-11",
      "u-12",
    ]);

    const toiletMatchups = bracket.matchups.filter((m) => m.bracket === "toilet_bowl");
    const scheduledToiletUsers = new Set(
      toiletMatchups.flatMap((m) => [m.homeUserId, m.awayUserId]).filter(Boolean),
    );
    expect(scheduledToiletUsers).toEqual(new Set(["u-7", "u-8", "u-9", "u-10", "u-11", "u-12"]));

    const afterRounds = advancePlayoffRound(bracket, [
      { weekNumber: 14, homeUserId: "u-4", awayUserId: "u-5", homePoints: 130, awayPoints: 130 },
      { weekNumber: 14, homeUserId: "u-3", awayUserId: "u-6", homePoints: 120, awayPoints: 145 },
      { weekNumber: 14, homeUserId: "u-10", awayUserId: "u-11", homePoints: 118, awayPoints: 102 },
      { weekNumber: 14, homeUserId: "u-9", awayUserId: "u-12", homePoints: 101, awayPoints: 122 },
      { weekNumber: 15, homeUserId: "u-1", awayUserId: "u-4", homePoints: 150, awayPoints: 138 },
      { weekNumber: 15, homeUserId: "u-2", awayUserId: "u-6", homePoints: 140, awayPoints: 155 },
      { weekNumber: 15, homeUserId: "u-7", awayUserId: "u-10", homePoints: 130, awayPoints: 115 },
      { weekNumber: 15, homeUserId: "u-8", awayUserId: "u-12", homePoints: 108, awayPoints: 125 },
    ]);

    const champ = afterRounds.matchups.find((m) => m.matchupId === "champ-w16");
    expect(champ?.homeUserId).toBe("u-1");
    expect(champ?.awayUserId).toBe("u-6");
    const toiletFinal = afterRounds.matchups.find((m) => m.matchupId === "toilet-champ-w16");
    expect(toiletFinal?.homeUserId).toBe("u-7");
    expect(toiletFinal?.awayUserId).toBe("u-12");
  });

  it("seeds 4-team playoffs across a 10-team league (pairing remaining consolation seeds), skips isFinal=false, and rejects NaN", () => {
    const standings = Array.from({ length: 10 }, (_, idx) => ({
      rank: idx + 1,
      userId: `t-${idx + 1}`,
      wins: 10 - idx,
      losses: idx,
      ties: 0,
      gamesPlayed: 10,
      winPct: (10 - idx) / 10,
      pointsFor: 1200 - idx * 30,
      pointsAgainst: 1000,
      pointDiff: 200 - idx * 30,
      streak: "W1",
    }));

    const bracket4 = seedPlayoffBracket({ standings, playoffTeams: 4, startWeek: 15 });
    expect(bracket4.playoffTeams).toBe(4);
    expect(bracket4.endWeek).toBe(16);
    const toiletUsers = new Set(
      bracket4.matchups
        .filter((m) => m.bracket === "toilet_bowl")
        .flatMap((m) => [m.homeUserId, m.awayUserId])
        .filter(Boolean),
    );
    expect(toiletUsers).toEqual(new Set(["t-5", "t-6", "t-7", "t-8", "t-9", "t-10"]));

    const advanced = advancePlayoffRound(bracket4, [
      { weekNumber: 15, homeUserId: "t-1", awayUserId: "t-4", homePoints: 144, awayPoints: 120 },
      {
        weekNumber: 15,
        homeUserId: "t-2",
        awayUserId: "t-3",
        homePoints: 110,
        awayPoints: 132,
        isFinal: false,
      },
    ]);

    const champ = advanced.matchups.find((m) => m.matchupId === "champ-w16");
    expect(champ?.homeUserId).toBe("t-1");
    expect(champ?.awayUserId).toBeNull();

    expect(() =>
      advancePlayoffRound(bracket4, [
        {
          weekNumber: 15,
          homeUserId: "t-1",
          awayUserId: "t-4",
          homePoints: Number.NaN,
          awayPoints: 120,
        },
      ]),
    ).toThrow(RangeError);
  });

  it("replaces departed members from a future week onward, keeps humans as homeUserId vs LEAGUE_MEDIAN, and drops degenerate pairs", () => {
    const schedule = [
      {
        weekNumber: 1,
        matchups: [
          { weekNumber: 1, homeUserId: "u-1", awayUserId: "u-2" },
          { weekNumber: 1, homeUserId: "u-3", awayUserId: "u-4" },
        ],
      },
      {
        weekNumber: 2,
        matchups: [
          { weekNumber: 2, homeUserId: "u-2", awayUserId: "u-1" },
          { weekNumber: 2, homeUserId: "u-4", awayUserId: "u-3" },
        ],
      },
      {
        weekNumber: 3,
        matchups: [
          { weekNumber: 3, homeUserId: "u-2", awayUserId: "u-4" },
          { weekNumber: 3, homeUserId: "u-1", awayUserId: "u-3" },
        ],
      },
    ];

    const afterU2Drops = replaceDepartedMemberInSchedule(schedule, "u-2", 2);
    // Week 1 untouched
    expect(afterU2Drops[0]?.matchups[0]).toEqual({
      weekNumber: 1,
      homeUserId: "u-1",
      awayUserId: "u-2",
    });
    // Week 2: u-2 was homeUserId -> human u-1 MUST swap to homeUserId and LEAGUE_MEDIAN to awayUserId!
    expect(afterU2Drops[1]?.matchups[0]).toEqual({
      weekNumber: 2,
      homeUserId: "u-1",
      awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
    });

    // If u-4 also drops from Week 3 onward, Week 3's u-2 vs u-4 (both LEAGUE_MEDIAN) is cleanly dropped!
    const afterU4Drops = replaceDepartedMemberInSchedule(afterU2Drops, "u-4", 3);
    expect(afterU4Drops[2]?.matchups).toEqual([
      { weekNumber: 3, homeUserId: "u-1", awayUserId: "u-3" },
    ]);

    // Human replacementUserId swaps in cleanly without disturbing Week 1 history
    const replacedWithU5 = replaceDepartedMemberInSchedule(schedule, "u-2", 2, "u-5");
    expect(replacedWithU5[0]?.matchups[0]).toEqual({
      weekNumber: 1,
      homeUserId: "u-1",
      awayUserId: "u-2",
    });
    expect(replacedWithU5[1]?.matchups[0]).toEqual({
      weekNumber: 2,
      homeUserId: "u-5",
      awayUserId: "u-1",
    });

    // Reject BYE_SENTINEL, departedUserId === replacementUserId, and double-scheduling an active player
    expect(() => replaceDepartedMemberInSchedule(schedule, "u-2", 2, "__BYE__")).toThrow(
      RangeError,
    );
    expect(() => replaceDepartedMemberInSchedule(schedule, "u-2", 2, "u-2")).toThrow(RangeError);
    expect(() => replaceDepartedMemberInSchedule(schedule, "u-2", 2, "u-3")).toThrow(RangeError);
  });
});

describe("small-league playoffs (4-team bracket)", () => {
  const standingsFor = (ids: readonly string[]): StandingsEntry[] =>
    ids.map((userId, i) => ({
      rank: i + 1,
      userId,
      wins: 10 - i,
      losses: i,
      ties: 0,
      gamesPlayed: 10,
      winPct: (10 - i) / 10,
      pointsFor: 1000 - i,
      pointsAgainst: 900,
      pointDiff: 100 - i,
      streak: "W1",
    }));
  const game = (
    weekNumber: number,
    homeUserId: string,
    awayUserId: string,
    homePoints: number,
    awayPoints: number,
  ): FinalizedMatchupSummary => ({
    weekNumber,
    homeUserId,
    awayUserId,
    homePoints,
    awayPoints,
    isFinal: true,
  });

  it("keeps every manager playing in all three playoff weeks of a 5-, 6- and 7-player league", () => {
    for (const size of [5, 6, 7]) {
      const ids = Array.from({ length: size }, (_, i) => `u${i + 1}`);
      const plan = seedPlayoffBracket({
        standings: standingsFor(ids),
        playoffTeams: 4,
        startWeek: 14,
        playoffWeeks: 3,
      });
      expect(plan.endWeek).toBe(16);
      // Fill the semifinal results so the final and third-place game are seeded.
      const semis = [game(14, "u1", "u4", 150, 120), game(14, "u2", "u3", 110, 140)];
      const advanced = advancePlayoffRound(plan, semis);
      for (let week = 14; week <= 16; week++) {
        const playing = playoffMatchupsForWeek(advanced, week).flatMap((m) => [
          m.homeUserId,
          m.awayUserId,
        ]);
        for (const id of ids) {
          expect(playing.filter((p) => p === id)).toHaveLength(1);
        }
        expect(playing.filter((p) => p === LEAGUE_MEDIAN_OPPONENT_ID)).toHaveLength(size % 2);
      }
      // Every bracket row is labelled distinctly (weekly consolation games carry their week).
      const labels = advanced.matchups.map((m) => m.label);
      expect(new Set(labels).size).toBe(labels.length);
      const final = advanced.matchups.find((m) => m.stage === "final");
      const third = advanced.matchups.find((m) => m.stage === "third_place");
      expect(final).toMatchObject({ homeUserId: "u1", awayUserId: "u3", legWeekNumbers: [15, 16] });
      expect(third).toMatchObject({ homeUserId: "u4", awayUserId: "u2", legWeekNumbers: [15, 16] });
      expect(final?.label).toBe("League Championship (Weeks 15–16, combined points)");
    }
  });

  it("decides the two-week championship on combined points, ties to the better seed", () => {
    const plan = advancePlayoffRound(
      seedPlayoffBracket({
        standings: standingsFor(["a", "b", "c", "d"]),
        playoffTeams: 4,
        startWeek: 7,
        playoffWeeks: 3,
      }),
      [game(7, "a", "d", 150, 120), game(7, "b", "c", 150, 120)],
    );
    const final = plan.matchups.find((m) => m.stage === "final");
    if (!final) throw new Error("final missing");
    // Only one leg final: undecided.
    expect(resolvePlayoffMatchupOutcome(final, [game(8, "a", "b", 100, 160)])).toBeNull();
    // b wins leg 1 by 60, a wins leg 2 by 40: b takes it 280-260 on aggregate.
    expect(
      resolvePlayoffMatchupOutcome(final, [
        game(8, "a", "b", 100, 160),
        game(9, "b", "a", 120, 160),
      ]),
    ).toMatchObject({ winnerId: "b", loserId: "a", homePoints: 260, awayPoints: 280 });
    // Level on aggregate: the 1 seed wins.
    expect(
      resolvePlayoffMatchupOutcome(final, [
        game(8, "a", "b", 100, 140),
        game(9, "a", "b", 140, 100),
      ]),
    ).toMatchObject({ winnerId: "a" });
  });

  it("keeps a single-week final and adds a third-place game in a 2-week playoff", () => {
    const plan = seedPlayoffBracket({
      standings: standingsFor(["a", "b", "c", "d", "e"]),
      playoffTeams: 4,
      startWeek: 7,
    });
    expect(plan.endWeek).toBe(8);
    const final = plan.matchups.find((m) => m.stage === "final");
    expect(final?.weekNumber).toBe(8);
    expect(final?.legWeekNumbers).toBeUndefined();
    expect(final?.label).toBe("League Championship");
    expect(plan.matchups.filter((m) => m.stage === "consolation").map((m) => m.weekNumber)).toEqual(
      [7, 8],
    );
  });
});
