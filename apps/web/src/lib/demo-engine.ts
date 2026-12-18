import {
  addCalendarDays,
  advancePlayoffRound,
  buildSeasonWeeks,
  computeStandings,
  type DailyMetricSnapshot,
  DEFAULT_SCORING_RULESET,
  type FinalizedMatchupSummary,
  generateRegularSeasonSchedule,
  getLocalDateInTimeZone,
  getMatchupWindowStatus,
  getMondayOnOrBefore,
  LEAGUE_MEDIAN_OPPONENT_ID,
  localDateTimeToUtcIso,
  type MetricCategory,
  type ScoringRuleset,
  scoreUserWeek,
  scoreWeeklyMatchup,
  seedPlayoffBracket,
  validateAllyFlexPick,
  type WeeklyUserScoreBreakdown,
  type WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";
import type {
  AllyPickRecord,
  LeagueDetailResponse,
  LeagueRecord,
  LeagueRulesetRecord,
  MatchupsResponse,
  StandingsResponse,
} from "./types.js";

export const DEMO_USER_ID = "demo-you";
const DEMO_STORAGE_KEY = "ff_demo_state_v1";

const DEMO_MEMBERS = [
  { uid: DEMO_USER_ID, displayName: "You (Beta Captain)", seed: 7, profile: "balanced" as const },
  { uid: "demo-maya", displayName: "Maya Lin", seed: 11, profile: "runner" as const },
  { uid: "demo-liam", displayName: "Liam Brooks", seed: 22, profile: "sleeper" as const },
  { uid: "demo-zoe", displayName: "Zoe Carter", seed: 33, profile: "balanced" as const },
  { uid: "demo-noah", displayName: "Noah Patel", seed: 44, profile: "lifter" as const },
  { uid: "demo-kai", displayName: "Kai Rivera", seed: 55, profile: "runner" as const },
] as const;

export interface DemoState {
  version: 1;
  timeZone: string;
  seasonStartDate: string;
  snapshots: DailyMetricSnapshot[];
  workouts: WorkoutEvent[];
  allyPicks: AllyPickRecord[];
  irWeeks: number[];
  rulesets: LeagueRulesetRecord[];
  simIteration: number;
}

function makePrng(seedNum: number): () => number {
  let a = seedNum >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedDaysForMember(params: {
  uid: string;
  seed: number;
  profile: "runner" | "sleeper" | "balanced" | "lifter";
  dates: readonly string[];
  timeZone: string;
}): { snapshots: DailyMetricSnapshot[]; workouts: WorkoutEvent[] } {
  const base =
    params.profile === "runner"
      ? { steps: 11400, sleep: 425, zone2: 30, active: 46, workoutProb: 0.72 }
      : params.profile === "sleeper"
        ? { steps: 8600, sleep: 468, zone2: 18, active: 34, workoutProb: 0.55 }
        : params.profile === "lifter"
          ? { steps: 8900, sleep: 430, zone2: 20, active: 48, workoutProb: 0.8 }
          : { steps: 9800, sleep: 440, zone2: 25, active: 42, workoutProb: 0.65 };

  const snapshots: DailyMetricSnapshot[] = [];
  const workouts: WorkoutEvent[] = [];

  params.dates.forEach((localDate, idx) => {
    const hashSeed = params.seed * 97 + idx * 31 + localDate.charCodeAt(localDate.length - 1);
    const rand = makePrng(hashSeed);
    const steps = Math.max(2500, Math.round(base.steps + (rand() - 0.42) * 4400));
    const sleepMinutes = Math.max(320, Math.min(545, Math.round(base.sleep + (rand() - 0.5) * 85)));
    const zone2Minutes = Math.max(0, Math.round(base.zone2 + (rand() - 0.4) * 28));
    const activeMinutes = Math.max(15, Math.round(base.active + (rand() - 0.45) * 32));
    const hasWorkout = rand() < base.workoutProb;
    const durationMin = hasWorkout ? 24 + Math.round(rand() * 34) : 0;

    snapshots.push({
      idempotencyKey: `sim:${params.uid}:${localDate}`,
      userId: params.uid,
      source: "simulator",
      localDate,
      steps,
      sleepMinutes,
      zone2Minutes,
      activeMinutes,
      workoutCount: hasWorkout ? 1 : 0,
      vo2Max: 44 + (params.seed % 9),
      restingHr: 52 + (params.seed % 7),
      provenance: "simulator",
    });

    if (hasWorkout) {
      const extId = `sim-wo-${params.uid}-${localDate}`;
      workouts.push({
        idempotencyKey: `sim-wo:${params.uid}:${extId}`,
        userId: params.uid,
        source: "simulator",
        externalId: extId,
        type: params.profile === "runner" ? "Outdoor Run" : "Strength & Cardio",
        startedAt: localDateTimeToUtcIso(localDate, 7, 30, 0, params.timeZone),
        durationSec: durationMin * 60,
        zone2Minutes,
        provenance: "simulator",
      });
    }
  });

  return { snapshots, workouts };
}

function buildInitialDemoState(): DemoState {
  const timeZone =
    typeof Intl !== "undefined"
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York"
      : "America/New_York";
  const todayLocal = getLocalDateInTimeZone(new Date().toISOString(), timeZone);
  const seasonStartDate = addCalendarDays(getMondayOnOrBefore(todayLocal), -14);

  const windows = buildSeasonWeeks({
    seasonStartDate,
    totalWeeks: 16,
    timeZone,
    statCorrectionHours: 24,
  });

  const seededDates: string[] = [];
  for (const w of windows.slice(0, 3)) {
    for (const d of w.localDates) {
      if (d <= todayLocal) {
        seededDates.push(d);
      }
    }
  }

  const snapshots: DailyMetricSnapshot[] = [];
  const workouts: WorkoutEvent[] = [];
  for (const member of DEMO_MEMBERS) {
    const res = seedDaysForMember({
      uid: member.uid,
      seed: member.seed,
      profile: member.profile,
      dates: seededDates,
      timeZone,
    });
    snapshots.push(...res.snapshots);
    workouts.push(...res.workouts);
  }

  const league = makeDemoLeagueRecord({
    seasonStartDate,
    timeZone,
    irWeeks: [],
    activeRulesetVersion: 1,
  });
  const w3Opp = getDemoOpponentForWeek(league, 3, windows[2]?.weekNumber ?? 3, new Map());
  const w3Ally = DEMO_MEMBERS.find((m) => m.uid !== DEMO_USER_ID && m.uid !== w3Opp)?.uid;
  const allyPicks: AllyPickRecord[] = [];
  if (w3Ally && windows[2]) {
    allyPicks.push({
      pickId: `lg_demo_w3_${DEMO_USER_ID}`,
      leagueId: league.leagueId,
      weekNumber: 3,
      pickerId: DEMO_USER_ID,
      targetUserId: w3Ally,
      opponentUserId: w3Opp,
      metricCategory: "sleep",
      lockedAt: windows[2].allyPickLockUtc,
      updatedAt: new Date().toISOString(),
    });
  }

  return {
    version: 1,
    timeZone,
    seasonStartDate,
    snapshots,
    workouts,
    allyPicks,
    irWeeks: [],
    rulesets: [
      {
        rulesetId: "lg_demo_v1",
        leagueId: "lg_demo",
        version: 1,
        effectiveFromWeek: 1,
        ruleset: { ...DEFAULT_SCORING_RULESET, version: 1 },
        createdByUid: DEMO_USER_ID,
        createdAt: new Date().toISOString(),
      },
    ],
    simIteration: 0,
  };
}

export function loadDemoState(): DemoState {
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DemoState;
        if (parsed && parsed.version === 1 && Array.isArray(parsed.snapshots)) {
          return parsed;
        }
      }
    } catch {
      // Fall back to fresh deterministic state.
    }
  }
  const fresh = buildInitialDemoState();
  saveDemoState(fresh);
  return fresh;
}

