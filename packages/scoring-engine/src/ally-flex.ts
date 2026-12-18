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

export interface PriorAllyFlexPickRecord {
  weekNumber: number;
  targetUserId: string;
  metricCategory: MetricCategory;
}

export interface ResolveEffectiveAllyPickInput {
  pickerId: string;
  weekNumber: number;
  opponentUserId: string | null;
  leagueMemberIds: readonly string[];
  explicitPick: AllyFlexPick | null | undefined;
  priorPicks: readonly PriorAllyFlexPickRecord[];
  isWeekLocked: boolean;
  autoRollover: boolean;
}

export interface EffectiveAllyPickOutcome {
  pick: AllyFlexPick | null;
  isAutoRolledOver: boolean;
}

export function resolveEffectiveAllyPickForWeek(
  input: ResolveEffectiveAllyPickInput,
): EffectiveAllyPickOutcome {
  if (input.explicitPick) {
    return { pick: input.explicitPick, isAutoRolledOver: false };
  }
  if (!input.isWeekLocked || !input.autoRollover) {
    return { pick: null, isAutoRolledOver: false };
  }
  if (!Number.isInteger(input.weekNumber) || input.weekNumber < 1) {
    return { pick: null, isAutoRolledOver: false };
  }

  const members = new Set(input.leagueMemberIds.filter((uid) => uid !== LEAGUE_MEDIAN_OPPONENT_ID));
  if (!members.has(input.pickerId) || members.size <= 2) {
    return { pick: null, isAutoRolledOver: false };
  }

  const eligibleTargets = [...members].filter(
    (uid) => uid !== input.pickerId && uid !== input.opponentUserId,
  );
  if (eligibleTargets.length === 0) {
    return { pick: null, isAutoRolledOver: false };
  }

  const orderedPrior = [...input.priorPicks]
    .filter((p) => p.weekNumber < input.weekNumber && ALLOWED_METRICS.has(p.metricCategory))
    .sort((a, b) => {
      if (b.weekNumber !== a.weekNumber) {
        return b.weekNumber - a.weekNumber;
      }
      return a.targetUserId < b.targetUserId ? -1 : a.targetUserId > b.targetUserId ? 1 : 0;
    });

  const mostRecent = orderedPrior[0];
  if (!mostRecent) {
    return { pick: null, isAutoRolledOver: false };
  }

  const targetUserId = eligibleTargets.includes(mostRecent.targetUserId)
    ? mostRecent.targetUserId
    : [...eligibleTargets].sort()[0];
  if (!targetUserId) {
    return { pick: null, isAutoRolledOver: false };
  }

  return {
    pick: {
      pickerId: input.pickerId,
      targetUserId,
      opponentUserId: input.opponentUserId,
      metricCategory: mostRecent.metricCategory,
    },
    isAutoRolledOver: true,
  };
}
