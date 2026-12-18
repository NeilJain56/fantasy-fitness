import {
  addCalendarDays,
  advancePlayoffRound,
  buildSeasonWeeks,
  computeIrPassScore,
  computeLeagueMedianScore,
  computeStandings,
  computeTrailingCardioBaseline,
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
  roundPoints,
  SCORING_PRESETS,
  type ScoringPresetId,
  type ScoringRuleset,
  scoreUserWeek,
  scoreWeeklyMatchup,
  seedPlayoffBracket,
  validateAllyFlexPick,
  type WeeklyUserScoreBreakdown,
  type WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";
import {
  ALLOWED_MESSAGE_REACTIONS,
  type AllowedMessageReaction,
  type AllyPickRecord,
  type IrPreviewResponse,
  type LeagueDetailResponse,
  type LeagueMessageRecord,
  type LeagueRecord,
  type LeagueRulesetRecord,
  type MatchupsResponse,
  type StandingsResponse,
} from "./types.js";

export const DEMO_USER_ID = "demo-you";
const DEMO_STORAGE_KEY = "ff_demo_state_v2";

const DEMO_MEMBERS = [
  { uid: DEMO_USER_ID, displayName: "You (Beta Captain)", seed: 7, profile: "balanced" as const },
  { uid: "demo-maya", displayName: "Maya Lin", seed: 11, profile: "runner" as const },
  { uid: "demo-liam", displayName: "Liam Brooks", seed: 22, profile: "sleeper" as const },
  { uid: "demo-zoe", displayName: "Zoe Carter", seed: 33, profile: "balanced" as const },
  { uid: "demo-noah", displayName: "Noah Patel", seed: 44, profile: "lifter" as const },
  { uid: "demo-kai", displayName: "Kai Rivera", seed: 55, profile: "runner" as const },
] as const;

export interface DemoState {
  version: 2;
  timeZone: string;
  seasonStartDate: string;
  scoringPreset: ScoringPresetId;
  consolationBracketName: string;
  maxMembers: number;
  autoRolloverAllyFlex: boolean;
  snapshots: DailyMetricSnapshot[];
  workouts: WorkoutEvent[];
  allyPicks: AllyPickRecord[];
  irWeeks: number[];
  rulesets: LeagueRulesetRecord[];
  messages: LeagueMessageRecord[];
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

function seedDemoMessages(): LeagueMessageRecord[] {
  const nowMs = Date.now();
  return [
    {
      messageId: "demo-msg-1",
      leagueId: "lg_demo",
      authorUid: "demo-maya",
      authorName: "Maya Lin",
      weekNumber: 3,
      body: "Just finished a 45m tempo run — Sunday lock is coming fast!",
      reactions: { "🔥": ["demo-zoe", "demo-kai"], "💪": ["demo-noah"] },
      createdAt: new Date(nowMs - 3 * 3_600_000).toISOString(),
    },
    {
      messageId: "demo-msg-2",
      leagueId: "lg_demo",
      authorUid: "demo-liam",
      authorName: "Liam Brooks",
      weekNumber: 3,
      body: "8 hours of sleep locked in. Whoever grabbed me in Ally Flex is eating tonight.",
      reactions: { "😴": ["demo-maya", "demo-you"], "👏": ["demo-zoe"] },
      createdAt: new Date(nowMs - 90 * 60_000).toISOString(),
    },
    {
      messageId: "demo-msg-3",
      leagueId: "lg_demo",
      authorUid: "demo-noah",
      authorName: "Noah Patel",
      weekNumber: 3,
      body: "Gym check-in logged. Who's sneaking a Zone 2 walk in before Sunday midnight?",
      reactions: { "👀": ["demo-kai"] },
      createdAt: new Date(nowMs - 25 * 60_000).toISOString(),
    },
  ];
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
    scoringPreset: "balanced",
    consolationBracketName: "Redemption Cup",
    maxMembers: 12,
    autoRolloverAllyFlex: true,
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
    version: 2,
    timeZone,
    seasonStartDate,
    scoringPreset: "balanced",
    consolationBracketName: "Redemption Cup",
    maxMembers: 12,
    autoRolloverAllyFlex: true,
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
    messages: seedDemoMessages(),
    simIteration: 0,
  };
}

export function loadDemoState(): DemoState {
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DemoState> & { version?: number };
        if (parsed && parsed.version === 2 && Array.isArray(parsed.snapshots)) {
          return {
            ...buildInitialDemoState(),
            ...parsed,
            version: 2,
            messages: Array.isArray(parsed.messages) ? parsed.messages : seedDemoMessages(),
            consolationBracketName: parsed.consolationBracketName ?? "Redemption Cup",
            scoringPreset: parsed.scoringPreset ?? "balanced",
            maxMembers: parsed.maxMembers ?? 12,
            autoRolloverAllyFlex: parsed.autoRolloverAllyFlex ?? true,
          };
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
  scoringPreset: ScoringPresetId;
  consolationBracketName: string;
  maxMembers: number;
  autoRolloverAllyFlex: boolean;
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
    scoringPreset: params.scoringPreset,
    maxMembers: params.maxMembers,
    consolationBracketName: params.consolationBracketName,
    autoRolloverAllyFlex: params.autoRolloverAllyFlex,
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
    scoringPreset: state.scoringPreset,
    consolationBracketName: state.consolationBracketName,
    maxMembers: state.maxMembers,
    autoRolloverAllyFlex: state.autoRolloverAllyFlex,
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
  const trailingOwnTotalsByUser = new Map<string, number[]>();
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
      const baseline = computeTrailingCardioBaseline({
        userId: uid,
        currentWeekStartLocalDate: window.startLocalDate,
        snapshots: state.snapshots,
        lookbackDays: 28,
        isDemoLeague: true,
      });
      memberBreakdowns.set(
        uid,
        scoreUserWeek({
          userId: uid,
          window,
          timeZone: league.timezone,
          snapshots: state.snapshots,
          workouts: state.workouts,
          baseline,
          ruleset,
          isDemoLeague: true,
        }),
      );
    }

    const weekOwnTotals = league.memberUids.map(
      (uid) => memberBreakdowns.get(uid)?.ownTotalPoints ?? 0,
    );
    const fallbackIrFloorPoints = roundPoints(computeLeagueMedianScore(weekOwnTotals) * 0.7);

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
        homeIrTrailingTotals: homeIr
          ? (trailingOwnTotalsByUser.get(pairing.homeUserId) ?? []).slice(-4)
          : null,
        awayIrTrailingTotals: awayIr
          ? (trailingOwnTotalsByUser.get(pairing.awayUserId) ?? []).slice(-4)
          : null,
        homeIrFallbackFloorPoints: fallbackIrFloorPoints,
        awayIrFallbackFloorPoints: fallbackIrFloorPoints,
        ruleset,
      });

      if (raw.status === "final") {
        if (!raw.home.irPassApplied) {
          const hl = trailingOwnTotalsByUser.get(raw.home.userId) ?? [];
          hl.push(raw.home.ownBreakdown?.ownTotalPoints ?? 0);
          trailingOwnTotalsByUser.set(raw.home.userId, hl);
        }
        if (!raw.away.isLeagueMedian && !raw.away.irPassApplied) {
          const al = trailingOwnTotalsByUser.get(raw.away.userId) ?? [];
          al.push(raw.away.ownBreakdown?.ownTotalPoints ?? 0);
          trailingOwnTotalsByUser.set(raw.away.userId, al);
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
      const baseline = computeTrailingCardioBaseline({
        userId: uid,
        currentWeekStartLocalDate: window.startLocalDate,
        snapshots: state.snapshots,
        lookbackDays: 28,
        isDemoLeague: true,
      });
      memberBreakdowns.set(
        uid,
        scoreUserWeek({
          userId: uid,
          window,
          timeZone: league.timezone,
          snapshots: state.snapshots,
          workouts: state.workouts,
          baseline,
          ruleset,
          isDemoLeague: true,
        }),
      );
    }

    const weekOwnTotals = league.memberUids.map(
      (uid) => memberBreakdowns.get(uid)?.ownTotalPoints ?? 0,
    );
    const fallbackIrFloorPoints = roundPoints(computeLeagueMedianScore(weekOwnTotals) * 0.7);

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
        homeIrTrailingTotals: homeIr
          ? (trailingOwnTotalsByUser.get(pairing.homeUserId) ?? []).slice(-4)
          : null,
        awayIrTrailingTotals: awayIr
          ? (trailingOwnTotalsByUser.get(pairing.awayUserId) ?? []).slice(-4)
          : null,
        homeIrFallbackFloorPoints: fallbackIrFloorPoints,
        awayIrFallbackFloorPoints: fallbackIrFloorPoints,
        ruleset,
      });

      if (raw.status === "final") {
        if (!raw.home.irPassApplied) {
          const hl = trailingOwnTotalsByUser.get(raw.home.userId) ?? [];
          hl.push(raw.home.ownBreakdown?.ownTotalPoints ?? 0);
          trailingOwnTotalsByUser.set(raw.home.userId, hl);
        }
        if (!raw.away.irPassApplied) {
          const al = trailingOwnTotalsByUser.get(raw.away.userId) ?? [];
          al.push(raw.away.ownBreakdown?.ownTotalPoints ?? 0);
          trailingOwnTotalsByUser.set(raw.away.userId, al);
        }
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

  const consolationName = state.consolationBracketName.trim() || "Redemption Cup";
  playoffBracket = {
    ...playoffBracket,
    matchups: playoffBracket.matchups.map((pm) => ({
      ...pm,
      label: pm.label.replace(/\bToilet Bowl\b/g, () => consolationName),
    })),
  };

  return { detail, weeklyResults, standings, playoffBracket, trailingOwnTotalsByUser };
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
    consolationBracketName: state.consolationBracketName || "Redemption Cup",
    memberProfiles: detail.league.memberProfiles,
    standings,
    playoffBracket,
  };
}

