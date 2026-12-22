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
  type PriorAllyFlexPickRecord,
  resolveEffectiveAllyPickForWeek,
  type ScheduledMatchup,
  type StandingsEntry,
  scoreUserWeek,
  scoreWeeklyMatchup,
  seedPlayoffBracket,
  validateAllyFlexPick,
  type WeeklyMatchupResult,
  type WeeklyUserScoreBreakdown,
  type WeekWindow,
  type WorkoutEvent,
} from "./index.js";

const TIME_ZONE = "America/Chicago";
const SEASON_START = "2027-01-04"; // a Monday
const TOTAL_WEEKS = 16;
const REGULAR_SEASON_WEEKS = 13;
const PLAYOFF_START_WEEK = REGULAR_SEASON_WEEKS + 1;
const PRESEASON_DAYS = 28; // feeds the 28-day resting-HR baseline from week 1
const THEORETICAL_WEEKLY_MAX = 91 + 35 + 27 + 126 + 5 + 4; // PRD section 4 table, without Ally Flex

const SHOULD_REPORT =
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env
    .SIM_REPORT === "1";

// ---------------------------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------------------------

type Rng = () => number;

function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function gaussian(rng: Rng, mean: number, sd: number): number {
  const u = Math.max(rng(), 1e-12);
  const v = rng();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

function addDays(localDate: string, days: number): string {
  const d = new Date(`${localDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------------------------
// The person: what they actually did, independent of the watch
// ---------------------------------------------------------------------------------------------

type ActivityLevel = "low" | "typical" | "high";
type WatchId = "apple" | "garmin" | "whoop" | "pixel";

const WATCHES: readonly WatchId[] = ["apple", "garmin", "whoop", "pixel"];
const LEVELS: readonly ActivityLevel[] = ["low", "typical", "high"];

interface LevelProfile {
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

const LEVEL_PROFILES: Record<ActivityLevel, LevelProfile> = {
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
const WORKOUT_TYPES: readonly { type: string; zone2Fraction: number }[] = [
  { type: "running", zone2Fraction: 0.5 },
  { type: "cycling", zone2Fraction: 0.6 },
  { type: "strength_training", zone2Fraction: 0.1 },
  { type: "hiit", zone2Fraction: 0.2 },
  { type: "elliptical", zone2Fraction: 0.55 },
];
const WALK_ZONE2_FRACTION = 0.3;

interface TrueWorkout {
  type: string;
  startHour: number;
  startMinute: number;
  durationMin: number;
  zone2Fraction: number;
  incidentalWalk: boolean;
}

interface TrueDay {
  localDate: string;
  steps: number;
  sleepMinutes: number;
  restingHr: number;
  workouts: TrueWorkout[];
}

interface PersonSpec {
  seed: number;
  level: ActivityLevel;
  /** Season week (1-based) in which the person is sick: little movement, no workouts, HR up. */
  sickWeek?: number | undefined;
}

function simulateTruth(spec: PersonSpec): TrueDay[] {
  const rng = mulberry32(spec.seed);
  const profile = LEVEL_PROFILES[spec.level];
  const firstDate = addDays(SEASON_START, -PRESEASON_DAYS);
  const totalDays = PRESEASON_DAYS + TOTAL_WEEKS * 7;
  const days: TrueDay[] = [];
  for (let i = 0; i < totalDays; i++) {
    const localDate = addDays(firstDate, i);
    const seasonWeek = i >= PRESEASON_DAYS ? Math.floor((i - PRESEASON_DAYS) / 7) + 1 : 0;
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

interface WatchLens {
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

const WATCH_LENSES: Record<WatchId, WatchLens> = {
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
  // iPhone: the WHOOP band counts no steps, so only phone-carried steps arrive; activities are
  // auto-detected.
  whoop: {
    source: "apple_healthkit",
    stepsFactor: 0.7,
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

interface DeliveredData {
  snapshots: DailyMetricSnapshot[];
  workouts: WorkoutEvent[];
  /** Ground truth after de-duplication: minutes of each distinct recorded workout per local date. */
  expectedActiveByDate: Map<string, number>;
  expectedZone2ByDate: Map<string, number>;
  rewriteCount: number;
}

function deliver(
  userId: string,
  watch: WatchId,
  truth: readonly TrueDay[],
  lensSeed: number,
  lensOverride: Partial<WatchLens> = {},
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
        TIME_ZONE,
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
      recordedSec += durationSec;
      recordedZone2 += zone2Minutes;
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
  rolloverRetargets: number;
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

function bestAllyChoice(
  pickerId: string,
  opponentUserId: string | null,
  memberIds: readonly string[],
  lastWeek: Map<string, WeeklyUserScoreBreakdown> | undefined,
  rng: Rng,
): { targetUserId: string; metricCategory: MetricCategory } {
  const eligible = memberIds.filter((id) => id !== pickerId && id !== opponentUserId);
  if (!lastWeek) {
    return { targetUserId: pick(rng, eligible), metricCategory: pick(rng, METRIC_CATEGORIES) };
  }
  let best = { targetUserId: eligible[0] as string, metricCategory: "steps" as MetricCategory };
  let bestPts = -1;
  for (const target of eligible) {
    const breakdown = lastWeek.get(target);
    if (!breakdown) continue;
    for (const category of METRIC_CATEGORIES) {
      if (breakdown.categories[category] > bestPts) {
        bestPts = breakdown.categories[category];
        best = { targetUserId: target, metricCategory: category };
      }
    }
  }
  return best;
}

function playoffPairingsForWeek(
  bracket: PlayoffBracketPlan,
  weekNumber: number,
): ScheduledMatchup[] {
  return bracket.matchups
    .filter((m) => m.weekNumber === weekNumber && m.homeUserId && m.awayUserId)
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
  const explicitPicks: (PriorAllyFlexPickRecord & { pickerId: string })[] = [];
  const allyAudits: AllyAudit[] = [];
  const irApplications: SeasonResult["irApplications"] = [];
  const trailingByUser = new Map<string, number[]>(memberIds.map((id) => [id, []]));
  const ownTotalsByUser = new Map<string, number[]>(memberIds.map((id) => [id, []]));
  let standings: StandingsEntry[] = [];
  let bracket: PlayoffBracketPlan | null = null;
  let rolloverRetargets = 0;

  for (let weekNumber = 1; weekNumber <= TOTAL_WEEKS; weekNumber++) {
    const window = windowFor(weekNumber);

    if (weekNumber === PLAYOFF_START_WEEK) {
      standings = computeStandings({ memberIds, completedMatchups: regularSummaries });
      bracket = seedPlayoffBracket({ standings, playoffTeams: 4, startWeek: PLAYOFF_START_WEEK });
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

    // Ally Flex: explicit greedy picks on odd weeks, auto-rollover of the last pick on even weeks.
    const effectivePick = new Map<string, ReturnType<typeof resolveEffectiveAllyPickForWeek>>();
    for (const m of pairings) {
      const sides: [string, string | null][] = [
        [m.homeUserId, m.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID ? null : m.awayUserId],
      ];
      if (m.awayUserId !== LEAGUE_MEDIAN_OPPONENT_ID) sides.push([m.awayUserId, m.homeUserId]);
      for (const [pickerId, opponentUserId] of sides) {
        let explicitPick = null;
        if (weekNumber % 2 === 1) {
          const choice = bestAllyChoice(
            pickerId,
            opponentUserId,
            memberIds,
            lastWeekBreakdowns,
            rng,
          );
          const validation = validateAllyFlexPick({
            pickerId,
            targetUserId: choice.targetUserId,
            opponentUserId,
            metricCategory: choice.metricCategory,
            leagueMemberIds: memberIds,
            isWeekLocked: false,
          });
          if (!validation.ok) throw new Error(`Pick rejected: ${validation.reason}`);
          explicitPick = validation.pick;
          explicitPicks.push({ pickerId, weekNumber, ...choice });
        }
        const priorPicks = explicitPicks.filter(
          (p) => p.pickerId === pickerId && p.weekNumber < weekNumber,
        );
        const outcome = resolveEffectiveAllyPickForWeek({
          pickerId,
          weekNumber,
          opponentUserId,
          leagueMemberIds: memberIds,
          explicitPick,
          priorPicks,
          isWeekLocked: true,
          autoRollover: true,
        });
        const lastTarget = priorPicks[priorPicks.length - 1]?.targetUserId;
        if (outcome.isAutoRolledOver && outcome.pick && lastTarget !== outcome.pick.targetUserId) {
          rolloverRetargets += 1;
        }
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
  const championship = finalBracket.matchups.find(
    (m) => m.bracket === "championship" && !m.winnerAdvancesToMatchupId,
  );
  if (!championship?.homeUserId || !championship.awayUserId) {
    throw new Error("Championship matchup was never filled.");
  }
  const final = playoffSummaries.find(
    (s) =>
      s.weekNumber === championship.weekNumber &&
      [s.homeUserId, s.awayUserId].includes(championship.homeUserId as string) &&
      [s.homeUserId, s.awayUserId].includes(championship.awayUserId as string),
  );
  if (!final) throw new Error("Championship was never played.");
  const championId =
    final.homePoints === final.awayPoints
      ? (championship.homeSeed ?? 99) < (championship.awaySeed ?? 99)
        ? championship.homeUserId
        : championship.awayUserId
      : final.homePoints > final.awayPoints
        ? final.homeUserId
        : final.awayUserId;

  return {
    weeks,
    standings,
    bracket: finalBracket,
    championId,
    allyAudits,
    rolloverRetargets,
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
      const championship = season.bracket.matchups.filter(
        (m) => m.bracket === "championship" && !m.winnerAdvancesToMatchupId,
      );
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
        `Stat corrections flipped ${flips} result(s). Ally Flex rollovers re-targeted ${season.rolloverRetargets} time(s) away from a new opponent. IR: ${JSON.stringify(season.irApplications)}.`,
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

  it("reports the balance tables", () => {
    if (!SHOULD_REPORT) return;
    console.log(balanceTable("Realistic delivery (default lenses)", cells));
    console.log(
      balanceTable(
        "No unplanned walks recorded on any watch (manual-start parity)",
        runBalance({ walkCaptureProb: 0 }),
      ),
    );
    console.log(
      balanceTable(
        "Every unplanned walk recorded on every watch",
        runBalance({ walkCaptureProb: 1 }),
      ),
    );
  });
});
