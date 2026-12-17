import { DEFAULT_SCORING_RULESET } from "@fantasy-fitness/scoring-engine";

export const APP_METADATA = {
  name: "Fantasy Fitness",
  defaultRulesetVersion: DEFAULT_SCORING_RULESET.version,
} as const;
