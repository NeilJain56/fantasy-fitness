import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { generateDeterministicDemoWeek, hashSecretToken } from "@fantasy-fitness/connectors";
import {
  addCalendarDays,
  advancePlayoffRound,
  buildSeasonWeeks,
  computeStandings,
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
  type ScheduledWeek,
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
  type AppStore,
  type LeagueRecord,
  type LeagueRulesetRecord,
  type LeagueSettingsPatch,
  resolveRulesetForWeek,
  type StoredMatchupRecord,
} from "../store.js";

const MAX_LEAGUE_MEMBERS = 12;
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
  const [rulesets, allyPicks, snapshots, workouts] = await Promise.all([
    store.listLeagueRulesets(league.leagueId),
    store.listAllyPicksForLeague(league.leagueId),
    store.listSnapshotsForUsers(league.memberUids),
    store.listWorkoutsForUsers(league.memberUids),
  ]);
  return { league, windows, rulesets, allyPicks, snapshots, workouts };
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

  const memberBreakdowns = new Map<string, WeeklyUserScoreBreakdown>();
  for (const uid of params.ctx.league.memberUids) {
    const breakdown = scoreUserWeek({
      userId: uid,
      window,
      timeZone: params.ctx.league.timezone,
      snapshots: params.ctx.snapshots,
      workouts: params.ctx.workouts,
      ruleset,
      isDemoLeague: params.ctx.league.isDemo,
    });
    memberBreakdowns.set(uid, breakdown);
  }

  const isAllyLocked = Date.parse(params.nowUtcIso) >= Date.parse(window.allyPickLockUtc);
  const pickByPicker = new Map<string, (typeof params.ctx.allyPicks)[number]>();
  for (const pick of params.ctx.allyPicks) {
    if (pick.weekNumber !== params.weekNumber) {
      continue;
    }
    if (params.redactOtherUsersDaily && !isAllyLocked && pick.pickerId !== params.callerUid) {
      continue;
    }
    pickByPicker.set(pick.pickerId, pick);
  }

  const results = params.pairings.map((pairing) => {
    const homeIrUsed =
      params.ctx.league.irUsageByUser[pairing.homeUserId]?.includes(params.weekNumber) ?? false;
    const awayIrUsed =
      pairing.awayUserId !== LEAGUE_MEDIAN_OPPONENT_ID &&
      (params.ctx.league.irUsageByUser[pairing.awayUserId]?.includes(params.weekNumber) ?? false);

    const rawMatchup = scoreWeeklyMatchup({
      window,
      nowUtcIso: params.nowUtcIso,
      homeUserId: pairing.homeUserId,
      awayUserId: pairing.awayUserId,
      leagueMemberIds: params.ctx.league.memberUids,
      memberBreakdowns,
      homeAllyPick: pickByPicker.get(pairing.homeUserId) ?? null,
      awayAllyPick:
        pairing.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID
          ? null
          : (pickByPicker.get(pairing.awayUserId) ?? null),
      homeIrTrailingTotals: homeIrUsed
        ? (params.trailingTotalsByUser.get(pairing.homeUserId) ?? [])
        : null,
      awayIrTrailingTotals: awayIrUsed
        ? (params.trailingTotalsByUser.get(pairing.awayUserId) ?? [])
        : null,
      ruleset,
    });

    // Update trailing 4-week totals for future IR calculations when week is closed/finished.
    if (rawMatchup.status === "final") {
      const homeList = params.trailingTotalsByUser.get(rawMatchup.home.userId) ?? [];
      homeList.push(rawMatchup.home.totalPoints);
      params.trailingTotalsByUser.set(rawMatchup.home.userId, homeList);
      if (!rawMatchup.away.isLeagueMedian) {
        const awayList = params.trailingTotalsByUser.get(rawMatchup.away.userId) ?? [];
        awayList.push(rawMatchup.away.totalPoints);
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

  return { window, ruleset, results };
}

function buildLeagueMatchupsAndStandings(params: {
  ctx: LeagueEvaluationContext;
  nowUtcIso: string;
  callerUid: string;
  includeProvisionalInStandings: boolean;
}) {
  if (params.ctx.league.memberUids.length < 2) {
    return {
      schedulePending: true,
      regularSchedule: [],
      weeklyResults: new Map<number, ReturnType<typeof evaluateWeekMatchups>>(),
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

  let playoffBracket: PlayoffBracketPlan | null = null;
  if (
    params.ctx.league.totalWeeks - params.ctx.league.regularSeasonWeeks >= 2 &&
    standings.length >= 4
  ) {
    const playoffTeams: 4 | 6 =
      standings.length >= 8 &&
      params.ctx.league.totalWeeks - params.ctx.league.regularSeasonWeeks >= 3
        ? 6
        : 4;
    playoffBracket = seedPlayoffBracket({
      standings,
      playoffTeams,
      startWeek: params.ctx.league.regularSeasonWeeks + 1,
    });

    for (
      let weekNum = params.ctx.league.regularSeasonWeeks + 1;
      weekNum <= params.ctx.league.totalWeeks;
      weekNum++
    ) {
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
  }

  return {
    schedulePending: false,
    regularSchedule,
    weeklyResults,
    standings,
    playoffBracket,
  };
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
    const rawDisplayName = sanitizeDisplayName(body.displayName, {
      fallback: auth.displayName ?? "Commissioner",
    });

    let initialRuleset: ScoringRuleset = { ...DEFAULT_SCORING_RULESET, version: 1 };
    if (body.ruleset !== undefined) {
      if (!isPlainRecord(body.ruleset)) {
        throw new HttpError(400, "INVALID_PAYLOAD", "ruleset must be an object.");
      }
      initialRuleset = {
        ...DEFAULT_SCORING_RULESET,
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

    const league: LeagueRecord = {
      leagueId,
      name: rawName.trim(),
      commissionerUid: auth.uid,
      memberUids,
      memberProfiles,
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
    if (league.memberUids.length >= MAX_LEAGUE_MEMBERS) {
      sendJson(res, 200, {
        valid: false,
        status: "LEAGUE_FULL",
        message: `This league already has the maximum of ${MAX_LEAGUE_MEMBERS} members.`,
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
      maxMembers: MAX_LEAGUE_MEMBERS,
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
    const displayName = sanitizeDisplayName(body.displayName, {
      fallback: auth.displayName ?? "Manager",
    });

    const tokenHash = hashSecretToken(body.inviteCode.trim());
    const outcome = await deps.store.joinLeagueWithInvite({
      tokenHash,
      userId: auth.uid,
      displayName,
      nowUtcIso: deps.now().toISOString(),
      maxMembers: MAX_LEAGUE_MEMBERS,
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

    sendJson(res, 200, {
      ok: true,
      alreadyMember: outcome.alreadyMember,
      league: outcome.league,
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
    const displayName = sanitizeDisplayName(body.displayName, { required: true });
    const updated = await deps.store.updateMemberDisplayName(
      league.leagueId,
      auth.uid,
      displayName,
      deps.now().toISOString(),
    );
    if (!updated) {
      throw new HttpError(404, "LEAGUE_NOT_FOUND", "League membership not found.");
    }

    sendJson(res, 200, {
      league: updated,
      profile: updated.memberProfiles[auth.uid] ?? { uid: auth.uid, displayName },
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
    const window = windows.find((w) => w.weekNumber === weekNumber);
    const nowUtcIso = deps.now().toISOString();
    if (!window || getMatchupWindowStatus(window, nowUtcIso) === "final") {
      throw new HttpError(409, "WEEK_FINALIZED", "IR Pass cannot be applied to a finalized week.");
    }

    const outcome = await deps.store.applyIrPass(league.leagueId, auth.uid, weekNumber, nowUtcIso);
    if (!outcome.ok) {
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

    const hasMaterialMatchupState = weekEval.results.some(
      (m) => m.status !== "upcoming" || m.home.totalPoints > 0 || m.away.totalPoints > 0,
    );
    if (hasMaterialMatchupState) {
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

    const isAllyLocked = Date.parse(nowUtcIso) >= Date.parse(weekEval.window.allyPickLockUtc);
    const validPickers = new Set(
      weekEval.results
        .flatMap((m) => [m.home, m.away])
        .filter((s) => s.allyFlex.valid)
        .map((s) => s.userId),
    );
    const cheeringForMe = isAllyLocked
      ? ctx.allyPicks
          .filter(
            (p) =>
              p.weekNumber === weekNumber &&
              p.targetUserId === auth.uid &&
              p.pickerId !== auth.uid &&
              validPickers.has(p.pickerId),
          )
          .map((p) => ({
            pickerId: p.pickerId,
            metricCategory: p.metricCategory,
          }))
      : [];

    sendJson(res, 200, {
      leagueId: league.leagueId,
      weekNumber,
      schedulePending: false,
      window: weekEval.window,
      rulesetVersion: weekEval.ruleset.version,
      memberProfiles: league.memberProfiles,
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
      memberProfiles: league.memberProfiles,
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
