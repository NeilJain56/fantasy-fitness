import {
  type AllyFlexPick,
  type AllyFlexValidationResult,
  LEAGUE_MEDIAN_OPPONENT_ID,
  METRIC_CATEGORIES,
  type MetricCategory,
} from "./types.js";

const ALLOWED_METRICS: ReadonlySet<string> = new Set(METRIC_CATEGORIES);

export interface ValidateAllyFlexInput {
  pickerId: string;
  targetUserId: string;
  opponentUserId: string | null;
  metricCategory: MetricCategory;
  leagueMemberIds: readonly string[];
  isWeekLocked: boolean;
}

export function validateAllyFlexPick(input: ValidateAllyFlexInput): AllyFlexValidationResult {
  if (input.isWeekLocked) {
    return {
      ok: false,
      code: "WEEK_LOCKED",
      reason: "Weekly Ally Flex picks cannot be changed after the week lock deadline.",
    };
  }

  if (!ALLOWED_METRICS.has(input.metricCategory)) {
    return {
      ok: false,
      code: "INVALID_METRIC",
      reason: `Unsupported Ally Flex metric category: ${String(input.metricCategory)}.`,
    };
  }

  const members = new Set(input.leagueMemberIds);
  if (!members.has(input.pickerId)) {
    return {
      ok: false,
      code: "PICKER_NOT_IN_LEAGUE",
      reason: "Picker must belong to the league.",
    };
  }

  if (members.size <= 2) {
    return {
      ok: false,
      code: "TWO_PLAYER_LEAGUE_DISABLED",
      reason: "Ally Flex is disabled in 2-player leagues because no non-opponent ally exists.",
    };
  }

  if (input.targetUserId === input.pickerId) {
    return {
      ok: false,
      code: "CANNOT_PICK_SELF",
      reason: "Cannot select your own metric for the Weekly Ally Flex slot.",
    };
  }

  if (input.opponentUserId !== null && input.targetUserId === input.opponentUserId) {
    return {
      ok: false,
      code: "CANNOT_PICK_OPPONENT",
      reason: "Cannot pick your current week head-to-head opponent (anti-manipulation rule).",
    };
  }

  if (!members.has(input.targetUserId)) {
    return {
      ok: false,
      code: "TARGET_NOT_IN_LEAGUE",
      reason: "Ally Flex target must be a member of the same private league.",
    };
  }

  const pick: AllyFlexPick = {
    pickerId: input.pickerId,
    targetUserId: input.targetUserId,
    opponentUserId: input.opponentUserId,
    metricCategory: input.metricCategory,
  };
  return { ok: true, pick };
}

/**
 * Ally Flex adds this share of the assigned ally's category points, so one teammate's week can't
 * outweigh your own (docs/BALANCE_SIM.md finding 7).
 */
export const ALLY_FLEX_MULTIPLIER = 0.5;

/** The category used when a manager never chose one. */
export const DEFAULT_ALLY_FLEX_CATEGORY: MetricCategory = "steps";

function hashAllySeed(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface AssignWeeklyAllyInput {
  pickerId: string;
  weekNumber: number;
  opponentUserId: string | null;
  leagueMemberIds: readonly string[];
  /** The league's stable seed (its schedule seed), so every client draws the same ally. */
  seed: number;
}

/**
 * Draws the manager's ally for the week: a random teammate who is neither the manager nor this
 * week's opponent, the same on every call for the same league, week and opponent. Random weekly
 * allies stop everyone from piling onto the league's strongest player. Returns null when nobody is
 * eligible (2-player leagues, or the manager is not a member).
 */
export function assignWeeklyAlly(input: AssignWeeklyAllyInput): string | null {
  const members = [...new Set(input.leagueMemberIds)].filter(
    (uid) => uid !== LEAGUE_MEDIAN_OPPONENT_ID,
  );
  if (!members.includes(input.pickerId) || members.length <= 2) {
    return null;
  }
  const eligible = members
    .filter((uid) => uid !== input.pickerId && uid !== input.opponentUserId)
    .sort();
  if (eligible.length === 0) {
    return null;
  }
  const draw = hashAllySeed(`${input.seed}:${input.weekNumber}:${input.pickerId}`);
  return eligible[draw % eligible.length] as string;
}

export interface PriorAllyFlexCategoryRecord {
  weekNumber: number;
  metricCategory: MetricCategory;
}

export interface ResolveWeeklyAllyPickInput extends AssignWeeklyAllyInput {
  /** The category the manager chose for this week, if any. */
  explicitCategory: MetricCategory | null | undefined;
  /** Categories the manager chose in earlier weeks; the latest carries over. */
  priorPicks: readonly PriorAllyFlexCategoryRecord[];
}

export interface WeeklyAllyPickOutcome {
  pick: AllyFlexPick | null;
  /** True when the category was carried over or defaulted rather than chosen this week. */
  isAutoRolledOver: boolean;
}

/**
 * The effective Ally Flex pick for a manager's week: the drawn ally, with the category the manager
 * chose this week, else their most recent earlier choice, else Steps.
 */
export function resolveWeeklyAllyPick(input: ResolveWeeklyAllyPickInput): WeeklyAllyPickOutcome {
  const targetUserId = assignWeeklyAlly(input);
  if (!targetUserId) {
    return { pick: null, isAutoRolledOver: false };
  }
  const explicit =
    input.explicitCategory && ALLOWED_METRICS.has(input.explicitCategory)
      ? input.explicitCategory
      : null;
  const latestPrior = [...input.priorPicks]
    .filter((p) => p.weekNumber < input.weekNumber && ALLOWED_METRICS.has(p.metricCategory))
    .sort((a, b) => b.weekNumber - a.weekNumber)[0];
  const metricCategory = explicit ?? latestPrior?.metricCategory ?? DEFAULT_ALLY_FLEX_CATEGORY;
  return {
    pick: {
      pickerId: input.pickerId,
      targetUserId,
      opponentUserId: input.opponentUserId,
      metricCategory,
    },
    isAutoRolledOver: explicit === null,
  };
}