export function saveDemoState(state: DemoState): void {
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors cleanly.
    }
  }
}

export function resetDemoState(): DemoState {
  const fresh = buildInitialDemoState();
  saveDemoState(fresh);
  return fresh;
}

function makeDemoLeagueRecord(params: {
  seasonStartDate: string;
  timeZone: string;
  irWeeks: number[];
  activeRulesetVersion: number;
}): LeagueRecord {
  const memberProfiles: LeagueRecord["memberProfiles"] = {};
  for (const m of DEMO_MEMBERS) {
    memberProfiles[m.uid] = { uid: m.uid, displayName: m.displayName };
  }
  return {
    leagueId: "lg_demo",
    name: "Sunday Slayers (Demo)",
    commissionerUid: DEMO_USER_ID,
    memberUids: DEMO_MEMBERS.map((m) => m.uid),
    memberProfiles,
    isDemo: true,
    timezone: params.timeZone,
    seasonStartDate: params.seasonStartDate,
    totalWeeks: 16,
    regularSeasonWeeks: 13,
    statCorrectionHours: 24,
    activeRulesetVersion: params.activeRulesetVersion,
    useLeagueMedian: true,
    irPassesPerSeason: 1,
    irUsageByUser: {
      [DEMO_USER_ID]: [...params.irWeeks],
    },
    scheduleSeed: 42,
    createdAt: `${params.seasonStartDate}T00:00:00.000Z`,
    updatedAt: new Date().toISOString(),
  };
}

