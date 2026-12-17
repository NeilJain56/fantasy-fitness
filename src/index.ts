export {
  DEFAULT_SCORING_WEIGHTS,
  roundPoints,
  validateDailyHealthSnapshot,
  validateLeagueConfig,
  validateScoringWeights,
} from './domain/invariants.js';
export type {
  DailyHealthSnapshot,
  LeagueConfig,
  PlayoffCutoff,
  ScoringWeights,
  SeasonPhase,
  ValidationResult,
  WearableProvider,
} from './domain/types.js';
export {
  getWearableCapability,
  listSupportedWearables,
  type SupportedHealthMetric,
  WEARABLE_CATALOG,
  type WearableCapability,
  type WearableTransport,
} from './wearables/catalog.js';
