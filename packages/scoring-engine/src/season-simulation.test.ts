/**
 * Deterministic full-season simulation of Fantasy Fitness across watch brands.
 *
 * Each simulated person has one underlying "true" week (steps walked, sleep, workouts done, resting
 * HR). A watch lens then turns that truth into what the watch actually delivers through Apple Health
 * or Health Connect, and the season is played only through the package's exported functions.
 *
 * Run `SIM_REPORT=1 npx vitest run packages/scoring-engine/src/season-simulation.test.ts` to print
 * the balance tables used in docs/BALANCE_SIM.md.
 */
import { describe, expect, it } from "vitest";
import {
  advancePlayoffRound,
  buildSeasonWeeks,
  type CardioBaseline,
  computeStandings,
  computeTrailingCardioBaseline,
  type DailyMetricSnapshot,
  DEFAULT_SCORING_RULESET,
  type FinalizedMatchupSummary,
  generateRegularSeasonSchedule,
  LEAGUE_MEDIAN_OPPONENT_ID,
  localDateTimeToUtcIso,
  METRIC_CATEGORIES,
  type MetricCategory,
  type PlayoffBracketPlan,
  type PriorAllyFlexCategoryRecord,
  playoffMatchupsForWeek,
  resolvePlayoffMatchupOutcome,
  resolveWeeklyAllyPick,
  type ScheduledMatchup,
  type StandingsEntry,
  scoreUserWeek,
  scoreWeeklyMatchup,
  seedPlayoffBracket,
  type WeeklyMatchupResult,
  type WeeklyUserScoreBreakdown,
  type WeekWindow,
  type WorkoutEvent,
} from "./index.js";
import {
  type ActivityLevel,
  type DeliveredData,
  deliver,
  hashString,
  LEVELS,
  mulberry32,
  pick,
  type Rng,
  SIM_SEASON_START,
  SIM_TIME_ZONE,
  SIM_TOTAL_WEEKS,
  simulateTruth,
  WATCHES,
  type WatchId,
  type WatchLens,
} from "./testing/season-sim-data.js";

const TIME_ZONE = SIM_TIME_ZONE;
const SEASON_START = SIM_SEASON_START;
const TOTAL_WEEKS = SIM_TOTAL_WEEKS;
const REGULAR_SEASON_WEEKS = 13;
const PLAYOFF_START_WEEK = REGULAR_SEASON_WEEKS + 1;
// PRD section 4 table, without Ally Flex: steps 91, Zone 2 35, sleep 27, Active 7 x 14.25 (45 min
// cap + 3 bonus), Recovery 5, Cardio Trend 4.
const THEORETICAL_WEEKLY_MAX = 91 + 35 + 27 + 7 * 14.25 + 5 + 4;

const SHOULD_REPORT =
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env
    .SIM_REPORT === "1";

// ---------------------------------------------------------------------------------------------
// Scoring helpers
// ---------------------------------------------------------------------------------------------

const WINDOWS: readonly WeekWindow[] = buildSeasonWeeks({
  seasonStartDate: SEASON_START,
  totalWeeks: TOTAL_WEEKS,
  timeZone: TIME_ZONE,
});

function windowFor(weekNumber: number): WeekWindow {
  const window = WINDOWS[weekNumber - 1];
  if (!window) throw new Error(`No window for week ${weekNumber}`);
  return window;
}

function scoreWeek(
  userId: string,
  window: WeekWindow,
  snapshots: readonly DailyMetricSnapshot[],
  workouts: readonly WorkoutEvent[],
): WeeklyUserScoreBreakdown {
  const baseline: CardioBaseline | undefined = computeTrailingCardioBaseline({
    userId,
    currentWeekStartLocalDate: window.startLocalDate,
    snapshots,
    lookbackDays: 28,
  });
  return scoreUserWeek({ userId, window, timeZone: TIME_ZONE, snapshots, workouts, baseline });
}

function plusMinutes(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString();
}

// ---------------------------------------------------------------------------------------------
// Full season driver
// ---------------------------------------------------------------------------------------------

interface SimPlayer {
  id: string;
  watch: WatchId;
  level: ActivityLevel;
  sickWeek?: number | undefined;
  irPassWeeks?: readonly number[] | undefined;
}