function resolveRuleset(
  rulesets: readonly LeagueRulesetRecord[],
  weekNumber: number,
): ScoringRuleset {
  const sorted = [...rulesets].sort(
    (a, b) => b.effectiveFromWeek - a.effectiveFromWeek || b.version - a.version,
  );
  return (
    (sorted.find((r) => r.effectiveFromWeek <= weekNumber) ?? sorted[sorted.length - 1])?.ruleset ??
    DEFAULT_SCORING_RULESET
  );
}

function getDemoOpponentForWeek(
  league: LeagueRecord,
  weekNumber: number,
  _currentWeek: number,
  playoffOpponents: Map<number, string | null>,
): string | null {
  if (weekNumber <= league.regularSeasonWeeks) {
    const schedule = generateRegularSeasonSchedule({
      memberIds: league.memberUids,
      regularSeasonWeeks: league.regularSeasonWeeks,
      useLeagueMedian: league.useLeagueMedian,
      seed: league.scheduleSeed,
    });
    const weekSched = schedule.find((w) => w.weekNumber === weekNumber);
    const match = weekSched?.matchups.find(
      (m) => m.homeUserId === DEMO_USER_ID || m.awayUserId === DEMO_USER_ID,
    );
    if (!match) {
      return null;
    }
    const opp = match.homeUserId === DEMO_USER_ID ? match.awayUserId : match.homeUserId;
    return opp === LEAGUE_MEDIAN_OPPONENT_ID ? null : opp;
  }
  return playoffOpponents.get(weekNumber) ?? null;
}

export function getDemoLeagueDetail(state: DemoState): LeagueDetailResponse {
  const league = makeDemoLeagueRecord({
    seasonStartDate: state.seasonStartDate,
    timeZone: state.timeZone,
    irWeeks: state.irWeeks,
    activeRulesetVersion: state.rulesets[state.rulesets.length - 1]?.version ?? 1,
  });
  const weeks = buildSeasonWeeks({
    seasonStartDate: league.seasonStartDate,
    totalWeeks: league.totalWeeks,
    timeZone: league.timezone,
    statCorrectionHours: league.statCorrectionHours,
  });
  const nowMs = Date.now();
  let currentWeekNumber = 3;
  for (const w of weeks) {
    if (nowMs >= Date.parse(w.windowStartUtc) && nowMs < Date.parse(w.windowEndUtc)) {
      currentWeekNumber = w.weekNumber;
      break;
    }
  }
  const schedule = generateRegularSeasonSchedule({
    memberIds: league.memberUids,
    regularSeasonWeeks: league.regularSeasonWeeks,
    useLeagueMedian: league.useLeagueMedian,
    seed: league.scheduleSeed,
  });

  return {
    league,
    rulesets: state.rulesets,
    currentWeekNumber,
    weeks,
    schedule,
  };
}

