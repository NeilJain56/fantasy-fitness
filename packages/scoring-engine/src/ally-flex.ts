import {
  type AllyFlexPick,
  type AllyFlexValidationResult,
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
  isWeekLocked?: boolean | undefined;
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