interface AllyAudit {
  weekNumber: number;
  pickerId: string;
  opponentUserId: string | null;
  targetUserId: string | null;
  valid: boolean;
  autoRolledOver: boolean;
  errorCode: string | undefined;
  points: number;
}

interface WeekLog {
  weekNumber: number;
  pairings: ScheduledMatchup[];
  correctingResults: WeeklyMatchupResult[];
  finalResults: WeeklyMatchupResult[];
  breakdowns: Map<string, WeeklyUserScoreBreakdown>;
  correctionFlippedWinner: number;
}

interface SeasonResult {
  weeks: WeekLog[];
  standings: StandingsEntry[];
  bracket: PlayoffBracketPlan;
  championId: string;
  allyAudits: AllyAudit[];
  /** Every ally the league drew for each manager, in week order. */
  drawnAllies: Map<string, string[]>;
  irApplications: {
    userId: string;
    weekNumber: number;
    floor: number;
    own: number;
    ally: number;
    total: number;
  }[];
  delivered: Map<string, DeliveredData>;
  ownTotalsByUser: Map<string, number[]>;
}

/** The drawn ally's best category last week (a greedy manager's choice), else a random one. */
function bestAllyCategory(
  allyUserId: string | null,
  lastWeek: Map<string, WeeklyUserScoreBreakdown> | undefined,
  rng: Rng,
): MetricCategory {
  const breakdown = allyUserId ? lastWeek?.get(allyUserId) : undefined;
  if (!breakdown) return pick(rng, METRIC_CATEGORIES);
  let best: MetricCategory = "steps";
  for (const category of METRIC_CATEGORIES) {
    if (breakdown.categories[category] > breakdown.categories[best]) best = category;
  }
  return best;
}

function playoffPairingsForWeek(
  bracket: PlayoffBracketPlan,
  weekNumber: number,
): ScheduledMatchup[] {
  return playoffMatchupsForWeek(bracket, weekNumber)
    .filter((m) => m.homeUserId && m.awayUserId)
    .map((m) => ({
      weekNumber,
      homeUserId: m.homeUserId as string,
      awayUserId: m.awayUserId as string,
    }));
}

