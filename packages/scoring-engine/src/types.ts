export const METRIC_CATEGORIES = ["steps", "sleep", "zone2Minutes", "activeMinutes"] as const;

export type MetricCategory = (typeof METRIC_CATEGORIES)[number];

export type Provenance = "watch" | "shortcut" | "oauth" | "manual" | "simulator";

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
  activeDailyCapMinutes: 45,
  workoutBonusMinMinutes: 20,
  workoutBonusPoints: 3,
  workoutBonusDailyCap: 1,
  consistencyMinActiveMinutes: 20,
  consistencyMinSteps: 6000,
  consistencyDaysThreshold: 5,
  consistencyWeeklyBonus: 5,
  cardioTrendWeeklyBonus: 4,
};

export type ScoringPresetId = "balanced" | "strength" | "endurance" | "casual";

export interface ScoringPresetDefinition {
  id: ScoringPresetId;
  name: string;
  subtitle: string;
  ruleset: ScoringRuleset;
}

export const SCORING_PRESETS: Record<ScoringPresetId, ScoringPresetDefinition> = {
  balanced: {
    id: "balanced",
    name: "All-Around (Default)",
    subtitle: "Balanced steps, sleep (7h+ full points), Zone 2, workouts, and consistency streak.",
    ruleset: { ...DEFAULT_SCORING_RULESET },
  },
  strength: {
    id: "strength",
    name: "Strength & Gym",
    subtitle: "Rewards heavy lifting/HIIT volume, two-a-day sessions, and 4/7d recovery cadence.",
    ruleset: {
      ...DEFAULT_SCORING_RULESET,
      stepsTier1Cap: 8000,
      stepsTier1PerThousand: 0.75,
      stepsTier2Cap: 12000,
      stepsTier2PerThousand: 0.25,
      activePointsPerMinute: 0.35,
      activeDailyCapMinutes: 90,
      workoutBonusMinMinutes: 15,
      workoutBonusPoints: 6,
      workoutBonusDailyCap: 2,
      consistencyMinActiveMinutes: 20,
      consistencyMinSteps: 5000,
      consistencyDaysThreshold: 4,
      consistencyWeeklyBonus: 8,
      cardioTrendWeeklyBonus: 0,
    },
  },
  endurance: {
    id: "endurance",
    name: "Endurance & Cardio",
    subtitle:
      "Higher Zone 2 aerobic ceiling (360m/wk) and 120m/day active cap for runners & cyclists.",
    ruleset: {
      ...DEFAULT_SCORING_RULESET,
      stepsTier1Cap: 10000,
      stepsTier1PerThousand: 0.5,
      stepsTier2Cap: 15000,
      stepsTier2PerThousand: 0.25,
      zone2PointsPerMinute: 0.2,
      zone2WeeklyCapMinutes: 360,
      activePointsPerMinute: 0.25,
      activeDailyCapMinutes: 120,
      workoutBonusMinMinutes: 20,
      workoutBonusPoints: 4,
      workoutBonusDailyCap: 2,
      cardioTrendWeeklyBonus: 6,
    },
  },
  casual: {
    id: "casual",
    name: "Casual / Phone & Studio",
    subtitle:
      "Wearable-optional mode focused on achievable steps, 6h+ sleep, classes, and 4-day streaks.",
    ruleset: {
      ...DEFAULT_SCORING_RULESET,
      stepsTier1Cap: 8000,
      stepsTier1PerThousand: 1.25,
      stepsTier2Cap: 12000,
      stepsTier2PerThousand: 0.5,
      sleepModerateMinMinutes: 240,
      sleepModeratePoints: 3,
      sleepSweetSpotMinMinutes: 360,
      sleepSweetSpotMaxMinutes: 540,
      sleepSweetSpotPoints: 5,
      sleepOverMaxPoints: 5,
      zone2PointsPerMinute: 0,
      zone2WeeklyCapMinutes: 0,
      activePointsPerMinute: 0.25,
      activeDailyCapMinutes: 60,
      workoutBonusMinMinutes: 15,
      workoutBonusPoints: 6,
      workoutBonusDailyCap: 1,
      consistencyMinActiveMinutes: 15,
      consistencyMinSteps: 5000,
      consistencyDaysThreshold: 4,
      consistencyWeeklyBonus: 10,
      cardioTrendWeeklyBonus: 0,
    },
  },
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
  | "PICKER_MISMATCH"
  | "TWO_PLAYER_LEAGUE_DISABLED"
  | "CANNOT_PICK_SELF"
  | "CANNOT_PICK_OPPONENT"
  | "TARGET_NOT_IN_LEAGUE";

export type AllyFlexValidationResult =
  { ok: true; pick: AllyFlexPick } | { ok: false; code: AllyFlexErrorCode; reason: string };

export type MatchupWindowStatus = "upcoming" | "live" | "correcting" | "final";

export interface WeekWindow {
  weekNumber: number;
  startLocalDate: string;
  endLocalDate: string;
  localDates: string[];
  windowStartUtc: string;
  windowEndUtc: string;
  allyPickLockUtc: string;
  statCorrectionEndsAtUtc: string;
  durationHours: number;
}

export interface CardioBaseline {
  avgVo2Max?: number | undefined;
  avgRestingHr?: number | undefined;
}

export type DailyMetricField =
  | "steps"
  | "sleepMinutes"
  | "zone2Minutes"
  | "activeMinutes"
  | "workoutCount"
  | "vo2Max"
  | "restingHr";

export const LEAGUE_MEDIAN_OPPONENT_ID = "LEAGUE_MEDIAN";

export type SyncTrustTier =
  "verified_oauth" | "watch_synced" | "hybrid" | "manual_only" | "no_data";

export interface SyncTrustSummary {
  oauthDays: number;
  watchDays: number;
  manualDays: number;
  patchedDays: number;
  simulatorDays: number;
  scoredDays: number;
  tier: SyncTrustTier;
}

export interface DailyScoreBreakdown {
  localDate: string;
  source: string | null;
  provenance: Provenance | null;
  fieldProvenance?: Partial<Record<DailyMetricField, Provenance>> | undefined;
  manualPatchedFields?: DailyMetricField[] | undefined;
  steps: number;
  sleepMinutes: number;
  zone2Minutes: number;
  activeMinutes: number;
  qualifyingWorkoutCount: number;
  stepsPoints: number;
  sleepPoints: number;
  activePoints: number;
  workoutBonusPoints: number;
  isConsistencyDay: boolean;
  dailyTotalPoints: number;
}

export interface WeeklyUserScoreBreakdown {
  userId: string;
  weekNumber: number;
  rulesetVersion: number;
  dailyBreakdowns: DailyScoreBreakdown[];
  categories: Record<MetricCategory, number>;
  consistencyStreakDays: number;
  consistencyBonusPoints: number;
  cardioTrendPoints: number;
  ownTotalPoints: number;
  resolvedDayCount: number;
  syncTrust?: SyncTrustSummary | undefined;
}

export interface AllyFlexResolution {
  valid: boolean;
  pick: AllyFlexPick | null;
  targetUserId: string | null;
  metricCategory: MetricCategory | null;
  points: number;
  isAutoRolledOver?: boolean | undefined;
  errorCode?: AllyFlexErrorCode | undefined;
  reason?: string | undefined;
}

export interface MatchupSideScore {
  userId: string;
  isLeagueMedian: boolean;
  ownBreakdown: WeeklyUserScoreBreakdown | null;
  allyFlex: AllyFlexResolution;
  irPassApplied: boolean;
  irPassFloorPoints: number;
  totalPoints: number;
}

export interface WeeklyMatchupResult {
  weekNumber: number;
  status: MatchupWindowStatus;
  rulesetVersion: number;
  home: MatchupSideScore;
  away: MatchupSideScore;
  homeWinProbability: number;
  awayWinProbability: number;
  provisionalWinnerId: string | null;
  finalWinnerId: string | null;
  isTie: boolean;
}

export interface ScheduledMatchup {
  weekNumber: number;
  homeUserId: string;
  awayUserId: string;
}

export interface ScheduledWeek {
  weekNumber: number;
  matchups: ScheduledMatchup[];
}

export interface FinalizedMatchupSummary {
  weekNumber: number;
  homeUserId: string;
  awayUserId: string;
  homePoints: number;
  awayPoints: number;
  isFinal?: boolean | undefined;
}

export interface StandingsEntry {
  rank: number;
  userId: string;
  wins: number;
  losses: number;
  ties: number;
  gamesPlayed: number;
  winPct: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  streak: string;
}

export interface PlayoffSeedMatchup {
  bracket: "championship" | "toilet_bowl";
  roundNumber: number;
  weekNumber: number;
  matchupId: string;
  label: string;
  homeSeed: number | null;
  homeUserId: string | null;
  awaySeed: number | null;
  awayUserId: string | null;
  byeUserId?: string | null | undefined;
  winnerAdvancesToMatchupId?: string | null | undefined;
  winnerSlot?: "home" | "away" | null | undefined;
  /** Where the loser goes next (a semifinal loser into the third-place game). */
  loserAdvancesToMatchupId?: string | null | undefined;
  loserSlot?: "home" | "away" | null | undefined;
  /** Weeks of a matchup played over several weeks on combined points; weekNumber is the first. */
  legWeekNumbers?: number[] | undefined;
  stage?: "final" | "third_place" | "consolation" | undefined;
}

export interface PlayoffBracketPlan {
  playoffTeams: 4 | 6;
  startWeek: number;
  endWeek: number;
  championshipSeeds: { seed: number; userId: string }[];
  toiletBowlSeeds: { seed: number; userId: string }[];
  matchups: PlayoffSeedMatchup[];
}