function evaluateAllDemoWeeks(state: DemoState, includeProvisional: boolean) {
  const detail = getDemoLeagueDetail(state);
  const { league, weeks, schedule } = detail;
  const nowUtcIso = new Date().toISOString();
  const trailingTotalsByUser = new Map<string, number[]>();
  const weeklyResults = new Map<number, ReturnType<typeof scoreWeeklyMatchup>[]>();
  const completedRegular: FinalizedMatchupSummary[] = [];

  const sanitizeSide = (side: ReturnType<typeof scoreWeeklyMatchup>["home"]) => {
    if (!side.ownBreakdown || side.userId === DEMO_USER_ID) {
      return side;
    }
    return {
      ...side,
      ownBreakdown: {
        ...side.ownBreakdown,
        dailyBreakdowns: [],
      },
    };
  };

  for (const weekSched of schedule) {
    const window = weeks.find((w) => w.weekNumber === weekSched.weekNumber);
    if (!window) continue;
    const ruleset = resolveRuleset(state.rulesets, weekSched.weekNumber);
    const memberBreakdowns = new Map<string, WeeklyUserScoreBreakdown>();
    for (const uid of league.memberUids) {
      memberBreakdowns.set(
        uid,
        scoreUserWeek({
          userId: uid,
          window,
          timeZone: league.timezone,
          snapshots: state.snapshots,
          workouts: state.workouts,
          ruleset,
          isDemoLeague: true,
        }),
      );
    }

    const pickByPicker = new Map<string, AllyPickRecord>();
    for (const p of state.allyPicks) {
      if (p.weekNumber === weekSched.weekNumber) {
        pickByPicker.set(p.pickerId, p);
      }
    }

    const results = weekSched.matchups.map((pairing) => {
      const homeIr = (league.irUsageByUser[pairing.homeUserId] ?? []).includes(
        weekSched.weekNumber,
      );
      const awayIr = (league.irUsageByUser[pairing.awayUserId] ?? []).includes(
        weekSched.weekNumber,
      );
      const raw = scoreWeeklyMatchup({
        window,
        nowUtcIso,
        homeUserId: pairing.homeUserId,
        awayUserId: pairing.awayUserId,
        leagueMemberIds: league.memberUids,
        memberBreakdowns,
        homeAllyPick: pickByPicker.get(pairing.homeUserId) ?? null,
        awayAllyPick:
          pairing.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID
            ? null
            : (pickByPicker.get(pairing.awayUserId) ?? null),
        homeIrTrailingTotals: homeIr ? (trailingTotalsByUser.get(pairing.homeUserId) ?? []) : null,
        awayIrTrailingTotals: awayIr ? (trailingTotalsByUser.get(pairing.awayUserId) ?? []) : null,
        ruleset,
      });

      if (raw.status === "final") {
        const hl = trailingTotalsByUser.get(raw.home.userId) ?? [];
        hl.push(raw.home.totalPoints);
        trailingTotalsByUser.set(raw.home.userId, hl);
        if (!raw.away.isLeagueMedian) {
          const al = trailingTotalsByUser.get(raw.away.userId) ?? [];
          al.push(raw.away.totalPoints);
          trailingTotalsByUser.set(raw.away.userId, al);
        }
      }

      if (
        raw.status === "final" ||
        (includeProvisional && (raw.status === "live" || raw.status === "correcting"))
      ) {
        completedRegular.push({
          weekNumber: raw.weekNumber,
          homeUserId: raw.home.userId,
          awayUserId: raw.away.userId,
          homePoints: raw.home.totalPoints,
          awayPoints: raw.away.totalPoints,
          isFinal: true,
        });
      }

      return {
        ...raw,
        home: sanitizeSide(raw.home),
        away: sanitizeSide(raw.away),
      };
    });

    weeklyResults.set(weekSched.weekNumber, results);
  }

  const standings = computeStandings({
    memberIds: league.memberUids,
    completedMatchups: completedRegular,
  });

  let playoffBracket = seedPlayoffBracket({
    standings,
    playoffTeams: 4,
    startWeek: league.regularSeasonWeeks + 1,
  });

  for (let weekNum = league.regularSeasonWeeks + 1; weekNum <= league.totalWeeks; weekNum++) {
    const window = weeks.find((w) => w.weekNumber === weekNum);
    if (!window) continue;
    const ruleset = resolveRuleset(state.rulesets, weekNum);
    const memberBreakdowns = new Map<string, WeeklyUserScoreBreakdown>();
    for (const uid of league.memberUids) {
      memberBreakdowns.set(
        uid,
        scoreUserWeek({
          userId: uid,
          window,
          timeZone: league.timezone,
          snapshots: state.snapshots,
          workouts: state.workouts,
          ruleset,
          isDemoLeague: true,
        }),
      );
    }

    const roundPairings = playoffBracket.matchups
      .filter((pm) => pm.weekNumber === weekNum && pm.homeUserId && pm.awayUserId)
      .map((pm) => ({
        homeUserId: pm.homeUserId as string,
        awayUserId: pm.awayUserId as string,
      }));

    const pickByPicker = new Map<string, AllyPickRecord>();
    for (const p of state.allyPicks) {
      if (p.weekNumber === weekNum) {
        pickByPicker.set(p.pickerId, p);
      }
    }

    const results = roundPairings.map((pairing) => {
      const homeIr = (league.irUsageByUser[pairing.homeUserId] ?? []).includes(weekNum);
      const awayIr = (league.irUsageByUser[pairing.awayUserId] ?? []).includes(weekNum);
      const raw = scoreWeeklyMatchup({
        window,
        nowUtcIso,
        homeUserId: pairing.homeUserId,
        awayUserId: pairing.awayUserId,
        leagueMemberIds: league.memberUids,
        memberBreakdowns,
        homeAllyPick: pickByPicker.get(pairing.homeUserId) ?? null,
        awayAllyPick: pickByPicker.get(pairing.awayUserId) ?? null,
        homeIrTrailingTotals: homeIr ? (trailingTotalsByUser.get(pairing.homeUserId) ?? []) : null,
        awayIrTrailingTotals: awayIr ? (trailingTotalsByUser.get(pairing.awayUserId) ?? []) : null,
        ruleset,
      });

      if (raw.status === "final") {
        const hl = trailingTotalsByUser.get(raw.home.userId) ?? [];
        hl.push(raw.home.totalPoints);
        trailingTotalsByUser.set(raw.home.userId, hl);
        const al = trailingTotalsByUser.get(raw.away.userId) ?? [];
        al.push(raw.away.totalPoints);
        trailingTotalsByUser.set(raw.away.userId, al);
      }

      return {
        ...raw,
        home: sanitizeSide(raw.home),
        away: sanitizeSide(raw.away),
      };
    });
    weeklyResults.set(weekNum, results);

    const finalizedPlayoff: FinalizedMatchupSummary[] = results
      .filter((m) => m.status === "final")
      .map((m) => ({
        weekNumber: m.weekNumber,
        homeUserId: m.home.userId,
        awayUserId: m.away.userId,
        homePoints: m.home.totalPoints,
        awayPoints: m.away.totalPoints,
        isFinal: true,
      }));
    if (finalizedPlayoff.length > 0) {
      playoffBracket = advancePlayoffRound(playoffBracket, finalizedPlayoff);
    }
  }

  return { detail, weeklyResults, standings, playoffBracket };
}

