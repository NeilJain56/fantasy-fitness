export type WearableProvider = 'apple_watch' | 'whoop' | 'garmin' | 'fitbit' | 'oura';

export type SeasonPhase = 'setup' | 'regular_season' | 'playoffs' | 'completed';

export type PlayoffCutoff = 2 | 4 | 8;

export interface ScoringWeights {
  readonly pointsPerThousandSteps: number;
  readonly pointsPerSleepScorePoint: number;
  readonly pointsPerActiveMinute: number;
  readonly pointsPerWorkout: number;
  readonly maxWorkoutsPerDay: number;
  readonly pointsPerRecoveryPoint: number;
}

export interface LeagueConfig {
  readonly name: string;
  readonly memberCount: number;
  readonly regularSeasonWeeks: number;
  readonly playoffCutoff: PlayoffCutoff;
  readonly weights: ScoringWeights;
}

export interface DailyHealthSnapshot {
  readonly userId: string;
  readonly date: string;
  readonly source: WearableProvider;
  readonly steps: number;
  readonly sleepScore: number;
  readonly activeMinutes: number;
  readonly workouts: number;
  readonly recoveryScore?: number;
}

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly string[] };
