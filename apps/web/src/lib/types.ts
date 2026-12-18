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

export interface MatchupsResponse {
  leagueId: string;
  weekNumber: number;
  schedulePending: boolean;
  window?: WeekWindow | undefined;
  rulesetVersion?: number | undefined;
  memberProfiles?: Record<string, MemberProfile> | undefined;
  matchups: WeeklyMatchupResult[];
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

export type SideScore = MatchupSideScore;
