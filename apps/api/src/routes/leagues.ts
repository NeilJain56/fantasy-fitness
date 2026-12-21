import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { generateDeterministicDemoWeek, hashSecretToken } from "@fantasy-fitness/connectors";
import {
  type AllyFlexPick,
  addCalendarDays,
  advancePlayoffRound,
  buildMemberWeekWindow,
  buildSeasonWeeks,
  computeIrPassScore,
  computeLeagueMedianScore,
  computeStandings,
  computeTrailingCardioBaseline,
  DEFAULT_SCORING_RULESET,
  type FinalizedMatchupSummary,
  generateRegularSeasonSchedule,
  getLocalDateInTimeZone,
  getMatchupWindowStatus,
  getMondayOnOrBefore,
  isValidLocalDate,
  isValidTimeZone,
  LEAGUE_MEDIAN_OPPONENT_ID,
  type MetricCategory,
  type PlayoffBracketPlan,
  type PriorAllyFlexPickRecord,
  resolveEffectiveAllyPickForWeek,
  roundPoints,
  SCORING_PRESETS,
  type ScheduledWeek,
  type ScoringPresetId,
  type ScoringRuleset,
  scoreUserWeek,
  scoreWeeklyMatchup,
  seedPlayoffBracket,
  validateAllyFlexPick,
  validateScoringRuleset,
  type WeeklyUserScoreBreakdown,
  type WeekWindow,
} from "@fantasy-fitness/scoring-engine";
import { type AuthVerifier, type RequestAuth, resolveRequestAuth } from "../auth.js";
import { HttpError, readJsonBody, sendJson } from "../http.js";
import {
  type AllyPickRecord,
  type AppStore,
  DEFAULT_NOTIFICATION_PREFS,
  type LeagueMemberProfile,
  type LeagueRecord,
  type LeagueRulesetRecord,
  type LeagueSettingsPatch,
  NOTIFICATION_PREF_KEYS,
  resolveRulesetForWeek,
  type StoredMatchupRecord,
  type UserProfileRecord,
} from "../store.js";
import { computeUserSyncVerification } from "../sync-verification.js";

const DEFAULT_MAX_LEAGUE_MEMBERS = 12;
const MIN_LEAGUE_MEMBERS = 4;
const HARD_MAX_LEAGUE_MEMBERS = 24;
const DEFAULT_CONSOLATION_BRACKET_NAME = "Redemption Cup";
const SCORING_PRESET_IDS = new Set<ScoringPresetId>([
  "balanced",
  "strength",
  "endurance",
  "casual",
]);
const RESERVED_DISPLAY_NAMES = new Set([
  "leaguemedian",
  "median",
  "system",
  "admin",
  "administrator",
]);
const DEMO_TEAMMATES = [
  { uid: "demo-maya", displayName: "Maya Lin", archetype: "runner" as const, seed: 11 },
  { uid: "demo-liam", displayName: "Liam Brooks", archetype: "sleeper" as const, seed: 22 },
  { uid: "demo-zoe", displayName: "Zoe Carter", archetype: "balanced" as const, seed: 33 },
  { uid: "demo-noah", displayName: "Noah Patel", archetype: "lifter" as const, seed: 44 },
  { uid: "demo-kai", displayName: "Kai Rivera", archetype: "runner" as const, seed: 55 },
];

function getEffectiveMaxMembers(league: LeagueRecord): number {
  const raw = league.maxMembers ?? DEFAULT_MAX_LEAGUE_MEMBERS;
  return Math.max(MIN_LEAGUE_MEMBERS, Math.min(HARD_MAX_LEAGUE_MEMBERS, raw));
}

function parseScoringPreset(raw: unknown): ScoringPresetId {
  if (typeof raw !== "string" || !SCORING_PRESET_IDS.has(raw as ScoringPresetId)) {
    throw new HttpError(
      400,
      "INVALID_PAYLOAD",
      'scoringPreset must be one of "balanced", "strength", "endurance", or "casual".',
    );
  }
  return raw as ScoringPresetId;
}

function sanitizeConsolationBracketName(raw: unknown): string {
  if (typeof raw !== "string" || containsControlChars(raw)) {
    throw new HttpError(
      400,
      "INVALID_PAYLOAD",
      "consolationBracketName must be a clean string between 2 and 48 characters.",
    );
  }
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (normalized.length < 2 || normalized.length > 48) {
    throw new HttpError(
      400,
      "INVALID_PAYLOAD",
      "consolationBracketName must be a clean string between 2 and 48 characters.",
    );
  }
  return normalized;
}

function mergeMemberProfiles(league: LeagueRecord): Record<string, LeagueMemberProfile> {
  const merged: Record<string, LeagueMemberProfile> = {};
  if (league.departedMembers) {
    for (const [uid, dep] of Object.entries(league.departedMembers)) {
      merged[uid] = { uid, displayName: `${dep.displayName} (Departed)` };
    }
  }
  for (const [uid, profile] of Object.entries(league.memberProfiles)) {
    merged[uid] = profile;
  }
  return merged;
}

function resolveMemberWindow(
  league: LeagueRecord,
  userId: string,
  leagueWindow: WeekWindow,
): WeekWindow {
  const pref = league.memberPreferences?.[userId];
  if (!pref || (pref.timeZone === undefined && pref.dayResetHour === undefined)) {
    return leagueWindow;
  }
  return buildMemberWeekWindow(
    leagueWindow,
    pref.timeZone ?? league.timezone,
    pref.dayResetHour ?? 0,
  );
}

function containsControlChars(input: string): boolean {
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code < 32 || code === 127) {
      return true;
    }
  }
  return false;
}

function isReservedDisplayName(name: string): boolean {
  const canonical = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return RESERVED_DISPLAY_NAMES.has(canonical);
}

function sanitizeDisplayName(
  raw: unknown,
  options: { required?: boolean; fallback?: string } = {},
): string {
  const fallbackRaw = options.fallback?.trim().replace(/\s+/g, " ") ?? "Manager";
  const safeFallback =
    fallbackRaw.length >= 2 &&
    !containsControlChars(fallbackRaw) &&
    !isReservedDisplayName(fallbackRaw)
      ? fallbackRaw.slice(0, 40)
      : "Manager";

  if (raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
    if (options.required) {
      throw new HttpError(
        400,
        "INVALID_DISPLAY_NAME",
        "Team display name must be between 2 and 40 characters.",
      );
    }
    return safeFallback;
  }

  if (typeof raw !== "string") {
    throw new HttpError(400, "INVALID_DISPLAY_NAME", "Team display name must be a string.");
  }
  if (containsControlChars(raw)) {
    throw new HttpError(
      400,
      "INVALID_DISPLAY_NAME",
      "Team display name cannot contain control characters.",
    );
  }
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (normalized.length < 2 || normalized.length > 40) {
    throw new HttpError(
      400,
      "INVALID_DISPLAY_NAME",
      "Team display name must be between 2 and 40 characters.",
    );
  }
  if (isReservedDisplayName(normalized)) {
    throw new HttpError(400, "INVALID_DISPLAY_NAME", `"${normalized}" is a reserved league name.`);
  }
  return normalized;
}