function runSeason(players: readonly SimPlayer[], leagueSeed: number): SeasonResult {
  const memberIds = players.map((p) => p.id);
  const rng = mulberry32(leagueSeed);

  const delivered = new Map<string, DeliveredData>();
  for (const p of players) {
    const truth = simulateTruth({
      seed: hashString(`${leagueSeed}:${p.id}:truth`),
      level: p.level,
      sickWeek: p.sickWeek,
    });
    delivered.set(p.id, deliver(p.id, p.watch, truth, hashString(`${leagueSeed}:${p.id}:lens`)));
  }
  const allSnapshots = [...delivered.values()].flatMap((d) => d.snapshots);
  const allWorkouts = [...delivered.values()].flatMap((d) => d.workouts);

  const schedule = generateRegularSeasonSchedule({
    memberIds,
    regularSeasonWeeks: REGULAR_SEASON_WEEKS,
    useLeagueMedian: true,
    seed: leagueSeed,
  });

  const weeks: WeekLog[] = [];
  const regularSummaries: FinalizedMatchupSummary[] = [];
  const playoffSummaries: FinalizedMatchupSummary[] = [];
  const explicitPicks: (PriorAllyFlexCategoryRecord & { pickerId: string })[] = [];
  const allyAudits: AllyAudit[] = [];
  const irApplications: SeasonResult["irApplications"] = [];
  const trailingByUser = new Map<string, number[]>(memberIds.map((id) => [id, []]));
  const ownTotalsByUser = new Map<string, number[]>(memberIds.map((id) => [id, []]));
  let standings: StandingsEntry[] = [];
  let bracket: PlayoffBracketPlan | null = null;
  const drawnAllies = new Map<string, string[]>(memberIds.map((id) => [id, []]));

  for (let weekNumber = 1; weekNumber <= TOTAL_WEEKS; weekNumber++) {
    const window = windowFor(weekNumber);

    if (weekNumber === PLAYOFF_START_WEEK) {
      standings = computeStandings({ memberIds, completedMatchups: regularSummaries });
      bracket = seedPlayoffBracket({
        standings,
        playoffTeams: 4,
        startWeek: PLAYOFF_START_WEEK,
        playoffWeeks: TOTAL_WEEKS - REGULAR_SEASON_WEEKS,
      });
    }
    const pairings: ScheduledMatchup[] =
      weekNumber <= REGULAR_SEASON_WEEKS
        ? (schedule[weekNumber - 1]?.matchups ?? [])
        : playoffPairingsForWeek(bracket as PlayoffBracketPlan, weekNumber);

    // Stat correction: one player's Sunday (snapshot and workouts) syncs only after the week ends.
    const latePlayer = memberIds[(weekNumber - 1) % memberIds.length] as string;
    const lateDate = window.endLocalDate;
    const isLate = (item: { userId: string; localDate?: string; startedAt?: string }) =>
      item.userId === latePlayer &&
      (item.localDate === lateDate ||
        (item.startedAt !== undefined &&
          Date.parse(item.startedAt) >=
            Date.parse(localDateTimeToUtcIso(lateDate, 0, 0, 0, TIME_ZONE)) &&
          Date.parse(item.startedAt) < Date.parse(window.windowEndUtc)));
    const earlySnapshots = allSnapshots.filter((s) => !isLate(s));
    const earlyWorkouts = allWorkouts.filter((w) => !isLate(w));

    const scoreAll = (snaps: readonly DailyMetricSnapshot[], wos: readonly WorkoutEvent[]) =>
      new Map(memberIds.map((id) => [id, scoreWeek(id, window, snaps, wos)]));
    const correctingBreakdowns = scoreAll(earlySnapshots, earlyWorkouts);
    const finalBreakdowns = scoreAll(allSnapshots, allWorkouts);
    const lastWeekBreakdowns = weeks[weeks.length - 1]?.breakdowns;

    // Ally Flex: the league draws each manager's ally; managers choose a category on odd weeks
    // (the drawn ally's best category last week) and let last week's category carry over on even
    // weeks.
    const effectivePick = new Map<string, ReturnType<typeof resolveWeeklyAllyPick>>();
    for (const m of pairings) {
      const sides: [string, string | null][] = [
        [m.homeUserId, m.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID ? null : m.awayUserId],
      ];
      if (m.awayUserId !== LEAGUE_MEDIAN_OPPONENT_ID) sides.push([m.awayUserId, m.homeUserId]);
      for (const [pickerId, opponentUserId] of sides) {
        const drawInput = {
          pickerId,
          weekNumber,
          opponentUserId,
          leagueMemberIds: memberIds,
          seed: leagueSeed,
        };
        let explicitCategory: MetricCategory | null = null;
        if (weekNumber % 2 === 1) {
          const drawn = resolveWeeklyAllyPick({
            ...drawInput,
            explicitCategory: "steps",
            priorPicks: [],
          });
          explicitCategory = bestAllyCategory(
            drawn.pick?.targetUserId ?? null,
            lastWeekBreakdowns,
            rng,
          );
          explicitPicks.push({ pickerId, weekNumber, metricCategory: explicitCategory });
        }
        const priorPicks = explicitPicks.filter(
          (p) => p.pickerId === pickerId && p.weekNumber < weekNumber,
        );
        const outcome = resolveWeeklyAllyPick({ ...drawInput, explicitCategory, priorPicks });
        if (outcome.pick) drawnAllies.get(pickerId)?.push(outcome.pick.targetUserId);
        effectivePick.set(pickerId, outcome);
      }
    }
    // A stale/tampered pick naming the current opponent (e.g. saved before a schedule change).
    const tamperMatch = pairings.find((m) => m.awayUserId !== LEAGUE_MEDIAN_OPPONENT_ID);
    if (weekNumber === 5 && tamperMatch) {
      effectivePick.set(tamperMatch.homeUserId, {
        pick: {
          pickerId: tamperMatch.homeUserId,
          targetUserId: tamperMatch.awayUserId,
          opponentUserId: null,
          metricCategory: "steps",
        },
        isAutoRolledOver: false,
      });
    }

    const scorePairings = (
      breakdowns: Map<string, WeeklyUserScoreBreakdown>,
      nowUtcIso: string,
      audit: boolean,
    ): WeeklyMatchupResult[] =>
      pairings.map((m) => {
        const isMedian = m.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID;
        const irFor = (uid: string) => {
          const player = players.find((p) => p.id === uid);
          return player?.irPassWeeks?.includes(weekNumber) ? (trailingByUser.get(uid) ?? []) : null;
        };
        const homePick = effectivePick.get(m.homeUserId);
        const awayPick = isMedian ? undefined : effectivePick.get(m.awayUserId);
        const result = scoreWeeklyMatchup({
          window,
          nowUtcIso,
          homeUserId: m.homeUserId,
          awayUserId: m.awayUserId,
          leagueMemberIds: memberIds,
          memberBreakdowns: breakdowns,
          homeAllyPick: homePick?.pick,
          homeAllyAutoRolledOver: homePick?.isAutoRolledOver,
          awayAllyPick: awayPick?.pick,
          awayAllyAutoRolledOver: awayPick?.isAutoRolledOver,
          homeIrTrailingTotals: irFor(m.homeUserId),
          awayIrTrailingTotals: isMedian ? null : irFor(m.awayUserId),
        });
        if (audit) {
          for (const [side, opp] of [
            [result.home, isMedian ? null : m.awayUserId],
            [result.away, m.homeUserId],
          ] as const) {
            if (side.isLeagueMedian) continue;
            allyAudits.push({
              weekNumber,
              pickerId: side.userId,
              opponentUserId: opp,
              targetUserId: side.allyFlex.targetUserId,
              valid: side.allyFlex.valid,
              autoRolledOver: side.allyFlex.isAutoRolledOver === true,
              errorCode: side.allyFlex.errorCode,
              points: side.allyFlex.points,
            });
            if (side.irPassApplied) {
              irApplications.push({
                userId: side.userId,
                weekNumber,
                floor: side.irPassFloorPoints,
                own: side.ownBreakdown?.ownTotalPoints ?? 0,
                ally: side.allyFlex.points,
                total: side.totalPoints,
              });
            }
          }
        }
        return result;
      });

    const correctingResults = scorePairings(
      correctingBreakdowns,
      plusMinutes(window.windowEndUtc, 60),
      false,
    );
    const finalResults = scorePairings(
      finalBreakdowns,
      plusMinutes(window.statCorrectionEndsAtUtc, 1),
      true,
    );

    let correctionFlippedWinner = 0;
    finalResults.forEach((r, idx) => {
      if (correctingResults[idx]?.provisionalWinnerId !== r.finalWinnerId)
        correctionFlippedWinner += 1;
      const summary: FinalizedMatchupSummary = {
        weekNumber,
        homeUserId: r.home.userId,
        awayUserId: r.away.userId,
        homePoints: r.home.totalPoints,
        awayPoints: r.away.totalPoints,
        isFinal: r.status === "final",
      };
      (weekNumber <= REGULAR_SEASON_WEEKS ? regularSummaries : playoffSummaries).push(summary);
      for (const side of [r.home, r.away]) {
        if (side.isLeagueMedian || side.irPassApplied) continue;
        trailingByUser.get(side.userId)?.push(side.ownBreakdown?.ownTotalPoints ?? 0);
      }
    });
    for (const id of memberIds) {
      ownTotalsByUser.get(id)?.push(finalBreakdowns.get(id)?.ownTotalPoints ?? 0);
    }

    if (bracket && weekNumber >= PLAYOFF_START_WEEK) {
      bracket = advancePlayoffRound(bracket, playoffSummaries);
    }

    weeks.push({
      weekNumber,
      pairings,
      correctingResults,
      finalResults,
      breakdowns: finalBreakdowns,
      correctionFlippedWinner,
    });
  }

  const finalBracket = bracket as PlayoffBracketPlan;
  const championship = finalBracket.matchups.find((m) => m.stage === "final");
  if (!championship?.homeUserId || !championship.awayUserId) {
    throw new Error("Championship matchup was never filled.");
  }
  const finalOutcome = resolvePlayoffMatchupOutcome(championship, playoffSummaries);
  if (!finalOutcome) throw new Error("Championship was never played.");
  const championId = finalOutcome.winnerId;

  return {
    weeks,
    standings,
    bracket: finalBracket,
    championId,
    allyAudits,
    drawnAllies,
    irApplications,
    delivered,
    ownTotalsByUser,
  };
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

// ---------------------------------------------------------------------------------------------
// Leagues under test
// ---------------------------------------------------------------------------------------------

const FIVE_PLAYER_LEAGUE: readonly SimPlayer[] = [
  { id: "ava-apple", watch: "apple", level: "typical" },
  { id: "gus-garmin", watch: "garmin", level: "high" },
  { id: "wes-whoop", watch: "whoop", level: "typical", sickWeek: 7, irPassWeeks: [7] },
  { id: "pia-pixel", watch: "pixel", level: "low" },
  { id: "gia-garmin", watch: "garmin", level: "typical" },
];

const SIX_PLAYER_LEAGUE: readonly SimPlayer[] = [
  { id: "amy-apple", watch: "apple", level: "high" },
  { id: "abe-apple", watch: "apple", level: "low" },
  { id: "gil-garmin", watch: "garmin", level: "typical", sickWeek: 10, irPassWeeks: [10] },
  { id: "wyn-whoop", watch: "whoop", level: "high" },
  { id: "pat-pixel", watch: "pixel", level: "typical" },
  { id: "pam-pixel", watch: "pixel", level: "low" },
];

const LEAGUES = [
  { name: "5-player league (League Median ghost)", players: FIVE_PLAYER_LEAGUE, seed: 5150 },
  { name: "6-player league", players: SIX_PLAYER_LEAGUE, seed: 6262 },
] as const;

for (const league of LEAGUES) {
  describe(`season simulation: ${league.name}`, () => {
    const season = runSeason(league.players, league.seed);
    const memberIds = league.players.map((p) => p.id);

    it("is deterministic", () => {
      const again = runSeason(league.players, league.seed);
      const digest = (s: SeasonResult) =>
        JSON.stringify({
          totals: s.weeks.map((w) =>
            w.finalResults.map((r) => [r.home.totalPoints, r.away.totalPoints]),
          ),
          champion: s.championId,
        });
      expect(digest(again)).toBe(digest(season));
    });

    it("finalizes every week after the stat-correction window, and not before", () => {
      expect(season.weeks).toHaveLength(TOTAL_WEEKS);
      for (const week of season.weeks) {
        for (const r of week.correctingResults) {
          expect(r.status).toBe("correcting");
          expect(r.finalWinnerId).toBeNull();
        }
        for (const r of week.finalResults) {
          expect(r.status).toBe("final");
          expect(r.isTie || r.finalWinnerId !== null).toBe(true);
        }
      }
    });

    it("applies late (stat-correction) data to the final score", () => {
      for (const week of season.weeks) {
        const latePlayer = memberIds[(week.weekNumber - 1) % memberIds.length] as string;
        const finalSide = week.finalResults
          .flatMap((r) => [r.home, r.away])
          .find((s) => s.userId === latePlayer);
        const correctingSide = week.correctingResults
          .flatMap((r) => [r.home, r.away])
          .find((s) => s.userId === latePlayer);
        if (!finalSide || !correctingSide) continue; // idle in this playoff week
        expect(finalSide.ownBreakdown?.ownTotalPoints ?? 0).toBeGreaterThan(
          correctingSide.ownBreakdown?.ownTotalPoints ?? 0,
        );
        expect(finalSide.ownBreakdown?.resolvedDayCount).toBe(7);
      }
    });

    it("never matches a player with themselves and schedules everyone once per regular week", () => {
      for (const week of season.weeks) {
        const seen = new Set<string>();
        for (const m of week.pairings) {
          expect(m.homeUserId).not.toBe(m.awayUserId);
          for (const uid of [m.homeUserId, m.awayUserId]) {
            if (uid === LEAGUE_MEDIAN_OPPONENT_ID) continue;
            expect(seen.has(uid)).toBe(false);
            seen.add(uid);
          }
        }
        if (week.weekNumber <= REGULAR_SEASON_WEEKS) {
          expect([...seen].sort()).toEqual([...memberIds].sort());
          const medianGames = week.pairings.filter(
            (m) => m.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID,
          );
          expect(medianGames).toHaveLength(memberIds.length % 2);
        }
      }
    });

    it("counts every workout once, ignoring Garmin rewrites, all-day Zone 2 and the Exercise ring", () => {
      for (const player of league.players) {
        const data = season.delivered.get(player.id) as DeliveredData;
        for (const week of season.weeks) {
          const breakdown = week.breakdowns.get(player.id) as WeeklyUserScoreBreakdown;
          let weekZone2 = 0;
          for (const day of breakdown.dailyBreakdowns) {
            expect(day.activeMinutes).toBe(data.expectedActiveByDate.get(day.localDate));
            weekZone2 += data.expectedZone2ByDate.get(day.localDate) ?? 0;
          }
          expect(breakdown.categories.zone2Minutes).toBe(
            roundTo2(Math.min(weekZone2, DEFAULT_SCORING_RULESET.zone2WeeklyCapMinutes) * 0.15),
          );
        }
        if (player.watch === "garmin") {
          expect(data.rewriteCount).toBeGreaterThan(0);
          const withoutRewrites = data.workouts.filter((w) => !w.externalId.endsWith("-rewrite"));
          for (const week of season.weeks) {
            const window = windowFor(week.weekNumber);
            const clean = scoreWeek(player.id, window, data.snapshots, withoutRewrites);
            expect(week.breakdowns.get(player.id)?.ownTotalPoints).toBe(clean.ownTotalPoints);
          }
        }
      }
    });

    it("keeps every weekly score within the rulebook maximum", () => {
      for (const week of season.weeks) {
        for (const b of week.breakdowns.values()) {
          expect(b.ownTotalPoints).toBeGreaterThanOrEqual(0);
          expect(b.ownTotalPoints).toBeLessThanOrEqual(THEORETICAL_WEEKLY_MAX);
        }
      }
    });

    it("adds up standings records: W+L+T equals regular-season weeks for every player", () => {
      expect(season.standings).toHaveLength(memberIds.length);
      for (const row of season.standings) {
        expect(row.wins + row.losses + row.ties).toBe(REGULAR_SEASON_WEEKS);
        expect(row.gamesPlayed).toBe(REGULAR_SEASON_WEEKS);
      }
      const realGames = season.weeks
        .slice(0, REGULAR_SEASON_WEEKS)
        .flatMap((w) => w.finalResults)
        .filter((r) => !r.away.isLeagueMedian);
      const totalWins = season.standings.reduce((s, r) => s + r.wins, 0);
      const totalLosses = season.standings.reduce((s, r) => s + r.losses, 0);
      const medianGames = REGULAR_SEASON_WEEKS * (memberIds.length % 2);
      // Head-to-head games create one W and one L; League Median games create only one side.
      expect(totalWins + totalLosses + season.standings.reduce((s, r) => s + r.ties, 0)).toBe(
        realGames.length * 2 + medianGames,
      );
      expect(season.standings.map((r) => r.rank)).toEqual(memberIds.map((_, i) => i + 1));
    });

    it("resolves the bracket to exactly one champion from the top four seeds", () => {
      const championship = season.bracket.matchups.filter((m) => m.stage === "final");
      expect(championship).toHaveLength(1);
      expect(championship[0]?.homeUserId).toBeTruthy();
      expect(championship[0]?.awayUserId).toBeTruthy();
      const topFour = season.standings.slice(0, 4).map((r) => r.userId);
      expect(topFour).toContain(season.championId);
      expect(memberIds).toContain(season.championId);
      for (const m of season.bracket.matchups.filter((x) => x.bracket === "championship")) {
        expect(m.homeUserId).not.toBe(m.awayUserId);
      }
    });

    it("never lets Ally Flex score yourself or your current opponent", () => {
      expect(season.allyAudits.length).toBeGreaterThan(0);
      for (const a of season.allyAudits) {
        if (a.valid) {
          expect(a.targetUserId).not.toBe(a.pickerId);
          expect(a.targetUserId).not.toBe(a.opponentUserId);
        } else {
          expect(a.points).toBe(0);
        }
      }
      const tampered = season.allyAudits.filter((a) => a.errorCode === "CANNOT_PICK_OPPONENT");
      expect(tampered).toHaveLength(1);
      expect(season.allyAudits.some((a) => a.autoRolledOver)).toBe(true);
    });

    it("rotates the drawn ally so no one keeps the same teammate for long", () => {
      for (const [pickerId, allies] of season.drawnAllies) {
        // Everyone plays every week, playoffs included, so everyone gets an ally every week.
        expect(allies, pickerId).toHaveLength(TOTAL_WEEKS);
        const counts = new Map<string, number>();
        for (const id of allies) counts.set(id, (counts.get(id) ?? 0) + 1);
        // Random weekly draws (3 to 5 eligible teammates): nobody holds one ally for most of the season.
        expect(Math.max(...counts.values())).toBeLessThanOrEqual(TOTAL_WEEKS / 2);
        expect(counts.size).toBeGreaterThanOrEqual(3);
      }
    });

    it("keeps every manager playing in all three playoff weeks", () => {
      for (const week of season.weeks.slice(REGULAR_SEASON_WEEKS)) {
        const playing = new Set(week.pairings.flatMap((m) => [m.homeUserId, m.awayUserId]));
        for (const id of memberIds)
          expect(playing.has(id), `${id} week ${week.weekNumber}`).toBe(true);
      }
    });

    it("protects a sick player with the IR pass floor", () => {
      expect(season.irApplications).toHaveLength(1);
      const ir = season.irApplications[0] as SeasonResult["irApplications"][number];
      // The sick week's own points fall below the floor; Ally Flex still adds on top of own points.
      expect(ir.floor).toBeGreaterThan(ir.own);
      expect(ir.total).toBe(Math.max(ir.floor, roundTo2(ir.own + ir.ally)));
      const trailing = (season.ownTotalsByUser.get(ir.userId) ?? []).slice(
        ir.weekNumber - 5,
        ir.weekNumber - 1,
      );
      expect(ir.floor).toBe(
        roundTo2((trailing.reduce((s, v) => s + v, 0) / trailing.length) * 0.7),
      );
    });

    it("reports the season", () => {
      if (!SHOULD_REPORT) return;
      const lines = [
        `\n### ${league.name}`,
        "",
        "| Player | Watch | Level | W-L-T | PF | Avg own pts/wk |",
        "| --- | --- | --- | --- | --- | --- |",
      ];
      for (const row of season.standings) {
        const p = league.players.find((x) => x.id === row.userId) as SimPlayer;
        const own = season.ownTotalsByUser.get(row.userId)?.slice(0, REGULAR_SEASON_WEEKS) ?? [];
        const avg = own.reduce((s, v) => s + v, 0) / own.length;
        lines.push(
          `| ${row.rank}. ${row.userId} | ${p.watch} | ${p.level} | ${row.wins}-${row.losses}-${row.ties} | ${row.pointsFor.toFixed(1)} | ${avg.toFixed(1)} |`,
        );
      }
      const playoffWeeks = season.weeks
        .slice(REGULAR_SEASON_WEEKS)
        .map(
          (w) =>
            `week ${w.weekNumber}: ${w.pairings.map((m) => `${m.homeUserId} v ${m.awayUserId}`).join(", ") || "no games"}`,
        );
      const flips = season.weeks.reduce((s, w) => s + w.correctionFlippedWinner, 0);
      const validAlly = season.allyAudits.filter((a) => a.valid);
      const allyAvg = validAlly.reduce((s, a) => s + a.points, 0) / validAlly.length;
      const regularMargins = season.weeks
        .slice(0, REGULAR_SEASON_WEEKS)
        .flatMap((w) => w.finalResults)
        .map((r) => Math.abs(r.home.totalPoints - r.away.totalPoints));
      lines.push(
        "",
        `Ally Flex: ${validAlly.length} valid picks, mean ${allyAvg.toFixed(1)} pts. Median regular-season margin ${percentile(regularMargins, 0.5).toFixed(1)} pts.`,
      );
      lines.push(
        "",
        `Champion: ${season.championId}. Playoffs: ${playoffWeeks.join("; ")}.`,
        `Stat corrections flipped ${flips} result(s). IR: ${JSON.stringify(season.irApplications)}.`,
      );
      console.log(lines.join("\n"));
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Balance study: the same person through each watch
// ---------------------------------------------------------------------------------------------

interface BalanceCell {
  weekly: number[];
  categories: Record<MetricCategory | "consistency" | "cardio", number>;
}

const PERSON_SEEDS = [101, 202, 303, 404, 505, 606];

function runBalance(lensOverride: Partial<WatchLens> = {}): Map<string, BalanceCell> {
  const cells = new Map<string, BalanceCell>();
  for (const level of LEVELS) {
    for (const watch of WATCHES) {
      const cell: BalanceCell = {
        weekly: [],
        categories: {
          steps: 0,
          sleep: 0,
          zone2Minutes: 0,
          activeMinutes: 0,
          consistency: 0,
          cardio: 0,
        },
      };
      for (const seed of PERSON_SEEDS) {
        const truth = simulateTruth({ seed: seed * 7 + LEVELS.indexOf(level), level });
        // The lens seed is shared across watches so walk capture draws line up between brands.
        const data = deliver("u", watch, truth, seed * 13, lensOverride);
        for (let weekNumber = 1; weekNumber <= REGULAR_SEASON_WEEKS; weekNumber++) {
          const b = scoreWeek("u", windowFor(weekNumber), data.snapshots, data.workouts);
          cell.weekly.push(b.ownTotalPoints);
          for (const c of METRIC_CATEGORIES) cell.categories[c] += b.categories[c];
          cell.categories.consistency += b.consistencyBonusPoints;
          cell.categories.cardio += b.cardioTrendPoints;
        }
      }
      const n = cell.weekly.length;
      for (const key of Object.keys(cell.categories) as (keyof BalanceCell["categories"])[]) {
        cell.categories[key] = roundTo2(cell.categories[key] / n);
      }
      cells.set(`${level}:${watch}`, cell);
    }
  }
  return cells;
}

function mean(values: readonly number[]): number {
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] as number;
}

function balanceTable(title: string, cells: Map<string, BalanceCell>): string {
  const lines = [
    `\n### ${title}`,
    "",
    "| Level | Watch | Mean | P10 | P90 | In 110–155 | Steps | Sleep | Zone 2 | Active+Workout | Consistency | Cardio |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const level of LEVELS) {
    for (const watch of WATCHES) {
      const c = cells.get(`${level}:${watch}`) as BalanceCell;
      const inRange = c.weekly.filter((v) => v >= 110 && v <= 155).length / c.weekly.length;
      lines.push(
        `| ${level} | ${watch} | ${mean(c.weekly).toFixed(1)} | ${percentile(c.weekly, 0.1).toFixed(1)} | ${percentile(c.weekly, 0.9).toFixed(1)} | ${(inRange * 100).toFixed(0)}% | ${c.categories.steps.toFixed(1)} | ${c.categories.sleep.toFixed(1)} | ${c.categories.zone2Minutes.toFixed(1)} | ${c.categories.activeMinutes.toFixed(1)} | ${c.categories.consistency.toFixed(1)} | ${c.categories.cardio.toFixed(1)} |`,
      );
    }
  }
  return lines.join("\n");
}

describe("balance study: one person, four watches", () => {
  const cells = runBalance();

  it("scores identical steps, sleep and workouts identically on every watch", () => {
    // Remove the two real delivery differences (WHOOP phone-only steps, walk auto-detection).
    const parity = runBalance({ stepsFactor: 1, walkCaptureProb: 0 });
    for (const level of LEVELS) {
      const reference = parity.get(`${level}:apple`)?.weekly;
      for (const watch of WATCHES) {
        expect(parity.get(`${level}:${watch}`)?.weekly).toEqual(reference);
      }
    }
  });

  it("orders activity levels low < typical < high on every watch", () => {
    for (const watch of WATCHES) {
      const low = mean(cells.get(`low:${watch}`)?.weekly ?? []);
      const typical = mean(cells.get(`typical:${watch}`)?.weekly ?? []);
      const high = mean(cells.get(`high:${watch}`)?.weekly ?? []);
      expect(low).toBeLessThan(typical);
      expect(typical).toBeLessThan(high);
    }
  });

  it("gives unplanned walks no score beyond their steps, whether or not the watch records them", () => {
    const never = runBalance({ walkCaptureProb: 0 });
    const always = runBalance({ walkCaptureProb: 1 });
    for (const [key, cell] of never) {
      expect(always.get(key)?.weekly, key).toEqual(cell.weekly);
    }
  });

  it("reports the balance tables", () => {
    if (!SHOULD_REPORT) return;
    console.log(balanceTable("Realistic delivery (default lenses)", cells));
    // Walks score only their steps now, so recording or missing an unplanned walk changes nothing;
    // the remaining gap is steps that never reach the hub (WHOOP on Android, phone left behind).
    console.log(
      balanceTable(
        "Steps from the phone only (about 70% of true steps, e.g. WHOOP on Android)",
        runBalance({ stepsFactor: 0.7 }),
      ),
    );
  });
});