export function getDemoMatchups(state: DemoState, weekNumber: number): MatchupsResponse {
  const { detail, weeklyResults } = evaluateAllDemoWeeks(state, false);
  const window = detail.weeks.find((w) => w.weekNumber === weekNumber);
  const ruleset = resolveRuleset(state.rulesets, weekNumber);
  return {
    leagueId: detail.league.leagueId,
    weekNumber,
    schedulePending: false,
    ...(window ? { window } : {}),
    rulesetVersion: ruleset.version,
    memberProfiles: detail.league.memberProfiles,
    matchups: weeklyResults.get(weekNumber) ?? [],
  };
}

export function getDemoStandings(state: DemoState, includeProvisional: boolean): StandingsResponse {
  const { detail, standings, playoffBracket } = evaluateAllDemoWeeks(state, includeProvisional);
  return {
    leagueId: detail.league.leagueId,
    includeProvisional,
    schedulePending: false,
    memberProfiles: detail.league.memberProfiles,
    standings,
    playoffBracket,
  };
}

export function saveDemoAllyPick(
  state: DemoState,
  weekNumber: number,
  targetUserId: string,
  metricCategory: MetricCategory,
): { nextState: DemoState; pick: AllyPickRecord } {
  const { detail, playoffBracket } = evaluateAllDemoWeeks(state, false);
  const window = detail.weeks.find((w) => w.weekNumber === weekNumber);
  if (!window) {
    throw new Error(`Week ${weekNumber} not found.`);
  }
  const playoffOpponents = new Map<number, string | null>();
  for (const pm of playoffBracket.matchups) {
    if (pm.homeUserId === DEMO_USER_ID || pm.awayUserId === DEMO_USER_ID) {
      playoffOpponents.set(
        pm.weekNumber,
        pm.homeUserId === DEMO_USER_ID ? pm.awayUserId : pm.homeUserId,
      );
    }
  }
  const opponentUserId = getDemoOpponentForWeek(
    detail.league,
    weekNumber,
    detail.currentWeekNumber,
    playoffOpponents,
  );
  const isWeekLocked = Date.now() >= Date.parse(window.allyPickLockUtc);

  const res = validateAllyFlexPick({
    pickerId: DEMO_USER_ID,
    targetUserId,
    opponentUserId,
    metricCategory,
    leagueMemberIds: detail.league.memberUids,
    isWeekLocked,
  });
  if (!res.ok) {
    throw new Error(res.reason);
  }

  const pick: AllyPickRecord = {
    pickId: `lg_demo_w${weekNumber}_${DEMO_USER_ID}`,
    leagueId: detail.league.leagueId,
    weekNumber,
    pickerId: DEMO_USER_ID,
    targetUserId: res.pick.targetUserId,
    opponentUserId: res.pick.opponentUserId,
    metricCategory: res.pick.metricCategory,
    lockedAt: window.allyPickLockUtc,
    updatedAt: new Date().toISOString(),
  };

  const nextPicks = [
    ...state.allyPicks.filter((p) => !(p.weekNumber === weekNumber && p.pickerId === DEMO_USER_ID)),
    pick,
  ];
  const nextState: DemoState = { ...state, allyPicks: nextPicks };
  saveDemoState(nextState);
  return { nextState, pick };
}

