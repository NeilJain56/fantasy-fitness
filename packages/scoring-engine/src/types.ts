export const METRIC_CATEGORIES = ["steps", "sleep", "zone2Minutes", "activeMinutes"] as const;

export type MetricCategory = (typeof METRIC_CATEGORIES)[number];

export type Provenance = "shortcut" | "oauth" | "manual" | "simulator";

export interface DailyMetricSnapshot {
  idempotencyKey: string;
  userId: string;
  source: string;
  localDate: string;
  steps: number;
  sleepMinutes: number;
  zone2Minutes: number;
  activeMinutes: number;
  workoutCount: number;
  vo2Max?: number | undefined;
  restingHr?: number | undefined;
  provenance: Provenance;
}

export interface WorkoutEvent {
  idempotencyKey: string;
  userId: string;
  source: string;
  externalId: string;
  type: string;
  startedAt: string;
  durationSec: number;
  zone2Minutes?: number | undefined;
  activeKcal?: number | undefined;
  avgHr?: number | undefined;
  provenance: Provenance;
}

export interface ScoringRuleset {
  version: number;
  stepsTier1Cap: number;
  stepsTier1PerThousand: number;
  stepsTier2Cap: number;
  stepsTier2PerThousand: number;
  sleepSweetSpotMinMinutes: number;
  sleepSweetSpotMaxMinutes: number;
  sleepSweetSpotPoints: number;
  sleepModerateMinMinutes: number;
  sleepModeratePoints: number;
  sleepOverMaxPoints: number;
  zone2PointsPerMinute: number;
  zone2WeeklyCapMinutes: number;
  activePointsPerMinute: number;
  activeDailyCapMinutes: number;
  workoutBonusMinMinutes: number;
  workoutBonusPoints: number;
  workoutBonusDailyCap: number;
  consistencyMinActiveMinutes: number;
  consistencyMinSteps: number;
  consistencyDaysThreshold: number;
  consistencyWeeklyBonus: number;
  cardioTrendWeeklyBonus: number;
}

export const DEFAULT_SCORING_RULESET: ScoringRuleset = {
  version: 1,
  stepsTier1Cap: 10000,
  stepsTier1PerThousand: 1,
  stepsTier2Cap: 16000,
  stepsTier2PerThousand: 0.5,
  sleepSweetSpotMinMinutes: 420,
  sleepSweetSpotMaxMinutes: 540,
  sleepSweetSpotPoints: 5,
  sleepModerateMinMinutes: 300,
  sleepModeratePoints: 2,
  sleepOverMaxPoints: 3,
  zone2PointsPerMinute: 0.15,
  zone2WeeklyCapMinutes: 180,
  activePointsPerMinute: 0.25,
  activeDailyCapMinutes: 60,
  workoutBonusMinMinutes: 20,
  workoutBonusPoints: 3,
  workoutBonusDailyCap: 1,
  consistencyMinActiveMinutes: 20,
  consistencyMinSteps: 6000,
  consistencyDaysThreshold: 5,
  consistencyWeeklyBonus: 5,
  cardioTrendWeeklyBonus: 4,
};

export interface AllyFlexPick {
  pickerId: string;
  targetUserId: string;
  opponentUserId: string | null;
  metricCategory: MetricCategory;
}

export type AllyFlexErrorCode =
  | "WEEK_LOCKED"
  | "INVALID_METRIC"
  | "PICKER_NOT_IN_LEAGUE"
  | "TWO_PLAYER_LEAGUE_DISABLED"
  | "CANNOT_PICK_SELF"
  | "CANNOT_PICK_OPPONENT"
  | "TARGET_NOT_IN_LEAGUE";

export type AllyFlexValidationResult =
  { ok: true; pick: AllyFlexPick } | { ok: false; code: AllyFlexErrorCode; reason: string };
