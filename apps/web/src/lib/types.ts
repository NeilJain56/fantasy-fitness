import type {
  MatchupSideScore,
  MetricCategory,
  PlayoffBracketPlan,
  ScoringRuleset,
  StandingsEntry,
  WeeklyMatchupResult,
  WeekWindow,
} from "@fantasy-fitness/scoring-engine";

export type AppTab = "matchup" | "ally-sync" | "standings" | "leagues";

export interface PublicFirebaseConfig {
  projectId: string;
  apiKey: string;
  authDomain: string;
  appId: string;
  storageBucket?: string | undefined;
  messagingSenderId?: string | undefined;
  firestoreDatabaseId: string;
}

export interface PublicServerConfig {
  authEnabled: boolean;
  firebase: PublicFirebaseConfig | null;
  features: {
    demoMode: boolean;
    appleWatchShortcuts: boolean;
  };
}

export interface MemberProfile {
  uid: string;
  displayName: string;
}

export interface LeagueRecord {
  leagueId: string;
  name: string;
  commissionerUid: string;
  memberUids: string[];
  memberProfiles: Record<string, MemberProfile>;
  isDemo: boolean;
  timezone: string;
  seasonStartDate: string;
  totalWeeks: number;
  regularSeasonWeeks: number;
  statCorrectionHours: number;
  activeRulesetVersion: number;
  useLeagueMedian: boolean;
  irPassesPerSeason: number;
  irUsageByUser: Record<string, number[]>;
  scheduleSeed: number;
  lockedSchedule?:
    | {
        weekNumber: number;
        matchups: { weekNumber?: number; homeUserId: string; awayUserId: string }[];
      }[]
    | undefined;
  scheduleLockedAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface LeagueRulesetRecord {
  rulesetId: string;
  leagueId: string;
  version: number;
  effectiveFromWeek: number;
  ruleset: ScoringRuleset;
  createdByUid: string;
  createdAt: string;
}

export interface AllyPickRecord {
  pickId: string;
  leagueId: string;
  weekNumber: number;
  pickerId: string;
  targetUserId: string;
  opponentUserId: string | null;
  metricCategory: MetricCategory;
  lockedAt: string;
  updatedAt: string;
}

export interface CheeringForMeEntry {
  pickerId: string;
  metricCategory: MetricCategory;
}

export type InvitePreviewStatus =
  | "VALID"
  | "INVITE_INVALID"
  | "INVITE_REVOKED"
  | "INVITE_EXPIRED"
  | "INVITE_EXHAUSTED"
  | "SCHEDULE_LOCKED"
  | "LEAGUE_FULL";

export interface InvitePreviewResponse {
  valid: boolean;
  status: InvitePreviewStatus;
  message?: string | undefined;
  leagueName?: string | undefined;
  commissionerName?: string | undefined;
  memberCount?: number | undefined;
  maxMembers?: number | undefined;
  seasonStartDate?: string | undefined;
  timezone?: string | undefined;
  totalWeeks?: number | undefined;
  regularSeasonWeeks?: number | undefined;
  isDemo?: boolean | undefined;
}

export interface LeagueDetailResponse {
  league: LeagueRecord;
  rulesets: LeagueRulesetRecord[];
  currentWeekNumber: number;
  weeks: WeekWindow[];
  schedule: { weekNumber: number; matchups: { homeUserId: string; awayUserId: string }[] }[];
}

export interface CreateLeagueResponse {
  league: LeagueRecord;
  activeRuleset: LeagueRulesetRecord;
  weeks: WeekWindow[];
  schedule: { weekNumber: number; matchups: { homeUserId: string; awayUserId: string }[] }[];
}

export interface UpdateLeagueSettingsPayload {
  name?: string | undefined;
  timezone?: string | undefined;
  seasonStartDate?: string | undefined;
  totalWeeks?: number | undefined;
  regularSeasonWeeks?: number | undefined;
  statCorrectionHours?: number | undefined;
  irPassesPerSeason?: number | undefined;
  useLeagueMedian?: boolean | undefined;
}

export interface MatchupsResponse {
  leagueId: string;
  weekNumber: number;
  schedulePending: boolean;
  window?: WeekWindow | undefined;
  rulesetVersion?: number | undefined;
  memberProfiles?: Record<string, MemberProfile> | undefined;
  matchups: WeeklyMatchupResult[];
  cheeringForMe?: CheeringForMeEntry[] | undefined;
}

export interface StandingsResponse {
  leagueId: string;
  includeProvisional?: boolean | undefined;
  schedulePending: boolean;
  memberProfiles: Record<string, MemberProfile>;
  standings: StandingsEntry[];
  playoffBracket: PlayoffBracketPlan | null;
}

export interface InviteSummary {
  inviteId: string;
  leagueId: string;
  maxUses: number;
  usedCount: number;
  expiresAt: string;
  revokedAt?: string | undefined;
  createdAt: string;
}

export interface IngestTokenSummary {
  tokenId: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string | null | undefined;
  revokedAt?: string | null | undefined;
}

export interface PersonalSnapshotEntry {
  userId: string;
  localDate: string;
  steps?: number | undefined;
  sleepMinutes?: number | undefined;
  zone2Minutes?: number | undefined;
  activeMinutes?: number | undefined;
  workoutMinutes?: number | undefined;
  vo2Max?: number | undefined;
  restingHr?: number | undefined;
  provenance: string;
  source?: string | undefined;
  updatedAt?: string | undefined;
}

export interface PersonalWorkoutEntry {
  idempotencyKey: string;
  localDate?: string | undefined;
  type: string;
  startedAt: string;
  durationSec: number;
  provenance: string;
  source?: string | undefined;
}

export interface PersonalMetricsResponse {
  from: string;
  to: string;
  window?: WeekWindow | undefined;
  snapshots: PersonalSnapshotEntry[];
  workouts: PersonalWorkoutEntry[];
}

export type SideScore = MatchupSideScore;