function getEffectiveRegularSchedule(league: LeagueRecord): ScheduledWeek[] {
  if (league.lockedSchedule && league.lockedSchedule.length > 0) {
    return league.lockedSchedule;
  }
  if (league.memberUids.length < 2) {
    return [];
  }
  return generateRegularSeasonSchedule({
    memberIds: league.memberUids,
    regularSeasonWeeks: league.regularSeasonWeeks,
    useLeagueMedian: league.useLeagueMedian,
    seed: league.scheduleSeed,
  });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertUserSession(
  auth: RequestAuth,
): asserts auth is Extract<RequestAuth, { kind: "user" }> {
  if (auth.kind !== "user") {
    throw new HttpError(
      403,
      "FORBIDDEN_TOKEN_SCOPE",
      "Personal sync tokens are restricted to metric ingestion.",
    );
  }
}

function decodeSegment(raw: string | undefined, label: string): string {
  if (!raw) {
    throw new HttpError(400, "INVALID_PARAMETER", `Missing ${label}.`);
  }
  try {
    const decoded = decodeURIComponent(raw);
    if (!/^[a-zA-Z0-9_-]+$/.test(decoded)) {
      throw new HttpError(400, "INVALID_PARAMETER", `Invalid ${label}.`);
    }
    return decoded;
  } catch (err) {
    if (err instanceof HttpError) {
      throw err;
    }
    throw new HttpError(400, "INVALID_PARAMETER", `Malformed ${label} encoding.`);
  }
}

const ALLOWED_RULESET_FIELDS = Object.keys(DEFAULT_SCORING_RULESET).filter(
  (k) => k !== "version",
) as (keyof Omit<ScoringRuleset, "version">)[];

function extractRulesetPatch(raw: Record<string, unknown>): Partial<ScoringRuleset> {
  const patch: Record<string, number> = {};
  for (const key of ALLOWED_RULESET_FIELDS) {
    if (Object.hasOwn(raw, key) && raw[key] !== undefined) {
      const val = raw[key];
      if (typeof val !== "number" || !Number.isFinite(val)) {
        throw new HttpError(
          400,
          "INVALID_RULESET",
          `Ruleset field "${key}" must be a finite number.`,
        );
      }
      patch[key] = val;
    }
  }
  return patch as Partial<ScoringRuleset>;
}

async function requireMember(
  store: AppStore,
  leagueId: string,
  userId: string,
): Promise<LeagueRecord> {
  const league = await store.getLeagueById(leagueId);
  if (!league) {
    throw new HttpError(404, "LEAGUE_NOT_FOUND", "League not found.");
  }
  if (!league.memberUids.includes(userId)) {
    throw new HttpError(
      403,
      "FORBIDDEN",
      "Access is restricted to members of this private league.",
    );
  }
  return league;
}

async function requireCommissioner(
  store: AppStore,
  leagueId: string,
  userId: string,
): Promise<LeagueRecord> {
  const league = await requireMember(store, leagueId, userId);
  if (league.commissionerUid !== userId) {
    throw new HttpError(
      403,
      "FORBIDDEN_COMMISSIONER",
      "Only the league commissioner can perform this action.",
    );
  }
  return league;
}

function resolveCurrentWeekNumber(windows: readonly WeekWindow[], nowUtcIso: string): number {
  const nowMs = Date.parse(nowUtcIso);
  for (const w of windows) {
    if (nowMs < Date.parse(w.windowStartUtc)) {
      return Math.max(0, w.weekNumber - 1);
    }
    if (nowMs < Date.parse(w.windowEndUtc)) {
      return w.weekNumber;
    }
  }
  return windows[windows.length - 1]?.weekNumber ?? 0;
}

async function seedDemoWeekDataForLeague(params: {
  store: AppStore;
  league: LeagueRecord;
  windows: readonly WeekWindow[];
  nowUtcIso: string;
}): Promise<number> {
  let recordsWritten = 0;
  const currentWeek = Math.max(1, resolveCurrentWeekNumber(params.windows, params.nowUtcIso));
  const targetWeeks = params.windows.filter((w) => w.weekNumber <= currentWeek).slice(-2);

  for (const week of targetWeeks) {
    for (const teammate of DEMO_TEAMMATES) {
      if (!params.league.memberUids.includes(teammate.uid)) continue;
      const generated = generateDeterministicDemoWeek({
        userId: teammate.uid,
        localDates: week.localDates,
        timeZone: params.league.timezone,
        seed: teammate.seed + week.weekNumber * 7,
        archetype: teammate.archetype,
      });
      for (const snap of generated.snapshots) {
        await params.store.upsertDailySnapshot(snap);
        recordsWritten += 1;
      }
      for (const workout of generated.workouts) {
        await params.store.upsertWorkout(workout);
        recordsWritten += 1;
      }
    }

    // Seed demo metrics for the caller too so an instant Demo League looks alive out of the box.
    const ownerWeek = generateDeterministicDemoWeek({
      userId: params.league.commissionerUid,
      localDates: week.localDates,
      timeZone: params.league.timezone,
      seed: 99 + week.weekNumber * 5,
      archetype: "balanced",
    });
    for (const snap of ownerWeek.snapshots) {
      await params.store.upsertDailySnapshot(snap);
      recordsWritten += 1;
    }
    for (const workout of ownerWeek.workouts) {
      await params.store.upsertWorkout(workout);
      recordsWritten += 1;
    }

    // Seed realistic Ally Flex pick for the commissioner from a guaranteed non-opponent teammate.
    const schedule = getEffectiveRegularSchedule(params.league);
    const weekSchedule = schedule.find((s) => s.weekNumber === week.weekNumber);
    const ownerMatchup = weekSchedule?.matchups.find(
      (m) =>
        m.homeUserId === params.league.commissionerUid ||
        m.awayUserId === params.league.commissionerUid,
    );
    const opponentUid = ownerMatchup
      ? ownerMatchup.homeUserId === params.league.commissionerUid
        ? ownerMatchup.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID
          ? null
          : ownerMatchup.awayUserId
        : ownerMatchup.homeUserId
      : null;

    const ally = params.league.memberUids.find(
      (uid) => uid !== params.league.commissionerUid && uid !== opponentUid,
    );
    if (ally) {
      await params.store.upsertAllyPick({
        pickId: `${params.league.leagueId}_w${week.weekNumber}_${params.league.commissionerUid}`,
        leagueId: params.league.leagueId,
        weekNumber: week.weekNumber,
        pickerId: params.league.commissionerUid,
        targetUserId: ally,
        opponentUserId: opponentUid,
        metricCategory: "sleep",
        memberUids: [...params.league.memberUids],
        lockedAt: week.allyPickLockUtc,
        updatedAt: params.nowUtcIso,
      });
    }
  }

  return recordsWritten;
}

interface LeagueEvaluationContext {
  league: LeagueRecord;
  windows: WeekWindow[];
  rulesets: LeagueRulesetRecord[];
  allyPicks: Awaited<ReturnType<AppStore["listAllyPicksForLeague"]>>;
  snapshots: Awaited<ReturnType<AppStore["listSnapshotsForUsers"]>>;
  workouts: Awaited<ReturnType<AppStore["listWorkoutsForUsers"]>>;
}

async function loadLeagueEvaluationContext(
  store: AppStore,
  league: LeagueRecord,
): Promise<LeagueEvaluationContext> {
  const windows = buildSeasonWeeks({
    seasonStartDate: league.seasonStartDate,
    totalWeeks: league.totalWeeks,
    timeZone: league.timezone,
    statCorrectionHours: league.statCorrectionHours,
  });
  const lastWeekEndLocalDate = windows[windows.length - 1]?.endLocalDate ?? league.seasonStartDate;
  const minLocalDate = addCalendarDays(league.seasonStartDate, -35);
  const maxLocalDate = addCalendarDays(lastWeekEndLocalDate, 2);
  const minStartedAtIso = `${addCalendarDays(minLocalDate, -1)}T00:00:00.000Z`;
  const maxStartedAtIso = `${addCalendarDays(maxLocalDate, 1)}T23:59:59.999Z`;
  const evaluationUids = [
    ...new Set([...league.memberUids, ...Object.keys(league.departedMembers ?? {})]),
  ];

  const [rulesets, allyPicks, snapshots, workouts] = await Promise.all([
    store.listLeagueRulesets(league.leagueId),
    store.listAllyPicksForLeague(league.leagueId),
    store.listSnapshotsForUsers(evaluationUids, { minLocalDate, maxLocalDate }),
    store.listWorkoutsForUsers(evaluationUids, { minStartedAtIso, maxStartedAtIso }),
  ]);
  return { league, windows, rulesets, allyPicks, snapshots, workouts };
}

function getActiveMembersForWeek(league: LeagueRecord, weekNumber: number): string[] {
  const eligibleDeparted = Object.values(league.departedMembers ?? {})
    .filter((dep) => weekNumber < dep.departedFromWeek)
    .map((dep) => dep.uid);
  return [...new Set([...league.memberUids, ...eligibleDeparted])];
}

function evaluateWeekMatchups(params: {
  ctx: LeagueEvaluationContext;
  weekNumber: number;
  nowUtcIso: string;
  trailingTotalsByUser: Map<string, number[]>;
  pairings: readonly { homeUserId: string; awayUserId: string }[];
  callerUid: string;
  redactOtherUsersDaily: boolean;
}) {
  const window = params.ctx.windows.find((w) => w.weekNumber === params.weekNumber);
  if (!window) {
    throw new HttpError(400, "INVALID_WEEK", `Week ${params.weekNumber} is outside this season.`);
  }
  const ruleset =
    resolveRulesetForWeek(params.ctx.rulesets, params.weekNumber)?.ruleset ??
    DEFAULT_SCORING_RULESET;

  const activeWeekMembers = getActiveMembersForWeek(params.ctx.league, params.weekNumber);
  const memberBreakdowns = new Map<string, WeeklyUserScoreBreakdown>();
  for (const uid of activeWeekMembers) {
    const pref = params.ctx.league.memberPreferences?.[uid];
    const baseline = computeTrailingCardioBaseline({
      userId: uid,
      currentWeekStartLocalDate: window.startLocalDate,
      snapshots: params.ctx.snapshots,
      lookbackDays: 28,
      isDemoLeague: params.ctx.league.isDemo,
    });
    const breakdown = scoreUserWeek({
      userId: uid,
      window,
      timeZone: params.ctx.league.timezone,
      memberTimeZone: pref?.timeZone,
      dayResetHour: pref?.dayResetHour,
      snapshots: params.ctx.snapshots,
      workouts: params.ctx.workouts,
      baseline,
      ruleset,
      isDemoLeague: params.ctx.league.isDemo,
    });
    memberBreakdowns.set(uid, breakdown);
  }

  const weekOwnTotals = activeWeekMembers.map(
    (uid) => memberBreakdowns.get(uid)?.ownTotalPoints ?? 0,
  );
  const fallbackIrFloorPoints = roundPoints(computeLeagueMedianScore(weekOwnTotals) * 0.7);

  const isAllyLocked = Date.parse(params.nowUtcIso) >= Date.parse(window.allyPickLockUtc);
  const explicitPickByPicker = new Map<string, AllyPickRecord>();
  const priorPicksByPicker = new Map<string, PriorAllyFlexPickRecord[]>();
  for (const pick of params.ctx.allyPicks) {
    if (pick.weekNumber === params.weekNumber) {
      explicitPickByPicker.set(pick.pickerId, pick);
    } else if (pick.weekNumber < params.weekNumber) {
      const priorList = priorPicksByPicker.get(pick.pickerId) ?? [];
      priorList.push({
        weekNumber: pick.weekNumber,
        targetUserId: pick.targetUserId,
        metricCategory: pick.metricCategory,
      });
      priorPicksByPicker.set(pick.pickerId, priorList);
    }
  }

  const autoRolloverEnabled = params.ctx.league.autoRolloverAllyFlex !== false;

  const resolveEffectiveForSide = (
    userId: string,
    opponentUserId: string | null,
  ): { pick: AllyFlexPick | null; isAutoRolledOver: boolean } => {
    const canView = !params.redactOtherUsersDaily || isAllyLocked || userId === params.callerUid;
    if (!canView) {
      return { pick: null, isAutoRolledOver: false };
    }
    const explicit = explicitPickByPicker.get(userId);
    const explicitAlly: AllyFlexPick | null = explicit
      ? {
          pickerId: explicit.pickerId,
          targetUserId: explicit.targetUserId,
          opponentUserId: explicit.opponentUserId,
          metricCategory: explicit.metricCategory,
        }
      : null;
    return resolveEffectiveAllyPickForWeek({
      pickerId: userId,
      weekNumber: params.weekNumber,
      opponentUserId,
      leagueMemberIds: activeWeekMembers,
      explicitPick: explicitAlly,
      priorPicks: priorPicksByPicker.get(userId) ?? [],
      isWeekLocked: isAllyLocked,
      autoRollover: autoRolloverEnabled,
    });
  };

  const results = params.pairings.map((pairing) => {
    const isAwayMedian = pairing.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID;
    const homeEffective = resolveEffectiveForSide(
      pairing.homeUserId,
      isAwayMedian ? null : pairing.awayUserId,
    );
    const awayEffective = isAwayMedian
      ? { pick: null, isAutoRolledOver: false }
      : resolveEffectiveForSide(pairing.awayUserId, pairing.homeUserId);

    const homeIrUsed =
      params.ctx.league.irUsageByUser[pairing.homeUserId]?.includes(params.weekNumber) ?? false;
    const awayIrUsed =
      !isAwayMedian &&
      (params.ctx.league.irUsageByUser[pairing.awayUserId]?.includes(params.weekNumber) ?? false);

    const rawMatchup = scoreWeeklyMatchup({
      window,
      nowUtcIso: params.nowUtcIso,
      homeUserId: pairing.homeUserId,
      awayUserId: pairing.awayUserId,
      leagueMemberIds: activeWeekMembers,
      memberBreakdowns,
      homeAllyPick: homeEffective.pick,
      homeAllyAutoRolledOver: homeEffective.isAutoRolledOver,
      awayAllyPick: awayEffective.pick,
      awayAllyAutoRolledOver: awayEffective.isAutoRolledOver,
      homeIrTrailingTotals: homeIrUsed
        ? (params.trailingTotalsByUser.get(pairing.homeUserId) ?? [])
        : null,
      awayIrTrailingTotals: awayIrUsed
        ? (params.trailingTotalsByUser.get(pairing.awayUserId) ?? [])
        : null,
      homeIrFallbackFloorPoints: fallbackIrFloorPoints,
      awayIrFallbackFloorPoints: fallbackIrFloorPoints,
      ruleset,
    });

    // Update trailing own-point totals (excluding Ally Flex & IR-protected weeks) for future IR passes.
    if (rawMatchup.status === "final") {
      if (!rawMatchup.home.irPassApplied) {
        const homeList = params.trailingTotalsByUser.get(rawMatchup.home.userId) ?? [];
        homeList.push(rawMatchup.home.ownBreakdown?.ownTotalPoints ?? 0);
        params.trailingTotalsByUser.set(rawMatchup.home.userId, homeList);
      }
      if (!rawMatchup.away.isLeagueMedian && !rawMatchup.away.irPassApplied) {
        const awayList = params.trailingTotalsByUser.get(rawMatchup.away.userId) ?? [];
        awayList.push(rawMatchup.away.ownBreakdown?.ownTotalPoints ?? 0);
        params.trailingTotalsByUser.set(rawMatchup.away.userId, awayList);
      }
    }

    const sanitizeSide = (side: typeof rawMatchup.home) => {
      if (!side.ownBreakdown) return side;
      if (!params.redactOtherUsersDaily || side.userId === params.callerUid) {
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

    return {
      ...rawMatchup,
      home: sanitizeSide(rawMatchup.home),
      away: sanitizeSide(rawMatchup.away),
    };
  });

  return { window, ruleset, results, fallbackIrFloorPoints };
}

function buildLeagueMatchupsAndStandings(params: {
  ctx: LeagueEvaluationContext;
  nowUtcIso: string;
  callerUid: string;
  includeProvisionalInStandings: boolean;
}) {
  if (
    params.ctx.league.memberUids.length < 2 &&
    !(params.ctx.league.lockedSchedule && params.ctx.league.lockedSchedule.length > 0)
  ) {
    return {
      schedulePending: true,
      regularSchedule: [],
      weeklyResults: new Map<number, ReturnType<typeof evaluateWeekMatchups>>(),
      trailingTotalsByUser: new Map<string, number[]>(),
      standings: computeStandings({
        memberIds: params.ctx.league.memberUids,
        completedMatchups: [],
      }),
      playoffBracket: null as PlayoffBracketPlan | null,
    };
  }

  const regularSchedule = getEffectiveRegularSchedule(params.ctx.league);

  const weeklyResults = new Map<number, ReturnType<typeof evaluateWeekMatchups>>();
  const trailingTotalsByUser = new Map<string, number[]>();
  const completedRegularSummaries: FinalizedMatchupSummary[] = [];

  for (const scheduledWeek of regularSchedule) {
    const evaluated = evaluateWeekMatchups({
      ctx: params.ctx,
      weekNumber: scheduledWeek.weekNumber,
      nowUtcIso: params.nowUtcIso,
      trailingTotalsByUser,
      pairings: scheduledWeek.matchups,
      callerUid: params.callerUid,
      redactOtherUsersDaily: true,
    });
    weeklyResults.set(scheduledWeek.weekNumber, evaluated);

    for (const m of evaluated.results) {
      const countsForStandings =
        m.status === "final" || (params.includeProvisionalInStandings && m.status !== "upcoming");
      if (countsForStandings) {
        completedRegularSummaries.push({
          weekNumber: m.weekNumber,
          homeUserId: m.home.userId,
          awayUserId: m.away.userId,
          homePoints: m.home.totalPoints,
          awayPoints: m.away.totalPoints,
          isFinal: true,
        });
      }
    }
  }

  const standings = computeStandings({
    memberIds: params.ctx.league.memberUids,
    completedMatchups: completedRegularSummaries,
  });

  const playoffStartWeek = params.ctx.league.regularSeasonWeeks + 1;
  const playoffSeedMembers = getActiveMembersForWeek(params.ctx.league, playoffStartWeek);
  let playoffBracket: PlayoffBracketPlan | null = null;
  if (
    params.ctx.league.totalWeeks - params.ctx.league.regularSeasonWeeks >= 2 &&
    playoffSeedMembers.length >= 4
  ) {
    const playoffStandings = computeStandings({
      memberIds: playoffSeedMembers,
      completedMatchups: completedRegularSummaries,
    });
    const playoffTeams: 4 | 6 =
      playoffStandings.length >= 8 &&
      params.ctx.league.totalWeeks - params.ctx.league.regularSeasonWeeks >= 3
        ? 6
        : 4;
    playoffBracket = seedPlayoffBracket({
      standings: playoffStandings,
      playoffTeams,
      startWeek: playoffStartWeek,
    });

    const normalizeBracketWeekForDepartures = (
      bracket: PlayoffBracketPlan,
      weekNum: number,
    ): PlayoffBracketPlan => ({
      ...bracket,
      matchups: bracket.matchups.map((pm) => {
        if (pm.weekNumber !== weekNum) return pm;
        const clearedByeUpdate =
          pm.byeUserId !== undefined ? { byeUserId: null as string | null } : {};
        const homeDepWeek =
          pm.homeUserId && pm.homeUserId !== LEAGUE_MEDIAN_OPPONENT_ID
            ? params.ctx.league.departedMembers?.[pm.homeUserId]?.departedFromWeek
            : undefined;
        const awayDepWeek =
          pm.awayUserId && pm.awayUserId !== LEAGUE_MEDIAN_OPPONENT_ID
            ? params.ctx.league.departedMembers?.[pm.awayUserId]?.departedFromWeek
            : undefined;
        const homeDropped = homeDepWeek !== undefined && weekNum >= homeDepWeek;
        const awayDropped = awayDepWeek !== undefined && weekNum >= awayDepWeek;

        const homeIsMedian = pm.homeUserId === LEAGUE_MEDIAN_OPPONENT_ID;
        const awayIsMedian = pm.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID;

        if (!homeDropped && !awayDropped && !homeIsMedian) {
          if (
            pm.homeUserId === null &&
            pm.byeUserId === null &&
            pm.awayUserId &&
            pm.awayUserId !== LEAGUE_MEDIAN_OPPONENT_ID
          ) {
            return {
              ...pm,
              homeUserId: pm.awayUserId,
              homeSeed: pm.awaySeed,
              awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
              awaySeed: null,
            };
          }
          return pm;
        }

        const homeSurviving =
          !homeDropped && !homeIsMedian && pm.homeUserId !== null ? pm.homeUserId : null;
        const awaySurviving =
          !awayDropped && !awayIsMedian && pm.awayUserId !== null ? pm.awayUserId : null;

        if (homeDropped && awayDropped) {
          return {
            ...pm,
            homeUserId: null,
            homeSeed: null,
            awayUserId: null,
            awaySeed: null,
            ...clearedByeUpdate,
          };
        }

        if (homeDropped) {
          if (awaySurviving) {
            return {
              ...pm,
              homeUserId: awaySurviving,
              homeSeed: pm.awaySeed,
              awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
              awaySeed: null,
              ...clearedByeUpdate,
            };
          }
          return {
            ...pm,
            homeUserId: null,
            homeSeed: null,
            ...(awayIsMedian ? { awayUserId: null, awaySeed: null } : {}),
            ...clearedByeUpdate,
          };
        }

        if (awayDropped) {
          if (homeSurviving) {
            return {
              ...pm,
              awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
              awaySeed: null,
            };
          }
          return {
            ...pm,
            ...(homeIsMedian ? { homeUserId: null, homeSeed: null } : {}),
            awayUserId: null,
            awaySeed: null,
          };
        }

        // Neither dropped on this iteration, but LEAGUE_MEDIAN advanced into homeUserId from an earlier round.
        if (homeIsMedian) {
          if (awaySurviving) {
            return {
              ...pm,
              homeUserId: awaySurviving,
              homeSeed: pm.awaySeed,
              awayUserId: LEAGUE_MEDIAN_OPPONENT_ID,
              awaySeed: null,
            };
          }
          if (awayIsMedian) {
            return {
              ...pm,
              homeUserId: null,
              homeSeed: null,
              awayUserId: null,
              awaySeed: null,
            };
          }
        }

        return pm;
      }),
    });

    for (let weekNum = playoffStartWeek; weekNum <= params.ctx.league.totalWeeks; weekNum++) {
      playoffBracket = normalizeBracketWeekForDepartures(playoffBracket, weekNum);
      const roundPairings = playoffBracket.matchups
        .filter((pm) => pm.weekNumber === weekNum && pm.homeUserId && pm.awayUserId)
        .map((pm) => ({
          homeUserId: pm.homeUserId as string,
          awayUserId: pm.awayUserId as string,
        }));

      const evaluatedPlayoff = evaluateWeekMatchups({
        ctx: params.ctx,
        weekNumber: weekNum,
        nowUtcIso: params.nowUtcIso,
        trailingTotalsByUser,
        pairings: roundPairings,
        callerUid: params.callerUid,
        redactOtherUsersDaily: true,
      });
      weeklyResults.set(weekNum, evaluatedPlayoff);

      const finalizedPlayoff: FinalizedMatchupSummary[] = evaluatedPlayoff.results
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

    const consolationName =
      params.ctx.league.consolationBracketName?.trim() || DEFAULT_CONSOLATION_BRACKET_NAME;
    playoffBracket = {
      ...playoffBracket,
      matchups: playoffBracket.matchups.map((pm) => ({
        ...pm,
        label: pm.label.replace(/\bToilet Bowl\b/g, () => consolationName),
      })),
    };
  }

  return {
    schedulePending: false,
    regularSchedule,
    weeklyResults,
    trailingTotalsByUser,
    standings,
    playoffBracket,
  };
}

/**
 * Personal timezone / day-reset changes are frozen once a real league's schedule is locked or
 * Week 1 has started, so a member cannot re-window already-scored days.
 */
function arePersonalPrefsLocked(league: LeagueRecord, nowUtcIso: string): boolean {
  if (league.isDemo) {
    return false;
  }
  if (league.lockedSchedule && league.lockedSchedule.length > 0) {
    return true;
  }
  const windows = buildSeasonWeeks({
    seasonStartDate: league.seasonStartDate,
    totalWeeks: league.totalWeeks,
    timeZone: league.timezone,
    statCorrectionHours: league.statCorrectionHours,
  });
  return resolveCurrentWeekNumber(windows, nowUtcIso) > 0;
}

function profilePrefsPatch(profile: UserProfileRecord | null): {
  timeZone?: string;
  dayResetHour?: number;
} {
  const patch: { timeZone?: string; dayResetHour?: number } = {};
  if (profile?.timeZone) {
    patch.timeZone = profile.timeZone;
  }
  if (typeof profile?.dayResetHour === "number" && profile.dayResetHour > 0) {
    patch.dayResetHour = profile.dayResetHour;
  }
  return patch;
}

function emptyProfile(uid: string): UserProfileRecord {
  return {
    uid,
    teamName: null,
    timeZone: null,
    dayResetHour: null,
    notifications: { ...DEFAULT_NOTIFICATION_PREFS },
    updatedAt: "",
  };
}

/** Strictly validates a partial `notifications` patch: known keys only, boolean values. */
function parseNotificationsPatch(raw: unknown): Partial<UserProfileRecord["notifications"]> {
  if (!isPlainRecord(raw)) {
    throw new HttpError(400, "INVALID_PAYLOAD", "notifications must be an object of booleans.");
  }
  const allowed: readonly string[] = NOTIFICATION_PREF_KEYS;
  const out: Partial<UserProfileRecord["notifications"]> = {};
  const entries = Object.entries(raw);
  if (entries.length === 0) {
    throw new HttpError(400, "INVALID_PAYLOAD", "notifications must set at least one switch.");
  }
  for (const [key, value] of entries) {
    if (!allowed.includes(key) || typeof value !== "boolean") {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        `notifications accepts only boolean ${NOTIFICATION_PREF_KEYS.join(", ")}.`,
      );
    }
    out[key as keyof UserProfileRecord["notifications"]] = value;
  }
  return out;
}

export interface LeagueRouteDeps {
  store: AppStore;
  authVerifier?: AuthVerifier | undefined;
  now: () => Date;
}

export async function handleLeagueRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: LeagueRouteDeps,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const pathname = url.pathname;

  if (pathname === "/api/leagues" && (method === "POST" || method === "GET")) {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    if (method === "GET") {
      const leagues = await deps.store.listLeaguesForUser(auth.uid);
      sendJson(res, 200, { leagues });
      return true;
    }

    const body = await readJsonBody(req);
    if (!isPlainRecord(body)) {
      throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
    }

    const rawName = body.name;
    if (
      typeof rawName !== "string" ||
      containsControlChars(rawName) ||
      rawName.trim().length < 2 ||
      rawName.trim().length > 64
    ) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        "League name must be a clean string between 2 and 64 characters.",
      );
    }

    if (body.timezone !== undefined && typeof body.timezone !== "string") {
      throw new HttpError(400, "INVALID_TIMEZONE", "timezone must be an IANA timezone string.");
    }
    const timezone = typeof body.timezone === "string" ? body.timezone.trim() : "America/New_York";
    if (!isValidTimeZone(timezone)) {
      throw new HttpError(400, "INVALID_TIMEZONE", `Invalid IANA timezone "${timezone}".`);
    }

    if (body.isDemo !== undefined && typeof body.isDemo !== "boolean") {
      throw new HttpError(400, "INVALID_PAYLOAD", "isDemo must be a boolean.");
    }
    const isDemo = body.isDemo === true;
    const nowUtcIso = deps.now().toISOString();
    const todayLocal = getLocalDateInTimeZone(nowUtcIso, timezone);
    const defaultStart = isDemo
      ? addCalendarDays(getMondayOnOrBefore(todayLocal), -7)
      : getMondayOnOrBefore(todayLocal);

    const rawStart = body.seasonStartDate ?? defaultStart;
    if (typeof rawStart !== "string" || !isValidLocalDate(rawStart)) {
      throw new HttpError(400, "INVALID_DATE", "seasonStartDate must be YYYY-MM-DD.");
    }
    const seasonStartDate = getMondayOnOrBefore(rawStart);

    const totalWeeks = body.totalWeeks === undefined ? 16 : body.totalWeeks;
    if (
      typeof totalWeeks !== "number" ||
      !Number.isInteger(totalWeeks) ||
      totalWeeks < 2 ||
      totalWeeks > 26
    ) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        "totalWeeks must be an integer between 2 and 26.",
      );
    }

    const defaultReg =
      totalWeeks >= 6 ? totalWeeks - 3 : totalWeeks >= 4 ? totalWeeks - 2 : totalWeeks;
    const regularSeasonWeeks =
      body.regularSeasonWeeks === undefined ? defaultReg : body.regularSeasonWeeks;
    if (
      typeof regularSeasonWeeks !== "number" ||
      !Number.isInteger(regularSeasonWeeks) ||
      regularSeasonWeeks < 1 ||
      regularSeasonWeeks > totalWeeks
    ) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        `regularSeasonWeeks must be an integer between 1 and ${totalWeeks}.`,
      );
    }
    if (regularSeasonWeeks !== totalWeeks && totalWeeks - regularSeasonWeeks < 2) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        "Playoffs require at least 2 weeks, or set regularSeasonWeeks equal to totalWeeks for no playoffs.",
      );
    }

    const statCorrectionHours =
      body.statCorrectionHours === undefined ? 36 : body.statCorrectionHours;
    if (
      typeof statCorrectionHours !== "number" ||
      !Number.isFinite(statCorrectionHours) ||
      statCorrectionHours < 0 ||
      statCorrectionHours > 168
    ) {
      throw new HttpError(400, "INVALID_PAYLOAD", "statCorrectionHours must be between 0 and 168.");
    }

    const irPassesPerSeason = body.irPassesPerSeason === undefined ? 1 : body.irPassesPerSeason;
    if (
      typeof irPassesPerSeason !== "number" ||
      !Number.isInteger(irPassesPerSeason) ||
      irPassesPerSeason < 0 ||
      irPassesPerSeason > 4
    ) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        "irPassesPerSeason must be an integer between 0 and 4.",
      );
    }

    if (body.useLeagueMedian !== undefined && typeof body.useLeagueMedian !== "boolean") {
      throw new HttpError(400, "INVALID_PAYLOAD", "useLeagueMedian must be a boolean.");
    }
    const useLeagueMedian = body.useLeagueMedian !== false;
    const creatorProfile = await deps.store.getUserProfile(auth.uid);
    const rawDisplayName = sanitizeDisplayName(body.displayName, {
      fallback: creatorProfile?.teamName ?? auth.displayName ?? "Commissioner",
    });

    const scoringPreset: ScoringPresetId =
      body.scoringPreset !== undefined ? parseScoringPreset(body.scoringPreset) : "balanced";

    const maxMembersRaw =
      body.maxMembers === undefined ? DEFAULT_MAX_LEAGUE_MEMBERS : body.maxMembers;
    if (
      typeof maxMembersRaw !== "number" ||
      !Number.isInteger(maxMembersRaw) ||
      maxMembersRaw < MIN_LEAGUE_MEMBERS ||
      maxMembersRaw > HARD_MAX_LEAGUE_MEMBERS
    ) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        `maxMembers must be an integer between ${MIN_LEAGUE_MEMBERS} and ${HARD_MAX_LEAGUE_MEMBERS}.`,
      );
    }
    const maxMembers = maxMembersRaw;
    if (isDemo && maxMembers < 1 + DEMO_TEAMMATES.length) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        `Demo leagues require maxMembers >= ${1 + DEMO_TEAMMATES.length}.`,
      );
    }

    const consolationBracketName =
      body.consolationBracketName !== undefined
        ? sanitizeConsolationBracketName(body.consolationBracketName)
        : DEFAULT_CONSOLATION_BRACKET_NAME;

    if (body.autoRolloverAllyFlex !== undefined && typeof body.autoRolloverAllyFlex !== "boolean") {
      throw new HttpError(400, "INVALID_PAYLOAD", "autoRolloverAllyFlex must be a boolean.");
    }
    const autoRolloverAllyFlex = body.autoRolloverAllyFlex !== false;

    const presetBaseRuleset = SCORING_PRESETS[scoringPreset].ruleset;
    let initialRuleset: ScoringRuleset = { ...presetBaseRuleset, version: 1 };
    if (body.ruleset !== undefined) {
      if (!isPlainRecord(body.ruleset)) {
        throw new HttpError(400, "INVALID_PAYLOAD", "ruleset must be an object.");
      }
      initialRuleset = {
        ...presetBaseRuleset,
        ...extractRulesetPatch(body.ruleset),
        version: 1,
      };
      try {
        validateScoringRuleset(initialRuleset);
      } catch (err) {
        throw new HttpError(
          400,
          "INVALID_RULESET",
          err instanceof Error ? err.message : "Invalid ruleset configuration.",
        );
      }
    }

    if (!isDemo) {
      const syncVerification = await computeUserSyncVerification(deps.store, auth.uid);
      if (!syncVerification.verified) {
        throw new HttpError(
          403,
          "SYNC_VERIFICATION_REQUIRED",
          "Verify your fitness data sync before creating a league.",
        );
      }
    }

    const leagueId = `lg_${randomUUID()}`;
    const memberUids = [auth.uid];
    const memberProfiles: Record<string, { uid: string; displayName: string }> = {
      [auth.uid]: { uid: auth.uid, displayName: rawDisplayName },
    };

    if (isDemo) {
      for (const teammate of DEMO_TEAMMATES) {
        if (!memberUids.includes(teammate.uid)) {
          memberUids.push(teammate.uid);
          memberProfiles[teammate.uid] = {
            uid: teammate.uid,
            displayName: teammate.displayName,
          };
        }
      }
    }

    const creatorPrefs = profilePrefsPatch(creatorProfile);
    const league: LeagueRecord = {
      leagueId,
      name: rawName.trim(),
      commissionerUid: auth.uid,
      memberUids,
      memberProfiles,
      ...(Object.keys(creatorPrefs).length > 0
        ? { memberPreferences: { [auth.uid]: creatorPrefs } }
        : {}),
      isDemo,
      timezone,
      seasonStartDate,
      totalWeeks,
      regularSeasonWeeks,
      statCorrectionHours,
      activeRulesetVersion: 1,
      useLeagueMedian,
      irPassesPerSeason,
      irUsageByUser: {},
      scheduleSeed: Math.floor(randomBytes(2).readUInt16BE(0)) + 1,
      scoringPreset,
      maxMembers,
      consolationBracketName,
      autoRolloverAllyFlex,
      createdAt: nowUtcIso,
      updatedAt: nowUtcIso,
    };

    const initialRulesetRecord: LeagueRulesetRecord = {
      rulesetId: `${leagueId}_v1`,
      leagueId,
      version: 1,
      effectiveFromWeek: 1,
      memberUids: [...memberUids],
      ruleset: initialRuleset,
      createdByUid: auth.uid,
      createdAt: nowUtcIso,
    };

    await deps.store.createLeagueWithRuleset(league, initialRulesetRecord);

    const windows = buildSeasonWeeks({
      seasonStartDate,
      totalWeeks,
      timeZone: timezone,
      statCorrectionHours,
    });

    if (isDemo) {
      await seedDemoWeekDataForLeague({
        store: deps.store,
        league,
        windows,
        nowUtcIso,
      });
    }

    const schedule = getEffectiveRegularSchedule(league);

    sendJson(res, 201, {
      league,
      activeRuleset: initialRulesetRecord,
      weeks: windows,
      schedule,
    });
    return true;
  }

  if (pathname === "/api/leagues/invites/preview" && method === "POST") {
    const body = await readJsonBody(req);
    if (!isPlainRecord(body) || typeof body.inviteCode !== "string" || !body.inviteCode.trim()) {
      throw new HttpError(400, "INVALID_PAYLOAD", "inviteCode is required.");
    }

    const tokenHash = hashSecretToken(body.inviteCode.trim());
    const found = await deps.store.getInvitePreviewByTokenHash(tokenHash);
    if (!found) {
      sendJson(res, 200, {
        valid: false,
        status: "INVITE_INVALID",
        message: "Invite code is invalid or expired.",
      });
      return true;
    }

    const { invite, league } = found;
    const nowUtcIso = deps.now().toISOString();
    if (invite.revokedAt !== undefined) {
      sendJson(res, 200, {
        valid: false,
        status: "INVITE_REVOKED",
        message: "Invite link has been revoked.",
      });
      return true;
    }
    if (Date.parse(nowUtcIso) >= Date.parse(invite.expiresAt)) {
      sendJson(res, 200, {
        valid: false,
        status: "INVITE_EXPIRED",
        message: "Invite link has expired.",
      });
      return true;
    }
    if (league.lockedSchedule && league.lockedSchedule.length > 0) {
      sendJson(res, 200, {
        valid: false,
        status: "SCHEDULE_LOCKED",
        message: "This league's roster and schedule are already locked.",
      });
      return true;
    }
    if (invite.usedCount >= invite.maxUses) {
      sendJson(res, 200, {
        valid: false,
        status: "INVITE_EXHAUSTED",
        message: "Invite link has reached its maximum uses.",
      });
      return true;
    }
    const maxMembers = getEffectiveMaxMembers(league);
    if (league.memberUids.length >= maxMembers) {
      sendJson(res, 200, {
        valid: false,
        status: "LEAGUE_FULL",
        message: `This league already has the maximum of ${maxMembers} members.`,
      });
      return true;
    }

    sendJson(res, 200, {
      valid: true,
      status: "VALID",
      leagueName: league.name,
      commissionerName:
        league.memberProfiles[league.commissionerUid]?.displayName ?? "Commissioner",
      memberCount: league.memberUids.length,
      maxMembers,
      seasonStartDate: league.seasonStartDate,
      timezone: league.timezone,
      totalWeeks: league.totalWeeks,
      regularSeasonWeeks: league.regularSeasonWeeks,
      isDemo: league.isDemo,
    });
    return true;
  }

  if (pathname === "/api/leagues/join" && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const body = await readJsonBody(req);
    if (!isPlainRecord(body) || typeof body.inviteCode !== "string" || !body.inviteCode.trim()) {
      throw new HttpError(400, "INVALID_PAYLOAD", "inviteCode is required.");
    }
    const joinerProfile = await deps.store.getUserProfile(auth.uid);
    const displayName = sanitizeDisplayName(body.displayName, {
      fallback: joinerProfile?.teamName ?? auth.displayName ?? "Manager",
    });

    const tokenHash = hashSecretToken(body.inviteCode.trim());
    const preview = await deps.store.getInvitePreviewByTokenHash(tokenHash);
    if (preview && !preview.invite.revokedAt && preview.league.memberUids.includes(auth.uid)) {
      sendJson(res, 200, {
        ok: true,
        alreadyMember: true,
        league: preview.league,
      });
      return true;
    }

    const syncStatus = await computeUserSyncVerification(deps.store, auth.uid);
    if (!syncStatus.verified) {
      throw new HttpError(
        403,
        "SYNC_VERIFICATION_REQUIRED",
        "Verify your wearable or fitness data sync before joining a league.",
      );
    }

    const outcome = await deps.store.joinLeagueWithInvite({
      tokenHash,
      userId: auth.uid,
      displayName,
      nowUtcIso: deps.now().toISOString(),
      maxMembers: DEFAULT_MAX_LEAGUE_MEMBERS,
    });

    if (!outcome.ok) {
      const status =
        outcome.code === "INVITE_INVALID" || outcome.code === "LEAGUE_NOT_FOUND"
          ? 404
          : outcome.code === "INVITE_REVOKED" || outcome.code === "INVITE_EXPIRED"
            ? 410
            : 409;
      throw new HttpError(status, outcome.code, outcome.message);
    }

    let joinedLeague = outcome.league;
    const joinerPrefs = profilePrefsPatch(joinerProfile);
    const joinNowIso = deps.now().toISOString();
    if (
      !outcome.alreadyMember &&
      Object.keys(joinerPrefs).length > 0 &&
      !arePersonalPrefsLocked(joinedLeague, joinNowIso)
    ) {
      joinedLeague =
        (await deps.store.updateMemberPreferences(
          joinedLeague.leagueId,
          auth.uid,
          joinerPrefs,
          joinNowIso,
        )) ?? joinedLeague;
    }

    sendJson(res, 200, {
      ok: true,
      alreadyMember: outcome.alreadyMember,
      league: joinedLeague,
    });
    return true;
  }

  if (pathname === "/api/me/profile" && (method === "GET" || method === "PATCH")) {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const stored = await deps.store.getUserProfile(auth.uid);
    if (method === "GET") {
      sendJson(res, 200, { profile: stored ?? emptyProfile(auth.uid) });
      return true;
    }

    const body = await readJsonBody(req);
    if (!isPlainRecord(body)) {
      throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
    }

    const next: UserProfileRecord = { ...(stored ?? emptyProfile(auth.uid)) };
    let teamNameChanged = false;
    let prefsChanged = false;
    let notificationsChanged = false;

    if (body.teamName !== undefined) {
      next.teamName = sanitizeDisplayName(body.teamName, { required: true });
      teamNameChanged = true;
    }
    if (body.timeZone !== undefined) {
      if (body.timeZone === null || body.timeZone === "") {
        next.timeZone = null;
      } else if (typeof body.timeZone !== "string" || !isValidTimeZone(body.timeZone.trim())) {
        throw new HttpError(
          400,
          "INVALID_TIMEZONE",
          "timeZone must be a valid IANA timezone or null.",
        );
      } else {
        next.timeZone = body.timeZone.trim();
      }
      prefsChanged = true;
    }
    if (body.dayResetHour !== undefined) {
      if (body.dayResetHour === null) {
        next.dayResetHour = null;
      } else if (
        typeof body.dayResetHour !== "number" ||
        !Number.isInteger(body.dayResetHour) ||
        body.dayResetHour < 0 ||
        body.dayResetHour > 12
      ) {
        throw new HttpError(
          400,
          "INVALID_PAYLOAD",
          "dayResetHour must be an integer between 0 and 12 (or null to clear).",
        );
      } else {
        next.dayResetHour = body.dayResetHour;
      }
      prefsChanged = true;
    }
    if (body.notifications !== undefined) {
      next.notifications = {
        ...next.notifications,
        ...parseNotificationsPatch(body.notifications),
      };
      notificationsChanged = true;
    }
    if (!teamNameChanged && !prefsChanged && !notificationsChanged) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        "Provide teamName, timeZone, dayResetHour, or notifications to update.",
      );
    }

    const nowUtcIso = deps.now().toISOString();
    next.updatedAt = nowUtcIso;
    await deps.store.upsertUserProfile(next);

    // Notification switches are account-only: they never touch league member records.
    const leagues =
      teamNameChanged || prefsChanged ? await deps.store.listLeaguesForUser(auth.uid) : [];
    const lockedLeagueIds: string[] = [];
    for (const league of leagues) {
      const patch: {
        displayName?: string;
        timeZone?: string | null;
        dayResetHour?: number | null;
      } = {};
      if (teamNameChanged && next.teamName) {
        patch.displayName = next.teamName;
      }
      if (prefsChanged) {
        if (arePersonalPrefsLocked(league, nowUtcIso)) {
          lockedLeagueIds.push(league.leagueId);
        } else {
          patch.timeZone = next.timeZone;
          patch.dayResetHour = next.dayResetHour;
        }
      }
      if (Object.keys(patch).length > 0) {
        await deps.store.updateMemberPreferences(league.leagueId, auth.uid, patch, nowUtcIso);
      }
    }

    sendJson(res, 200, {
      profile: next,
      leaguesUpdated: leagues.length,
      lockedLeagueIds,
    });
    return true;
  }

  const memberSelfMatch = /^\/api\/leagues\/([^/]+)\/members\/me$/.exec(pathname);
  if (memberSelfMatch && method === "PATCH") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(memberSelfMatch[1], "leagueId");
    const league = await requireMember(deps.store, leagueId, auth.uid);

    const body = await readJsonBody(req);
    if (!isPlainRecord(body)) {
      throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
    }

    const patch: {
      displayName?: string;
      timeZone?: string | null;
      dayResetHour?: number | null;
    } = {};

    if (body.displayName !== undefined) {
      patch.displayName = sanitizeDisplayName(body.displayName, { required: true });
    }
    if (body.timeZone !== undefined) {
      if (body.timeZone === null) {
        patch.timeZone = null;
      } else if (typeof body.timeZone !== "string" || !isValidTimeZone(body.timeZone.trim())) {
        throw new HttpError(
          400,
          "INVALID_TIMEZONE",
          "timeZone must be a valid IANA timezone or null.",
        );
      } else {
        patch.timeZone = body.timeZone.trim();
      }
    }
    if (body.dayResetHour !== undefined) {
      if (body.dayResetHour === null) {
        patch.dayResetHour = null;
      } else if (
        typeof body.dayResetHour !== "number" ||
        !Number.isInteger(body.dayResetHour) ||
        body.dayResetHour < 0 ||
        body.dayResetHour > 12
      ) {
        throw new HttpError(
          400,
          "INVALID_PAYLOAD",
          "dayResetHour must be an integer between 0 and 12 (or null to clear).",
        );
      } else {
        patch.dayResetHour = body.dayResetHour;
      }
    }

    if (
      patch.displayName === undefined &&
      patch.timeZone === undefined &&
      patch.dayResetHour === undefined
    ) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        "Provide displayName, timeZone, or dayResetHour to update.",
      );
    }

    const nowUtcIso = deps.now().toISOString();
    if (patch.timeZone !== undefined || patch.dayResetHour !== undefined) {
      const windows = buildSeasonWeeks({
        seasonStartDate: league.seasonStartDate,
        totalWeeks: league.totalWeeks,
        timeZone: league.timezone,
        statCorrectionHours: league.statCorrectionHours,
      });
      const currentWeekNumber = resolveCurrentWeekNumber(windows, nowUtcIso);
      if (!league.isDemo && (Boolean(league.lockedSchedule?.length) || currentWeekNumber > 0)) {
        throw new HttpError(
          409,
          "SEASON_ALREADY_STARTED",
          "Personal timezone and shift reset hour can only be changed before the season starts and before the schedule is locked.",
        );
      }
    }

    const updated = await deps.store.updateMemberPreferences(leagueId, auth.uid, patch, nowUtcIso);
    if (!updated) {
      throw new HttpError(404, "LEAGUE_NOT_FOUND", "League membership not found.");
    }

    sendJson(res, 200, {
      league: updated,
      profile: updated.memberProfiles[auth.uid] ?? {
        uid: auth.uid,
        displayName: patch.displayName ?? "Manager",
      },
      preferences: updated.memberPreferences?.[auth.uid] ?? null,
    });
    return true;
  }

  const dropMemberMatch = /^\/api\/leagues\/([^/]+)\/members\/([^/]+)\/drop$/.exec(pathname);
  if (dropMemberMatch && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(dropMemberMatch[1], "leagueId");
    const targetUid = decodeSegment(dropMemberMatch[2], "userId");
    const league = await requireCommissioner(deps.store, leagueId, auth.uid);

    if (targetUid === league.commissionerUid) {
      throw new HttpError(
        409,
        "COMMISSIONER_CANNOT_BE_DROPPED",
        "League commissioners cannot be dropped mid-season.",
      );
    }
    if (!league.memberUids.includes(targetUid)) {
      throw new HttpError(404, "MEMBER_NOT_FOUND", "Member is not active in this league.");
    }

    const body = await readJsonBody(req, { allowEmpty: true });
    let explicitFromWeek: number | undefined;
    let reason: string | undefined;
    if (body !== undefined) {
      if (!isPlainRecord(body)) {
        throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
      }
      if (body.fromWeekNumber !== undefined) {
        if (
          typeof body.fromWeekNumber !== "number" ||
          !Number.isInteger(body.fromWeekNumber) ||
          body.fromWeekNumber < 1 ||
          body.fromWeekNumber > league.totalWeeks
        ) {
          throw new HttpError(
            400,
            "INVALID_WEEK",
            `fromWeekNumber must be an integer between 1 and ${league.totalWeeks}.`,
          );
        }
        explicitFromWeek = body.fromWeekNumber;
      }
      if (body.reason !== undefined) {
        if (
          typeof body.reason !== "string" ||
          containsControlChars(body.reason) ||
          body.reason.trim().length === 0 ||
          body.reason.trim().length > 120
        ) {
          throw new HttpError(
            400,
            "INVALID_PAYLOAD",
            "reason must be a clean string up to 120 characters.",
          );
        }
        reason = body.reason.trim();
      }
    }

    const nowUtcIso = deps.now().toISOString();
    const windows = buildSeasonWeeks({
      seasonStartDate: league.seasonStartDate,
      totalWeeks: league.totalWeeks,
      timeZone: league.timezone,
      statCorrectionHours: league.statCorrectionHours,
    });
    const currentWeekNumber = resolveCurrentWeekNumber(windows, nowUtcIso);

    if (
      !league.isDemo &&
      !league.lockedSchedule?.length &&
      currentWeekNumber === 0 &&
      explicitFromWeek === undefined
    ) {
      const removed = await deps.store.removeMemberFromLeague(
        league.leagueId,
        targetUid,
        nowUtcIso,
      );
      if (!removed) {
        throw new HttpError(404, "MEMBER_NOT_FOUND", "Member is not active in this league.");
      }
      sendJson(res, 200, {
        ok: true,
        droppedUid: targetUid,
        preSeasonRemoved: true,
        league: removed,
        schedule: getEffectiveRegularSchedule(removed),
      });
      return true;
    }

    const firstOpenWindow = windows.find((w) => {
      const st = getMatchupWindowStatus(w, nowUtcIso);
      return st === "live" || st === "upcoming";
    });
    const fromWeekNumber = explicitFromWeek ?? firstOpenWindow?.weekNumber ?? league.totalWeeks + 1;

    if (explicitFromWeek !== undefined) {
      const targetWindow = windows.find((w) => w.weekNumber === explicitFromWeek);
      const targetStatus = targetWindow ? getMatchupWindowStatus(targetWindow, nowUtcIso) : null;
      if (!targetStatus || targetStatus === "final") {
        throw new HttpError(
          409,
          "CANNOT_DROP_IN_FINALIZED_WEEK",
          `Cannot retroactively remove a member from finalized Week ${explicitFromWeek}.`,
        );
      }
      if (targetStatus === "correcting") {
        throw new HttpError(
          409,
          "CANNOT_DROP_IN_CLOSED_WEEK",
          `Cannot drop a member from closed Week ${explicitFromWeek} during the stat-correction window.`,
        );
      }
    }

    const updated = await deps.store.dropMemberMidSeason({
      leagueId: league.leagueId,
      userId: targetUid,
      departedFromWeek: fromWeekNumber,
      ...(reason ? { reason } : {}),
      updatedAtIso: nowUtcIso,
    });
    if (!updated) {
      throw new HttpError(404, "MEMBER_NOT_FOUND", "Member is not active in this league.");
    }

    sendJson(res, 200, {
      ok: true,
      droppedUid: targetUid,
      preSeasonRemoved: false,
      fromWeekNumber,
      league: updated,
      schedule: getEffectiveRegularSchedule(updated),
    });
    return true;
  }

  const lockScheduleMatch = /^\/api\/leagues\/([^/]+)\/lock-schedule$/.exec(pathname);
  if (lockScheduleMatch && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(lockScheduleMatch[1], "leagueId");
    const league = await requireCommissioner(deps.store, leagueId, auth.uid);
    if (league.isDemo) {
      throw new HttpError(
        409,
        "DEMO_SCHEDULE_DYNAMIC",
        "Demo sandlot leagues keep rosters and schedules flexible so new visitors can join.",
      );
    }
    if (league.memberUids.length < 2) {
      throw new HttpError(
        409,
        "NEED_MORE_MEMBERS",
        "At least 2 managers are required before locking the season schedule.",
      );
    }

    const updated = await deps.store.lockLeagueSchedule(league.leagueId, deps.now().toISOString());
    if (!updated) {
      throw new HttpError(404, "LEAGUE_NOT_FOUND", "League not found.");
    }

    sendJson(res, 200, {
      league: updated,
      schedule: updated.lockedSchedule ?? getEffectiveRegularSchedule(updated),
    });
    return true;
  }

  const leaveLeagueMatch = /^\/api\/leagues\/([^/]+)\/leave$/.exec(pathname);
  if (leaveLeagueMatch && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(leaveLeagueMatch[1], "leagueId");
    const league = await requireMember(deps.store, leagueId, auth.uid);

    if (league.commissionerUid === auth.uid && league.memberUids.length > 1) {
      throw new HttpError(
        409,
        "COMMISSIONER_CANNOT_LEAVE",
        "Commissioners cannot leave a league while other managers are enrolled.",
      );
    }

    const nowUtcIso = deps.now().toISOString();
    const windows = buildSeasonWeeks({
      seasonStartDate: league.seasonStartDate,
      totalWeeks: league.totalWeeks,
      timeZone: league.timezone,
      statCorrectionHours: league.statCorrectionHours,
    });
    const currentWeekNumber = resolveCurrentWeekNumber(windows, nowUtcIso);
    if (
      league.memberUids.length > 1 &&
      (Boolean(league.lockedSchedule?.length) || (currentWeekNumber > 0 && !league.isDemo))
    ) {
      throw new HttpError(
        409,
        "SEASON_ALREADY_STARTED",
        "Cannot leave a league once the season or schedule has started.",
      );
    }

    if (league.memberUids.length <= 1) {
      await deps.store.deleteLeague(league.leagueId);
    } else {
      await deps.store.removeMemberFromLeague(league.leagueId, auth.uid, nowUtcIso);
    }

    sendJson(res, 200, { ok: true, leagueId: league.leagueId });
    return true;
  }

  const singleLeagueMatch = /^\/api\/leagues\/([^/]+)$/.exec(pathname);
  if (singleLeagueMatch && (method === "GET" || method === "PATCH" || method === "DELETE")) {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(singleLeagueMatch[1], "leagueId");

    if (method === "GET") {
      const league = await requireMember(deps.store, leagueId, auth.uid);
      const rulesets = await deps.store.listLeagueRulesets(league.leagueId);
      const windows = buildSeasonWeeks({
        seasonStartDate: league.seasonStartDate,
        totalWeeks: league.totalWeeks,
        timeZone: league.timezone,
        statCorrectionHours: league.statCorrectionHours,
      });
      const nowUtcIso = deps.now().toISOString();
      const currentWeekNumber = resolveCurrentWeekNumber(windows, nowUtcIso);
      const schedule = getEffectiveRegularSchedule(league);

      sendJson(res, 200, {
        league,
        rulesets,
        currentWeekNumber,
        weeks: windows,
        schedule,
      });
      return true;
    }

    const league = await requireCommissioner(deps.store, leagueId, auth.uid);
    const nowUtcIso = deps.now().toISOString();
    const existingWindows = buildSeasonWeeks({
      seasonStartDate: league.seasonStartDate,
      totalWeeks: league.totalWeeks,
      timeZone: league.timezone,
      statCorrectionHours: league.statCorrectionHours,
    });
    const currentWeekNumber = resolveCurrentWeekNumber(existingWindows, nowUtcIso);

    if (method === "DELETE") {
      const canDelete =
        (!league.lockedSchedule?.length && currentWeekNumber === 0) ||
        league.memberUids.length <= 1 ||
        league.isDemo;
      if (!canDelete) {
        throw new HttpError(
          409,
          "SEASON_ALREADY_STARTED",
          "Cannot delete an active multi-member league once the season or schedule has started.",
        );
      }
      await deps.store.deleteLeague(league.leagueId);
      sendJson(res, 200, { ok: true, deleted: true, leagueId: league.leagueId });
      return true;
    }

    const body = await readJsonBody(req);
    if (!isPlainRecord(body)) {
      throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
    }

    const patch: LeagueSettingsPatch = {};
    if (body.name !== undefined) {
      if (
        typeof body.name !== "string" ||
        containsControlChars(body.name) ||
        body.name.trim().length < 2 ||
        body.name.trim().length > 64
      ) {
        throw new HttpError(
          400,
          "INVALID_PAYLOAD",
          "League name must be a clean string between 2 and 64 characters.",
        );
      }
      patch.name = body.name.trim();
    }

    const touchesSeasonSettings =
      body.timezone !== undefined ||
      body.seasonStartDate !== undefined ||
      body.totalWeeks !== undefined ||
      body.regularSeasonWeeks !== undefined ||
      body.statCorrectionHours !== undefined ||
      body.irPassesPerSeason !== undefined ||
      body.useLeagueMedian !== undefined;

    if (
      touchesSeasonSettings &&
      (Boolean(league.lockedSchedule?.length) || currentWeekNumber > 0)
    ) {
      throw new HttpError(
        409,
        "SEASON_ALREADY_STARTED",
        "Season dates and schedule settings can only be changed before the season starts and before the schedule is locked.",
      );
    }

    if (body.timezone !== undefined) {
      if (typeof body.timezone !== "string" || !isValidTimeZone(body.timezone.trim())) {
        throw new HttpError(400, "INVALID_TIMEZONE", "Invalid IANA timezone.");
      }
      patch.timezone = body.timezone.trim();
    }
    if (body.seasonStartDate !== undefined) {
      if (typeof body.seasonStartDate !== "string" || !isValidLocalDate(body.seasonStartDate)) {
        throw new HttpError(400, "INVALID_DATE", "seasonStartDate must be YYYY-MM-DD.");
      }
      patch.seasonStartDate = getMondayOnOrBefore(body.seasonStartDate);
    }
    if (body.totalWeeks !== undefined) {
      if (
        typeof body.totalWeeks !== "number" ||
        !Number.isInteger(body.totalWeeks) ||
        body.totalWeeks < 2 ||
        body.totalWeeks > 26
      ) {
        throw new HttpError(
          400,
          "INVALID_PAYLOAD",
          "totalWeeks must be an integer between 2 and 26.",
        );
      }
      patch.totalWeeks = body.totalWeeks;
    }
    if (body.regularSeasonWeeks !== undefined) {
      if (
        typeof body.regularSeasonWeeks !== "number" ||
        !Number.isInteger(body.regularSeasonWeeks)
      ) {
        throw new HttpError(400, "INVALID_PAYLOAD", "regularSeasonWeeks must be an integer.");
      }
      patch.regularSeasonWeeks = body.regularSeasonWeeks;
    }
    if (body.statCorrectionHours !== undefined) {
      if (
        typeof body.statCorrectionHours !== "number" ||
        !Number.isFinite(body.statCorrectionHours) ||
        body.statCorrectionHours < 0 ||
        body.statCorrectionHours > 168
      ) {
        throw new HttpError(
          400,
          "INVALID_PAYLOAD",
          "statCorrectionHours must be between 0 and 168.",
        );
      }
      patch.statCorrectionHours = body.statCorrectionHours;
    }
    if (body.irPassesPerSeason !== undefined) {
      if (
        typeof body.irPassesPerSeason !== "number" ||
        !Number.isInteger(body.irPassesPerSeason) ||
        body.irPassesPerSeason < 0 ||
        body.irPassesPerSeason > 4
      ) {
        throw new HttpError(
          400,
          "INVALID_PAYLOAD",
          "irPassesPerSeason must be an integer between 0 and 4.",
        );
      }
      const maxUsedIr = Object.values(league.irUsageByUser).reduce(
        (max, wks) => Math.max(max, wks.length),
        0,
      );
      if (body.irPassesPerSeason < maxUsedIr) {
        throw new HttpError(
          400,
          "INVALID_PAYLOAD",
          `irPassesPerSeason cannot be lower than already-used IR passes (${maxUsedIr}).`,
        );
      }
      patch.irPassesPerSeason = body.irPassesPerSeason;
    }
    if (body.useLeagueMedian !== undefined) {
      if (typeof body.useLeagueMedian !== "boolean") {
        throw new HttpError(400, "INVALID_PAYLOAD", "useLeagueMedian must be a boolean.");
      }
      patch.useLeagueMedian = body.useLeagueMedian;
    }
    if (body.maxMembers !== undefined) {
      if (
        typeof body.maxMembers !== "number" ||
        !Number.isInteger(body.maxMembers) ||
        body.maxMembers < MIN_LEAGUE_MEMBERS ||
        body.maxMembers > HARD_MAX_LEAGUE_MEMBERS
      ) {
        throw new HttpError(
          400,
          "INVALID_PAYLOAD",
          `maxMembers must be an integer between ${MIN_LEAGUE_MEMBERS} and ${HARD_MAX_LEAGUE_MEMBERS}.`,
        );
      }
      if (body.maxMembers < league.memberUids.length) {
        throw new HttpError(
          409,
          "LEAGUE_HAS_MORE_MEMBERS",
          `Cannot set maxMembers (${body.maxMembers}) below current active member count (${league.memberUids.length}).`,
        );
      }
      patch.maxMembers = body.maxMembers;
    }
    if (body.consolationBracketName !== undefined) {
      patch.consolationBracketName = sanitizeConsolationBracketName(body.consolationBracketName);
    }
    if (body.autoRolloverAllyFlex !== undefined) {
      if (typeof body.autoRolloverAllyFlex !== "boolean") {
        throw new HttpError(400, "INVALID_PAYLOAD", "autoRolloverAllyFlex must be a boolean.");
      }
      patch.autoRolloverAllyFlex = body.autoRolloverAllyFlex;
    }

    if (Object.keys(patch).length === 0) {
      throw new HttpError(400, "INVALID_PAYLOAD", "Provide at least one field to update.");
    }

    const nextTotal = patch.totalWeeks ?? league.totalWeeks;
    const nextReg = patch.regularSeasonWeeks ?? league.regularSeasonWeeks;
    if (nextReg < 1 || nextReg > nextTotal) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        `regularSeasonWeeks must be an integer between 1 and ${nextTotal}.`,
      );
    }
    if (nextReg !== nextTotal && nextTotal - nextReg < 2) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        "Playoffs require at least 2 weeks, or set regularSeasonWeeks equal to totalWeeks for no playoffs.",
      );
    }

    const updated = await deps.store.updateLeagueSettings(league.leagueId, patch, nowUtcIso);
    if (!updated) {
      throw new HttpError(404, "LEAGUE_NOT_FOUND", "League not found.");
    }

    const weeks = buildSeasonWeeks({
      seasonStartDate: updated.seasonStartDate,
      totalWeeks: updated.totalWeeks,
      timeZone: updated.timezone,
      statCorrectionHours: updated.statCorrectionHours,
    });
    sendJson(res, 200, {
      league: updated,
      weeks,
      schedule: getEffectiveRegularSchedule(updated),
    });
    return true;
  }

  const invitesCollectionMatch = /^\/api\/leagues\/([^/]+)\/invites$/.exec(pathname);
  if (invitesCollectionMatch && (method === "POST" || method === "GET")) {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(invitesCollectionMatch[1], "leagueId");
    const league = await requireCommissioner(deps.store, leagueId, auth.uid);

    if (method === "GET") {
      const records = await deps.store.listLeagueInvites(league.leagueId);
      sendJson(res, 200, {
        invites: records.map((r) => ({
          inviteId: r.inviteId,
          leagueId: r.leagueId,
          createdByUid: r.createdByUid,
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
          maxUses: r.maxUses,
          usedCount: r.usedCount,
          revokedAt: r.revokedAt ?? null,
        })),
      });
      return true;
    }

    const body = await readJsonBody(req, { allowEmpty: true });
    let maxUses = 10;
    let expiresInHours = 168;
    if (body !== undefined) {
      if (!isPlainRecord(body)) {
        throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
      }
      if (body.maxUses !== undefined) {
        if (
          typeof body.maxUses !== "number" ||
          !Number.isInteger(body.maxUses) ||
          body.maxUses < 1 ||
          body.maxUses > 50
        ) {
          throw new HttpError(
            400,
            "INVALID_PAYLOAD",
            "maxUses must be an integer between 1 and 50.",
          );
        }
        maxUses = body.maxUses;
      }
      if (body.expiresInHours !== undefined) {
        if (
          typeof body.expiresInHours !== "number" ||
          !Number.isFinite(body.expiresInHours) ||
          body.expiresInHours < 1 ||
          body.expiresInHours > 720
        ) {
          throw new HttpError(400, "INVALID_PAYLOAD", "expiresInHours must be between 1 and 720.");
        }
        expiresInHours = body.expiresInHours;
      }
    }

    const rawCode = `ff_inv_${randomBytes(12).toString("base64url")}`;
    const inviteId = `inv_${randomUUID()}`;
    const nowDate = deps.now();
    const createdAt = nowDate.toISOString();
    const expiresAt = new Date(nowDate.getTime() + expiresInHours * 3_600_000).toISOString();

    await deps.store.createLeagueInvite({
      inviteId,
      tokenHash: hashSecretToken(rawCode),
      leagueId: league.leagueId,
      createdByUid: auth.uid,
      createdAt,
      expiresAt,
      maxUses,
      usedCount: 0,
    });

    sendJson(res, 201, {
      inviteId,
      inviteCode: rawCode,
      leagueId: league.leagueId,
      createdAt,
      expiresAt,
      maxUses,
    });
    return true;
  }

  const inviteDeleteMatch = /^\/api\/leagues\/([^/]+)\/invites\/([^/]+)$/.exec(pathname);
  if (inviteDeleteMatch && method === "DELETE") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(inviteDeleteMatch[1], "leagueId");
    const inviteId = decodeSegment(inviteDeleteMatch[2], "inviteId");
    const league = await requireCommissioner(deps.store, leagueId, auth.uid);

    const revoked = await deps.store.revokeLeagueInvite(
      inviteId,
      league.leagueId,
      deps.now().toISOString(),
    );
    if (!revoked) {
      throw new HttpError(404, "INVITE_NOT_FOUND", "League invite not found.");
    }
    sendJson(res, 200, { ok: true, inviteId, revoked: true });
    return true;
  }

  const rulesetMatch = /^\/api\/leagues\/([^/]+)\/rulesets$/.exec(pathname);
  if (rulesetMatch && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(rulesetMatch[1], "leagueId");
    const league = await requireCommissioner(deps.store, leagueId, auth.uid);

    const body = await readJsonBody(req);
    if (!isPlainRecord(body)) {
      throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
    }

    const windows = buildSeasonWeeks({
      seasonStartDate: league.seasonStartDate,
      totalWeeks: league.totalWeeks,
      timeZone: league.timezone,
      statCorrectionHours: league.statCorrectionHours,
    });
    const nowUtcIso = deps.now().toISOString();
    const currentWeekNumber = resolveCurrentWeekNumber(windows, nowUtcIso);

    const effectiveFromWeek =
      body.effectiveFromWeek === undefined ? currentWeekNumber + 1 : body.effectiveFromWeek;
    if (
      typeof effectiveFromWeek !== "number" ||
      !Number.isInteger(effectiveFromWeek) ||
      effectiveFromWeek < 1 ||
      effectiveFromWeek > league.totalWeeks
    ) {
      throw new HttpError(
        409,
        "IMMUTABLE_PAST_WEEK_RULESET",
        `effectiveFromWeek must be a future week within 1..${league.totalWeeks}.`,
      );
    }
    if (effectiveFromWeek <= currentWeekNumber) {
      throw new HttpError(
        409,
        "IMMUTABLE_PAST_WEEK_RULESET",
        `Cannot modify scoring ruleset for past or in-progress week ${effectiveFromWeek} (current week is ${currentWeekNumber}).`,
      );
    }

    const rawPreset = body.presetId ?? body.scoringPreset;
    const scoringPreset = rawPreset !== undefined ? parseScoringPreset(rawPreset) : undefined;
    const rawOverrides = body.ruleset === undefined ? body : body.ruleset;
    if (!isPlainRecord(rawOverrides)) {
      throw new HttpError(400, "INVALID_PAYLOAD", "ruleset must be an object.");
    }
    const rulesetPatch = extractRulesetPatch(rawOverrides);

    const outcome = await deps.store.createNextLeagueRuleset({
      leagueId: league.leagueId,
      effectiveFromWeek,
      currentWeekNumber,
      rulesetPatch,
      scoringPreset,
      createdByUid: auth.uid,
      createdAt: nowUtcIso,
    });
    if (!outcome.ok) {
      const status =
        outcome.code === "LEAGUE_NOT_FOUND"
          ? 404
          : outcome.code === "IMMUTABLE_PAST_WEEK_RULESET"
            ? 409
            : 400;
      throw new HttpError(status, outcome.code, outcome.message);
    }

    sendJson(res, 201, { ruleset: outcome.record });
    return true;
  }

  const allyPickMatch = /^\/api\/leagues\/([^/]+)\/weeks\/(\d+)\/ally-pick$/.exec(pathname);
  if (allyPickMatch && method === "PUT") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(allyPickMatch[1], "leagueId");
    const weekNumber = Number(allyPickMatch[2]);
    const league = await requireMember(deps.store, leagueId, auth.uid);

    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > league.totalWeeks) {
      throw new HttpError(400, "INVALID_WEEK", `Invalid weekNumber ${weekNumber}.`);
    }

    const body = await readJsonBody(req);
    if (
      !isPlainRecord(body) ||
      typeof body.targetUserId !== "string" ||
      typeof body.metricCategory !== "string"
    ) {
      throw new HttpError(400, "INVALID_PAYLOAD", "targetUserId and metricCategory are required.");
    }

    const windows = buildSeasonWeeks({
      seasonStartDate: league.seasonStartDate,
      totalWeeks: league.totalWeeks,
      timeZone: league.timezone,
      statCorrectionHours: league.statCorrectionHours,
    });
    const window = windows.find((w) => w.weekNumber === weekNumber);
    if (!window) {
      throw new HttpError(400, "INVALID_WEEK", `Week ${weekNumber} not found.`);
    }

    const nowUtcIso = deps.now().toISOString();
    const isWeekLocked = Date.parse(nowUtcIso) >= Date.parse(window.allyPickLockUtc);

    const regularScheduleForLock =
      league.memberUids.length >= 2 ? getEffectiveRegularSchedule(league) : [];
    let opponentUserId: string | null = null;
    if (weekNumber <= league.regularSeasonWeeks && league.memberUids.length >= 2) {
      const weekSched = regularScheduleForLock.find((s) => s.weekNumber === weekNumber);
      const myMatch = weekSched?.matchups.find(
        (m) => m.homeUserId === auth.uid || m.awayUserId === auth.uid,
      );
      if (myMatch) {
        const opp = myMatch.homeUserId === auth.uid ? myMatch.awayUserId : myMatch.homeUserId;
        opponentUserId = opp === LEAGUE_MEDIAN_OPPONENT_ID ? null : opp;
      }
    } else if (
      weekNumber > league.regularSeasonWeeks &&
      league.memberUids.length >= 4 &&
      league.totalWeeks - league.regularSeasonWeeks >= 2
    ) {
      const ctx = await loadLeagueEvaluationContext(deps.store, league);
      const evaluatedAll = buildLeagueMatchupsAndStandings({
        ctx,
        nowUtcIso,
        callerUid: auth.uid,
        includeProvisionalInStandings: false,
      });
      const bracketMatch = evaluatedAll.playoffBracket?.matchups.find(
        (pm) =>
          pm.weekNumber === weekNumber &&
          (pm.homeUserId === auth.uid || pm.awayUserId === auth.uid),
      );
      if (bracketMatch) {
        const opp =
          bracketMatch.homeUserId === auth.uid ? bracketMatch.awayUserId : bracketMatch.homeUserId;
        opponentUserId = opp && opp !== LEAGUE_MEDIAN_OPPONENT_ID ? opp : null;
      }
    }

    const validation = validateAllyFlexPick({
      pickerId: auth.uid,
      targetUserId: body.targetUserId,
      opponentUserId,
      metricCategory: body.metricCategory as MetricCategory,
      leagueMemberIds: league.memberUids,
      isWeekLocked,
    });

    if (!validation.ok) {
      const status =
        validation.code === "WEEK_LOCKED" ||
        validation.code === "CANNOT_PICK_OPPONENT" ||
        validation.code === "CANNOT_PICK_SELF" ||
        validation.code === "TWO_PLAYER_LEAGUE_DISABLED"
          ? 409
          : 400;
      throw new HttpError(status, validation.code, validation.reason);
    }

    const pickRecord = {
      pickId: `${league.leagueId}_w${weekNumber}_${auth.uid}`,
      leagueId: league.leagueId,
      weekNumber,
      pickerId: auth.uid,
      targetUserId: validation.pick.targetUserId,
      opponentUserId: validation.pick.opponentUserId,
      metricCategory: validation.pick.metricCategory,
      memberUids: [...league.memberUids],
      lockedAt: window.allyPickLockUtc,
      updatedAt: nowUtcIso,
    };

    await deps.store.upsertAllyPick(pickRecord);
    if (
      !league.isDemo &&
      league.memberUids.length >= 2 &&
      (!league.lockedSchedule || league.lockedSchedule.length === 0) &&
      regularScheduleForLock.length > 0
    ) {
      await deps.store.lockLeagueSchedule(league.leagueId, nowUtcIso);
    }
    sendJson(res, 200, { pick: pickRecord });
    return true;
  }

  const irPassMatch = /^\/api\/leagues\/([^/]+)\/weeks\/(\d+)\/ir-pass$/.exec(pathname);
  if (irPassMatch && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(irPassMatch[1], "leagueId");
    const weekNumber = Number(irPassMatch[2]);
    const league = await requireMember(deps.store, leagueId, auth.uid);

    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > league.totalWeeks) {
      throw new HttpError(400, "INVALID_WEEK", `Invalid weekNumber ${weekNumber}.`);
    }

    const windows = buildSeasonWeeks({
      seasonStartDate: league.seasonStartDate,
      totalWeeks: league.totalWeeks,
      timeZone: league.timezone,
      statCorrectionHours: league.statCorrectionHours,
    });
    const rawWindow = windows.find((w) => w.weekNumber === weekNumber);
    const nowUtcIso = deps.now().toISOString();
    const rawStatus = rawWindow ? getMatchupWindowStatus(rawWindow, nowUtcIso) : null;
    const memberWindow = rawWindow ? resolveMemberWindow(league, auth.uid, rawWindow) : null;
    const memberStatus = memberWindow ? getMatchupWindowStatus(memberWindow, nowUtcIso) : null;
    if (!rawStatus || !memberStatus || rawStatus === "final" || memberStatus === "final") {
      throw new HttpError(409, "WEEK_FINALIZED", "IR Pass cannot be applied to a finalized week.");
    }
    if (memberStatus === "correcting") {
      throw new HttpError(
        409,
        "IR_WINDOW_CLOSED",
        "IR Pass locks Sunday night before the post-week correction window.",
      );
    }

    const outcome = await deps.store.applyIrPass(league.leagueId, auth.uid, weekNumber, nowUtcIso);
    if (!outcome.ok) {
      if (outcome.code === "LEAGUE_NOT_FOUND") {
        throw new HttpError(404, "LEAGUE_NOT_FOUND", "League not found.");
      }
      if (outcome.code === "FORBIDDEN") {
        throw new HttpError(403, "FORBIDDEN", "Only active league members can apply an IR Pass.");
      }
      throw new HttpError(
        409,
        outcome.code,
        outcome.code === "IR_ALREADY_USED"
          ? `IR Pass already applied for Week ${weekNumber}.`
          : `IR Pass limit (${league.irPassesPerSeason}) reached for this season.`,
      );
    }

    sendJson(res, 200, {
      ok: true,
      weekNumber,
      irUsage: outcome.league.irUsageByUser[auth.uid] ?? [],
    });
    return true;
  }

  const irPreviewMatch = /^\/api\/leagues\/([^/]+)\/ir-preview$/.exec(pathname);
  if (irPreviewMatch && method === "GET") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(irPreviewMatch[1], "leagueId");
    const league = await requireMember(deps.store, leagueId, auth.uid);

    const windows = buildSeasonWeeks({
      seasonStartDate: league.seasonStartDate,
      totalWeeks: league.totalWeeks,
      timeZone: league.timezone,
      statCorrectionHours: league.statCorrectionHours,
    });
    const nowUtcIso = deps.now().toISOString();
    const rawWeekParam = url.searchParams.get("week");
    const weekNumber =
      rawWeekParam !== null && rawWeekParam !== ""
        ? Number(rawWeekParam)
        : Math.max(1, resolveCurrentWeekNumber(windows, nowUtcIso));
    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > league.totalWeeks) {
      throw new HttpError(400, "INVALID_WEEK", `Invalid weekNumber ${weekNumber}.`);
    }

    const rawWindow = windows.find((w) => w.weekNumber === weekNumber);
    if (!rawWindow) {
      throw new HttpError(400, "INVALID_WEEK", `Invalid weekNumber ${weekNumber}.`);
    }
    const rawStatus = getMatchupWindowStatus(rawWindow, nowUtcIso);
    const memberWindow = resolveMemberWindow(league, auth.uid, rawWindow);
    const memberStatus = getMatchupWindowStatus(memberWindow, nowUtcIso);
    const windowStatus = rawStatus === "final" ? "final" : memberStatus;

    const ctx = await loadLeagueEvaluationContext(deps.store, league);
    const evaluatedAll = buildLeagueMatchupsAndStandings({
      ctx,
      nowUtcIso,
      callerUid: auth.uid,
      includeProvisionalInStandings: false,
    });

    const trailingOwnTotalsAll: number[] = [];
    for (let w = 1; w < weekNumber; w++) {
      const prevEval = evaluatedAll.weeklyResults.get(w);
      if (!prevEval) continue;
      for (const m of prevEval.results) {
        if (m.status !== "final") continue;
        const side =
          m.home.userId === auth.uid ? m.home : m.away.userId === auth.uid ? m.away : null;
        if (side && !side.irPassApplied) {
          trailingOwnTotalsAll.push(side.ownBreakdown?.ownTotalPoints ?? 0);
        }
      }
    }
    const trailingOwnTotals = trailingOwnTotalsAll.slice(-4);

    let fallbackFloorPoints = 0;
    if (evaluatedAll.schedulePending) {
      const baseline = computeTrailingCardioBaseline({
        userId: auth.uid,
        currentWeekStartLocalDate: rawWindow.startLocalDate,
        snapshots: ctx.snapshots,
        lookbackDays: 28,
        isDemoLeague: league.isDemo,
      });
      const soloBreakdown = scoreUserWeek({
        userId: auth.uid,
        window: rawWindow,
        timeZone: league.timezone,
        memberTimeZone: league.memberPreferences?.[auth.uid]?.timeZone,
        dayResetHour: league.memberPreferences?.[auth.uid]?.dayResetHour,
        snapshots: ctx.snapshots,
        workouts: ctx.workouts,
        baseline,
        ruleset:
          resolveRulesetForWeek(ctx.rulesets, weekNumber)?.ruleset ?? DEFAULT_SCORING_RULESET,
        isDemoLeague: league.isDemo,
      });
      fallbackFloorPoints = roundPoints(soloBreakdown.ownTotalPoints * 0.7);
    } else {
      fallbackFloorPoints = evaluatedAll.weeklyResults.get(weekNumber)?.fallbackIrFloorPoints ?? 0;
    }

    const projectedFloorPoints = computeIrPassScore(trailingOwnTotals, 0.7, fallbackFloorPoints);
    const usedWeeks = league.irUsageByUser[auth.uid] ?? [];
    const remainingPasses = Math.max(0, league.irPassesPerSeason - usedWeeks.length);
    const canApply =
      (windowStatus === "upcoming" || windowStatus === "live") &&
      remainingPasses > 0 &&
      !usedWeeks.includes(weekNumber);

    const locksAtUtc =
      Date.parse(memberWindow.windowEndUtc) <= Date.parse(rawWindow.statCorrectionEndsAtUtc)
        ? memberWindow.windowEndUtc
        : rawWindow.statCorrectionEndsAtUtc;

    sendJson(res, 200, {
      leagueId: league.leagueId,
      weekNumber,
      windowStatus,
      locksAtUtc,
      irPassesPerSeason: league.irPassesPerSeason,
      usedWeeks,
      remainingPasses,
      trailingOwnTotals,
      usesLeagueMedianFallback: trailingOwnTotals.length === 0,
      fallbackFloorPoints,
      projectedFloorPoints,
      canApply,
    });
    return true;
  }

  const matchupsMatch = /^\/api\/leagues\/([^/]+)\/weeks\/(\d+)\/matchups$/.exec(pathname);
  if (matchupsMatch && method === "GET") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(matchupsMatch[1], "leagueId");
    const weekNumber = Number(matchupsMatch[2]);
    const league = await requireMember(deps.store, leagueId, auth.uid);

    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > league.totalWeeks) {
      throw new HttpError(400, "INVALID_WEEK", `Invalid weekNumber ${weekNumber}.`);
    }

    const nowUtcIso = deps.now().toISOString();
    const ctx = await loadLeagueEvaluationContext(deps.store, league);
    const evaluatedAll = buildLeagueMatchupsAndStandings({
      ctx,
      nowUtcIso,
      callerUid: auth.uid,
      includeProvisionalInStandings: false,
    });

    if (evaluatedAll.schedulePending) {
      sendJson(res, 200, {
        leagueId: league.leagueId,
        weekNumber,
        schedulePending: true,
        matchups: [],
        cheeringForMe: [],
      });
      return true;
    }

    if (
      !league.isDemo &&
      league.memberUids.length >= 2 &&
      (!league.lockedSchedule || league.lockedSchedule.length === 0) &&
      evaluatedAll.weeklyResults.get(1)?.results.some((m) => m.status === "final")
    ) {
      await deps.store.lockLeagueSchedule(league.leagueId, nowUtcIso);
    }

    const weekEval = evaluatedAll.weeklyResults.get(weekNumber);
    if (!weekEval) {
      sendJson(res, 200, {
        leagueId: league.leagueId,
        weekNumber,
        schedulePending: false,
        matchups: [],
        cheeringForMe: [],
      });
      return true;
    }

    const allWeekMatchupsFinal =
      weekEval.results.length > 0 && weekEval.results.every((m) => m.status === "final");
    if (allWeekMatchupsFinal) {
      const existingStored = await deps.store.listWeeklyMatchupsForLeague(league.leagueId);
      const storedForWeek = existingStored.filter((m) => m.weekNumber === weekNumber);
      const alreadyPersistedAllFinal =
        storedForWeek.length === weekEval.results.length &&
        storedForWeek.every((m) => m.status === "final");
      if (!alreadyPersistedAllFinal) {
        const storedMatchups: StoredMatchupRecord[] = weekEval.results.map((m, idx) => ({
          matchupId: `${league.leagueId}_w${weekNumber}_${idx}`,
          leagueId: league.leagueId,
          weekNumber,
          memberUids: [...league.memberUids],
          status: m.status,
          homeUserId: m.home.userId,
          awayUserId: m.away.userId,
          homePoints: m.home.totalPoints,
          awayPoints: m.away.totalPoints,
          finalWinnerId: m.finalWinnerId,
          updatedAt: nowUtcIso,
        }));
        await deps.store.upsertWeeklyMatchups(storedMatchups);
      }
    }

    const isAllyLocked = Date.parse(nowUtcIso) >= Date.parse(weekEval.window.allyPickLockUtc);
    const cheeringForMe = isAllyLocked
      ? weekEval.results
          .flatMap((m) => [m.home, m.away])
          .filter(
            (s) =>
              s.allyFlex.valid &&
              s.allyFlex.targetUserId === auth.uid &&
              s.userId !== auth.uid &&
              s.allyFlex.metricCategory !== null,
          )
          .map((s) => ({
            pickerId: s.userId,
            metricCategory: s.allyFlex.metricCategory as MetricCategory,
          }))
      : [];

    sendJson(res, 200, {
      leagueId: league.leagueId,
      weekNumber,
      schedulePending: false,
      window: weekEval.window,
      rulesetVersion: weekEval.ruleset.version,
      memberProfiles: mergeMemberProfiles(league),
      matchups: weekEval.results,
      cheeringForMe,
    });
    return true;
  }

  const standingsMatch = /^\/api\/leagues\/([^/]+)\/standings$/.exec(pathname);
  if (standingsMatch && method === "GET") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(standingsMatch[1], "leagueId");
    const league = await requireMember(deps.store, leagueId, auth.uid);
    const includeProvisional = url.searchParams.get("includeProvisional") === "true";

    const nowUtcIso = deps.now().toISOString();
    const ctx = await loadLeagueEvaluationContext(deps.store, league);
    const evaluatedAll = buildLeagueMatchupsAndStandings({
      ctx,
      nowUtcIso,
      callerUid: auth.uid,
      includeProvisionalInStandings: includeProvisional,
    });

    sendJson(res, 200, {
      leagueId: league.leagueId,
      schedulePending: evaluatedAll.schedulePending,
      consolationBracketName:
        league.consolationBracketName?.trim() || DEFAULT_CONSOLATION_BRACKET_NAME,
      memberProfiles: mergeMemberProfiles(league),
      standings: evaluatedAll.standings,
      playoffBracket: evaluatedAll.playoffBracket,
    });
    return true;
  }

  const demoSimulateMatch = /^\/api\/leagues\/([^/]+)\/demo\/simulate$/.exec(pathname);
  if (demoSimulateMatch && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(demoSimulateMatch[1], "leagueId");
    const league = await requireCommissioner(deps.store, leagueId, auth.uid);

    if (!league.isDemo) {
      throw new HttpError(
        403,
        "DEMO_ONLY",
        "Watch simulation is strictly restricted to demo sandbox leagues.",
      );
    }

    const windows = buildSeasonWeeks({
      seasonStartDate: league.seasonStartDate,
      totalWeeks: league.totalWeeks,
      timeZone: league.timezone,
      statCorrectionHours: league.statCorrectionHours,
    });
    const recordsWritten = await seedDemoWeekDataForLeague({
      store: deps.store,
      league,
      windows,
      nowUtcIso: deps.now().toISOString(),
    });

    sendJson(res, 200, { ok: true, recordsWritten });
    return true;
  }

  return false;
}