export function getDemoIrPreview(state: DemoState, weekNumber: number): IrPreviewResponse {
  const { detail, weeklyResults, trailingOwnTotalsByUser } = evaluateAllDemoWeeks(state, false);
  const window = detail.weeks.find((w) => w.weekNumber === weekNumber) ?? detail.weeks[0];
  const nowUtcIso = new Date().toISOString();
  const windowStatus = window ? getMatchupWindowStatus(window, nowUtcIso) : "upcoming";
  const trailingOwnTotals = (trailingOwnTotalsByUser.get(DEMO_USER_ID) ?? []).slice(-4);
  const weekResults = weeklyResults.get(weekNumber) ?? [];
  const weekOwnTotals = weekResults.flatMap((m) =>
    [m.home, m.away]
      .filter((s) => !s.isLeagueMedian)
      .map((s) => s.ownBreakdown?.ownTotalPoints ?? 0),
  );
  const fallbackFloorPoints = roundPoints(computeLeagueMedianScore(weekOwnTotals) * 0.7);
  const projectedFloorPoints = computeIrPassScore(trailingOwnTotals, 0.7, fallbackFloorPoints);
  const usedWeeks = [...state.irWeeks];
  const remainingPasses = Math.max(0, detail.league.irPassesPerSeason - usedWeeks.length);
  const canApply =
    (windowStatus === "upcoming" || windowStatus === "live") &&
    remainingPasses > 0 &&
    !usedWeeks.includes(weekNumber);

  return {
    leagueId: detail.league.leagueId,
    weekNumber,
    windowStatus,
    locksAtUtc: window?.windowEndUtc ?? nowUtcIso,
    irPassesPerSeason: detail.league.irPassesPerSeason,
    usedWeeks,
    remainingPasses,
    trailingOwnTotals,
    usesLeagueMedianFallback: trailingOwnTotals.length === 0,
    fallbackFloorPoints,
    projectedFloorPoints,
    canApply,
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
  const status = window ? getMatchupWindowStatus(window, new Date().toISOString()) : null;
  if (!window || status === "final") {
    throw new Error("IR Pass cannot be applied to a finalized week.");
  }
  if (status === "correcting") {
    throw new Error("IR Pass locks Sunday night before the post-week correction window.");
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
  presetId?: ScoringPresetId | undefined,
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
  const presetRules = presetId ? SCORING_PRESETS[presetId].ruleset : undefined;
  const record: LeagueRulesetRecord = {
    rulesetId: `lg_demo_v${nextVer}`,
    leagueId: "lg_demo",
    version: nextVer,
    effectiveFromWeek,
    ruleset: { ...base, ...presetRules, ...patch, version: nextVer },
    createdByUid: DEMO_USER_ID,
    createdAt: new Date().toISOString(),
  };
  const nextState: DemoState = {
    ...state,
    scoringPreset: presetId ?? state.scoringPreset,
    rulesets: [...state.rulesets, record],
  };
  saveDemoState(nextState);
  return nextState;
}

export function getDemoMessages(state: DemoState, weekNumber?: number): LeagueMessageRecord[] {
  const filtered =
    weekNumber === undefined
      ? state.messages
      : state.messages.filter((m) => m.weekNumber === weekNumber);
  return [...filtered].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function postDemoMessage(
  state: DemoState,
  body: string,
  weekNumber?: number | undefined,
): DemoState {
  const normalized = body.trim();
  if (normalized.length < 1 || normalized.length > 280) {
    throw new Error("Message body must be between 1 and 280 characters.");
  }
  const msg: LeagueMessageRecord = {
    messageId: `demo-msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    leagueId: "lg_demo",
    authorUid: DEMO_USER_ID,
    authorName: DEMO_MEMBERS[0].displayName,
    ...(weekNumber !== undefined ? { weekNumber } : {}),
    body: normalized,
    reactions: {},
    createdAt: new Date().toISOString(),
  };
  const nextState: DemoState = {
    ...state,
    messages: [msg, ...state.messages],
  };
  saveDemoState(nextState);
  return nextState;
}

export function toggleDemoMessageReaction(
  state: DemoState,
  messageId: string,
  emoji: AllowedMessageReaction,
): DemoState {
  if (!ALLOWED_MESSAGE_REACTIONS.includes(emoji)) {
    throw new Error("Unsupported reaction emoji.");
  }
  const nextMessages = state.messages.map((msg) => {
    if (msg.messageId !== messageId) return msg;
    const current = msg.reactions[emoji] ?? [];
    const exists = current.includes(DEMO_USER_ID);
    const nextList = exists
      ? current.filter((u) => u !== DEMO_USER_ID)
      : [...current, DEMO_USER_ID];
    const nextReactions = { ...msg.reactions };
    if (nextList.length === 0) {
      delete nextReactions[emoji];
    } else {
      nextReactions[emoji] = nextList;
    }
    return { ...msg, reactions: nextReactions };
  });
  const nextState: DemoState = { ...state, messages: nextMessages };
  saveDemoState(nextState);
  return nextState;
}

export function deleteDemoMessage(state: DemoState, messageId: string): DemoState {
  const nextState: DemoState = {
    ...state,
    messages: state.messages.filter((m) => m.messageId !== messageId),
  };
  saveDemoState(nextState);
  return nextState;
}