export function applyDemoManualMetrics(
  state: DemoState,
  input: {
    localDate: string;
    steps: number;
    sleepMinutes: number;
    zone2Minutes: number;
    activeMinutes: number;
    workoutMinutes: number;
  },
): DemoState {
  const idKey = `manual:${DEMO_USER_ID}:${input.localDate}`;
  const snapshot: DailyMetricSnapshot = {
    idempotencyKey: idKey,
    userId: DEMO_USER_ID,
    source: "manual",
    localDate: input.localDate,
    steps: Math.max(0, Math.round(input.steps)),
    sleepMinutes: Math.max(0, Math.round(input.sleepMinutes)),
    zone2Minutes: Math.max(0, Math.round(input.zone2Minutes)),
    activeMinutes: Math.max(0, Math.round(input.activeMinutes)),
    workoutCount: input.workoutMinutes >= 20 ? 1 : 0,
    provenance: "manual",
  };

  const nextSnapshots = [...state.snapshots.filter((s) => s.idempotencyKey !== idKey), snapshot];
  let nextWorkouts = [...state.workouts];
  const workoutKey = `manual-wo:${DEMO_USER_ID}:${input.localDate}`;
  nextWorkouts = nextWorkouts.filter((w) => w.idempotencyKey !== workoutKey);
  if (input.workoutMinutes > 0) {
    nextWorkouts.push({
      idempotencyKey: workoutKey,
      userId: DEMO_USER_ID,
      source: "manual",
      externalId: `manual-${input.localDate}`,
      type: "Manual Activity",
      startedAt: localDateTimeToUtcIso(input.localDate, 18, 0, 0, state.timeZone),
      durationSec: Math.round(input.workoutMinutes * 60),
      zone2Minutes: Math.max(0, Math.round(input.zone2Minutes)),
      provenance: "manual",
    });
  }

  const nextState: DemoState = {
    ...state,
    snapshots: nextSnapshots,
    workouts: nextWorkouts,
  };
  saveDemoState(nextState);
  return nextState;
}

