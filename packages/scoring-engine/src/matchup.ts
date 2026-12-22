import { ALLY_FLEX_MULTIPLIER, validateAllyFlexPick } from "./ally-flex.js";
import { getMatchupWindowStatus } from "./calendar.js";
import { roundPoints } from "./scoring.js";
import {
  type AllyFlexPick,
  type AllyFlexResolution,
  DEFAULT_SCORING_RULESET,
  LEAGUE_MEDIAN_OPPONENT_ID,
  type MatchupSideScore,
  type ScoringRuleset,
  type WeeklyMatchupResult,
  type WeeklyUserScoreBreakdown,
  type WeekWindow,
} from "./types.js";

export { LEAGUE_MEDIAN_OPPONENT_ID };

function assertNonNegativeFinitePoints(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be finite and non-negative, got ${value}.`);
  }
  return roundPoints(value);
}

function getBreakdown(
  breakdowns:
    | ReadonlyMap<string, WeeklyUserScoreBreakdown>
    | Record<string, WeeklyUserScoreBreakdown>,
  userId: string,
): WeeklyUserScoreBreakdown | null {
  if (breakdowns instanceof Map) {
    return breakdowns.get(userId) ?? null;
  }
  if (!Object.hasOwn(breakdowns, userId)) {
    return null;
  }
  return (breakdowns as Record<string, WeeklyUserScoreBreakdown | undefined>)[userId] ?? null;
}

export interface ResolveAllyFlexBonusInput {
  pick: AllyFlexPick | null | undefined;
  expectedPickerId?: string | undefined;
  leagueMemberIds: readonly string[];
  opponentUserId: string | null;
  memberBreakdowns:
    | ReadonlyMap<string, WeeklyUserScoreBreakdown>
    | Record<string, WeeklyUserScoreBreakdown>;
}

export function resolveAllyFlexBonus(input: ResolveAllyFlexBonusInput): AllyFlexResolution {
  const pick = input.pick;
  if (!pick) {
    return {
      valid: false,
      pick: null,
      targetUserId: null,
      metricCategory: null,
      points: 0,
    };
  }

  if (input.expectedPickerId !== undefined && pick.pickerId !== input.expectedPickerId) {
    return {
      valid: false,
      pick,
      targetUserId: pick.targetUserId,
      metricCategory: pick.metricCategory,
      points: 0,
      errorCode: "PICKER_MISMATCH",
      reason: `Ally Flex pick belongs to "${pick.pickerId}", expected "${input.expectedPickerId}".`,
    };
  }

  // Always re-validate against the server's real opponentUserId for this matchup
  // so stale or tampered picks targeting the current opponent score 0.
  const validation = validateAllyFlexPick({
    pickerId: input.expectedPickerId ?? pick.pickerId,
    targetUserId: pick.targetUserId,
    opponentUserId: input.opponentUserId,
    metricCategory: pick.metricCategory,
    leagueMemberIds: input.leagueMemberIds,
    isWeekLocked: false,
  });

  if (!validation.ok) {
    return {
      valid: false,
      pick,
      targetUserId: pick.targetUserId,
      metricCategory: pick.metricCategory,
      points: 0,
      errorCode: validation.code,
      reason: validation.reason,
    };
  }

  const targetBreakdown = getBreakdown(input.memberBreakdowns, validation.pick.targetUserId);
  const rawPoints = targetBreakdown
    ? targetBreakdown.categories[validation.pick.metricCategory]
    : 0;

  return {
    valid: true,
    pick: validation.pick,
    targetUserId: validation.pick.targetUserId,
    metricCategory: validation.pick.metricCategory,
    points: assertNonNegativeFinitePoints(rawPoints * ALLY_FLEX_MULTIPLIER, "allyFlexTargetPoints"),
  };
}

export function computeIrPassScore(
  trailingFourWeekTotals: readonly number[],
  factor = 0.7,
  fallbackFloorPoints = 0,
): number {
  if (!Number.isFinite(factor) || factor < 0 || factor > 1) {
    throw new RangeError(`IR pass factor must be between 0 and 1, got ${factor}.`);
  }
  if (!Number.isFinite(fallbackFloorPoints) || fallbackFloorPoints < 0) {
    throw new RangeError(
      `IR fallback floor points must be finite and non-negative, got ${fallbackFloorPoints}.`,
    );
  }
  for (const score of trailingFourWeekTotals) {
    if (!Number.isFinite(score) || score < 0) {
      throw new RangeError(`IR trailing score must be finite and non-negative, got ${score}.`);
    }
  }
  const recent = trailingFourWeekTotals.slice(-4);
  if (recent.length === 0) {
    return roundPoints(fallbackFloorPoints);
  }
  const sum = recent.reduce((acc, value) => acc + value, 0);
  return roundPoints((sum / recent.length) * factor);
}

export function computeLeagueMedianScore(memberScores: readonly number[]): number {
  for (const score of memberScores) {
    if (!Number.isFinite(score) || score < 0) {
      throw new RangeError(`Member score must be finite and non-negative, got ${score}.`);
    }
  }
  if (memberScores.length === 0) {
    return 0;
  }
  const sorted = [...memberScores].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return roundPoints(sorted[mid] as number);
  }
  return roundPoints(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

export function computeWinProbability(
  homePoints: number,
  awayPoints: number,
  weekProgressRatio: number,
): { homeWinProbability: number; awayWinProbability: number } {
  if (!Number.isFinite(homePoints) || !Number.isFinite(awayPoints)) {
    throw new RangeError("Points must be finite numbers.");
  }
  if (!Number.isFinite(weekProgressRatio)) {
    throw new RangeError("weekProgressRatio must be finite.");
  }

  const progress = Math.max(0, Math.min(1, weekProgressRatio));
  if (progress >= 1) {
    if (homePoints > awayPoints) {
      return { homeWinProbability: 1, awayWinProbability: 0 };
    }
    if (homePoints < awayPoints) {
      return { homeWinProbability: 0, awayWinProbability: 1 };
    }
    return { homeWinProbability: 0.5, awayWinProbability: 0.5 };
  }

  const remainingStd = 25 * Math.sqrt(Math.max(0.04, 1 - progress));
  const z = (homePoints - awayPoints) / remainingStd;
  const raw = 1 / (1 + Math.exp(-z));
  const clamped = Math.max(0.01, Math.min(0.99, raw));
  const homeWinProbability = Math.round(clamped * 100) / 100;
  const awayWinProbability = Math.round((1 - homeWinProbability) * 100) / 100;
  return { homeWinProbability, awayWinProbability };
}

export interface ScoreWeeklyMatchupInput {
  window: WeekWindow;
  nowUtcIso: string;
  homeUserId: string;
  awayUserId: string;
  leagueMemberIds: readonly string[];
  memberBreakdowns:
    | ReadonlyMap<string, WeeklyUserScoreBreakdown>
    | Record<string, WeeklyUserScoreBreakdown>;
  homeAllyPick?: AllyFlexPick | null | undefined;
  homeAllyAutoRolledOver?: boolean | undefined;
  awayAllyPick?: AllyFlexPick | null | undefined;
  awayAllyAutoRolledOver?: boolean | undefined;
  homeIrTrailingTotals?: readonly number[] | null | undefined;
  awayIrTrailingTotals?: readonly number[] | null | undefined;
  homeIrFallbackFloorPoints?: number | undefined;
  awayIrFallbackFloorPoints?: number | undefined;
  ruleset?: ScoringRuleset | undefined;
}

function buildUserSideScore(params: {
  userId: string;
  opponentUserId: string | null;
  leagueMemberIds: readonly string[];
  memberBreakdowns:
    | ReadonlyMap<string, WeeklyUserScoreBreakdown>
    | Record<string, WeeklyUserScoreBreakdown>;
  allyPick?: AllyFlexPick | null | undefined;
  allyAutoRolledOver?: boolean | undefined;
  irTrailingTotals?: readonly number[] | null | undefined;
  irFallbackFloorPoints?: number | undefined;
}): MatchupSideScore {
  const ownBreakdown = getBreakdown(params.memberBreakdowns, params.userId);
  const ownTotal = assertNonNegativeFinitePoints(
    ownBreakdown?.ownTotalPoints ?? 0,
    `${params.userId}.ownTotalPoints`,
  );
  const allyFlexBase = resolveAllyFlexBonus({
    pick: params.allyPick,
    expectedPickerId: params.userId,
    leagueMemberIds: params.leagueMemberIds,
    opponentUserId: params.opponentUserId,
    memberBreakdowns: params.memberBreakdowns,
  });
  const allyFlex: AllyFlexResolution =
    params.allyAutoRolledOver && allyFlexBase.valid
      ? { ...allyFlexBase, isAutoRolledOver: true }
      : allyFlexBase;

  const liveTotal = roundPoints(ownTotal + allyFlex.points);
  const irPassApplied = params.irTrailingTotals !== undefined && params.irTrailingTotals !== null;
  const irPassFloorPoints = irPassApplied
    ? computeIrPassScore(params.irTrailingTotals ?? [], 0.7, params.irFallbackFloorPoints ?? 0)
    : 0;
  const totalPoints = irPassApplied
    ? roundPoints(Math.max(liveTotal, irPassFloorPoints))
    : liveTotal;

  return {
    userId: params.userId,
    isLeagueMedian: false,
    ownBreakdown,
    allyFlex,
    irPassApplied,
    irPassFloorPoints,
    totalPoints,
  };
}

export function scoreWeeklyMatchup(input: ScoreWeeklyMatchupInput): WeeklyMatchupResult {
  if (!input.homeUserId || !input.awayUserId) {
    throw new RangeError("Matchup requires non-empty homeUserId and awayUserId.");
  }
  if (input.homeUserId === LEAGUE_MEDIAN_OPPONENT_ID) {
    throw new RangeError(`homeUserId cannot be reserved "${LEAGUE_MEDIAN_OPPONENT_ID}".`);
  }
  if (input.homeUserId === input.awayUserId) {
    throw new RangeError(`homeUserId and awayUserId cannot match ("${input.homeUserId}").`);
  }

  const status = getMatchupWindowStatus(input.window, input.nowUtcIso);
  const rulesetVersion = input.ruleset?.version ?? DEFAULT_SCORING_RULESET.version;
  const isAwayMedian = input.awayUserId === LEAGUE_MEDIAN_OPPONENT_ID;

  const home = buildUserSideScore({
    userId: input.homeUserId,
    opponentUserId: isAwayMedian ? null : input.awayUserId,
    leagueMemberIds: input.leagueMemberIds,
    memberBreakdowns: input.memberBreakdowns,
    allyPick: input.homeAllyPick,
    allyAutoRolledOver: input.homeAllyAutoRolledOver,
    irTrailingTotals: input.homeIrTrailingTotals,
    irFallbackFloorPoints: input.homeIrFallbackFloorPoints,
  });

  let away: MatchupSideScore;
  if (isAwayMedian) {
    const realMembers = [...new Set(input.leagueMemberIds)].filter(
      (id) => id !== LEAGUE_MEDIAN_OPPONENT_ID,
    );
    const memberOwnTotals = realMembers.map((id) =>
      assertNonNegativeFinitePoints(
        getBreakdown(input.memberBreakdowns, id)?.ownTotalPoints ?? 0,
        `${id}.ownTotalPoints`,
      ),
    );
    away = {
      userId: LEAGUE_MEDIAN_OPPONENT_ID,
      isLeagueMedian: true,
      ownBreakdown: null,
      allyFlex: {
        valid: false,
        pick: null,
        targetUserId: null,
        metricCategory: null,
        points: 0,
      },
      irPassApplied: false,
      irPassFloorPoints: 0,
      totalPoints: computeLeagueMedianScore(memberOwnTotals),
    };
  } else {
    away = buildUserSideScore({
      userId: input.awayUserId,
      opponentUserId: input.homeUserId,
      leagueMemberIds: input.leagueMemberIds,
      memberBreakdowns: input.memberBreakdowns,
      allyPick: input.awayAllyPick,
      allyAutoRolledOver: input.awayAllyAutoRolledOver,
      irTrailingTotals: input.awayIrTrailingTotals,
      irFallbackFloorPoints: input.awayIrFallbackFloorPoints,
    });
  }

  let progressRatio = 0;
  if (status === "final") {
    progressRatio = 1;
  } else if (status === "correcting") {
    progressRatio = 0.96;
  } else if (status === "live") {
    const nowMs = Date.parse(input.nowUtcIso);
    const startMs = Date.parse(input.window.windowStartUtc);
    const endMs = Date.parse(input.window.windowEndUtc);
    progressRatio = endMs > startMs ? (nowMs - startMs) / (endMs - startMs) : 0.5;
  }

  const { homeWinProbability, awayWinProbability } = computeWinProbability(
    home.totalPoints,
    away.totalPoints,
    progressRatio,
  );

  const isTie = home.totalPoints === away.totalPoints;
  const provisionalWinnerId = isTie
    ? null
    : home.totalPoints > away.totalPoints
      ? home.userId
      : away.userId;
  const finalWinnerId = status === "final" ? provisionalWinnerId : null;

  return {
    weekNumber: input.window.weekNumber,
    status,
    rulesetVersion,
    home,
    away,
    homeWinProbability,
    awayWinProbability,
    provisionalWinnerId,
    finalWinnerId,
    isTie,
  };
}