export function applyDemoWatchSim(state: DemoState, weekNumber: number): DemoState {
  const detail = getDemoLeagueDetail(state);
  const window = detail.weeks.find((w) => w.weekNumber === weekNumber);
  if (!window) {
    return state;
  }
  const todayLocal = getLocalDateInTimeZone(new Date().toISOString(), state.timeZone);
  const targetDate =
    window.localDates.find((d) => d === todayLocal) ?? window.localDates[0] ?? todayLocal;

  const boostKey = `sim:${DEMO_USER_ID}:${targetDate}`;
  const existing = state.snapshots.find(
    (s) => s.userId === DEMO_USER_ID && s.localDate === targetDate,
  );
  const iteration = state.simIteration + 1;
  const updatedSnap: DailyMetricSnapshot = {
    idempotencyKey: boostKey,
    userId: DEMO_USER_ID,
    source: "simulator",
    localDate: targetDate,
    steps: Math.min(22000, (existing?.steps ?? 6500) + 2800),
    sleepMinutes: Math.min(520, existing?.sleepMinutes ?? 445),
    zone2Minutes: (existing?.zone2Minutes ?? 15) + 18,
    activeMinutes: Math.min(90, (existing?.activeMinutes ?? 24) + 20),
    workoutCount: Math.max(1, existing?.workoutCount ?? 0),
    vo2Max: 48,
    restingHr: 52,
    provenance: "simulator",
  };

  const woKey = `sim-wo:${DEMO_USER_ID}:boost-${targetDate}-${iteration}`;
  const updatedWo: WorkoutEvent = {
    idempotencyKey: woKey,
    userId: DEMO_USER_ID,
    source: "simulator",
    externalId: `boost-${targetDate}-${iteration}`,
    type: "Apple Watch Run",
    startedAt: localDateTimeToUtcIso(targetDate, 12, 0, 0, state.timeZone),
    durationSec: 32 * 60,
    zone2Minutes: 18,
    provenance: "simulator",
  };

  const manualWoKey = `manual-wo:${DEMO_USER_ID}:${targetDate}`;
  const nextState: DemoState = {
    ...state,
    snapshots: [
      ...state.snapshots.filter((s) => !(s.userId === DEMO_USER_ID && s.localDate === targetDate)),
      updatedSnap,
    ],
    workouts: [...state.workouts.filter((w) => w.idempotencyKey !== manualWoKey), updatedWo],
    simIteration: iteration,
  };
  saveDemoState(nextState);
  return nextState;
}

export function applyDemoIrPass(state: DemoState, weekNumber: number): DemoState {
  const detail = getDemoLeagueDetail(state);
  const window = detail.weeks.find((w) => w.weekNumber === weekNumber);
  if (!window || getMatchupWindowStatus(window, new Date().toISOString()) === "final") {
    throw new Error("IR Pass cannot be applied to a finalized week.");
  }
  if (state.irWeeks.includes(weekNumber)) {
    throw new Error(`IR Pass already applied for Week ${weekNumber}.`);
  }
  if (state.irWeeks.length >= 1) {
    throw new Error("IR Pass limit (1) reached for this demo season.");
  }
  const nextState: DemoState = {
    ...state,
    irWeeks: [...state.irWeeks, weekNumber],
  };
  saveDemoState(nextState);
  return nextState;
}

export function publishDemoRuleset(
  state: DemoState,
  effectiveFromWeek: number,
  patch: Partial<ScoringRuleset>,
): DemoState {
  const detail = getDemoLeagueDetail(state);
  if (
    effectiveFromWeek <= detail.currentWeekNumber ||
    effectiveFromWeek > detail.league.totalWeeks
  ) {
    throw new Error(
      `Rulesets can only target upcoming weeks (${detail.currentWeekNumber + 1}..${detail.league.totalWeeks}).`,
    );
  }
  const nextVer = (state.rulesets[state.rulesets.length - 1]?.version ?? 1) + 1;
  const base = resolveRuleset(state.rulesets, effectiveFromWeek);
  const record: LeagueRulesetRecord = {
    rulesetId: `lg_demo_v${nextVer}`,
    leagueId: "lg_demo",
    version: nextVer,
    effectiveFromWeek,
    ruleset: { ...base, ...patch, version: nextVer },
    createdByUid: DEMO_USER_ID,
    createdAt: new Date().toISOString(),
  };
  const nextState: DemoState = {
    ...state,
    rulesets: [...state.rulesets, record],
  };
  saveDemoState(nextState);
  return nextState;
}
