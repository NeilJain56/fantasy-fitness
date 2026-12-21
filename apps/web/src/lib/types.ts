import type {
  MatchupSideScore,
  MetricCategory,
  PlayoffBracketPlan,
  ScoringPresetId,
  ScoringRuleset,
  StandingsEntry,
  SyncTrustSummary,
  WeeklyMatchupResult,
  WeekWindow,
} from "@fantasy-fitness/scoring-engine";

export type AppTab = "leagues" | "matchup" | "ally-sync" | "standings" | "settings";

export type SyncVerificationMethod = "oauth" | "watch_token" | "snapshot";
export type WatchSyncSource = "apple_healthkit" | "health_connect";
export type SyncConnectionStatus = "verified" | "token_only_no_data" | "not_connected";

export interface SyncLatestPull {
  localDate: string;
  source: WatchSyncSource;
  steps: number;
  sleepMinutes: number;
  zone2Minutes: number;
  activeMinutes: number;
  workoutCount: number;
  restingHr: number | null;
  vo2Max: number | null;
}

export interface SyncVerificationStatus {
  checkedAt: string;
  status: SyncConnectionStatus;
  verified: boolean;
  activeSource: WatchSyncSource | null;
  activeDeviceLabel: string | null;
  lastDeviceSyncAt: string | null;
  watchSnapshotCount: number;
  watchWorkoutCount: number;
  latestPull: SyncLatestPull | null;
  // Backwards-compatible summary fields
  methods: SyncVerificationMethod[];
  connectedProviders: OAuthProvider[];
  verifiedTokenCount: number;
  realSnapshotCount: number;
  latestSnapshotDate: string | null;
  latestProvenance: string | null;
  verifiedAt: string | null;
}

export type OAuthProvider = "strava" | "fitbit";

export const ALLOWED_MESSAGE_REACTIONS = ["🔥", "💪", "😴", "🏆", "👀", "👏"] as const;
export type AllowedMessageReaction = (typeof ALLOWED_MESSAGE_REACTIONS)[number];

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
  hostMode?: "app" | "demo" | undefined;
  urls?:
    | {
        appUrl: string;
        demoUrl: string;
        siteUrl: string;
      }
    | undefined;
  features: {
    demoMode: boolean;
    appleWatchShortcuts: boolean;
    appleShortcutUrl?: string | null | undefined;
    /** Staging/local only: server allows mock watch data (ENABLE_MOCK_WATCH). */
    mockWatch?: boolean | undefined;
    oauth?:
      | {
          strava: boolean;
          fitbit: boolean;
        }
      | undefined;
    mobileApps?:
      | {
          iosAppUrl: string | null;
          androidAppUrl: string | null;
        }
      | undefined;
  };
}

export interface MemberProfile {
  uid: string;
  displayName: string;
}

export interface MemberPreferencesRecord {
  timeZone?: string | undefined;
  dayResetHour?: number | undefined;
}

export interface DepartedMemberRecord {
  uid: string;
  displayName: string;
  departedFromWeek: number;
  droppedAt: string;
  reason?: string | undefined;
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
  scoringPreset?: ScoringPresetId | undefined;
  maxMembers?: number | undefined;
  consolationBracketName?: string | undefined;
  autoRolloverAllyFlex?: boolean | undefined;
  memberPreferences?: Record<string, MemberPreferencesRecord> | undefined;
  departedMembers?: Record<string, DepartedMemberRecord> | undefined;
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
  scoringPreset?: ScoringPresetId | undefined;
  maxMembers?: number | undefined;
  consolationBracketName?: string | undefined;
  autoRolloverAllyFlex?: boolean | undefined;
}

/** Account-wide manager profile (`/api/me/profile`); applies to every league the user is in. */
export interface UserProfileRecord {
  uid: string;
  teamName: string | null;
  timeZone: string | null;
  dayResetHour: number | null;
  /** Phone-app notification switches (absent from older API responses: treat as all on). */
  notifications?: NotificationPrefs | undefined;
  /** ISO timestamp, or "" when the profile has never been saved. */
  updatedAt: string;
}

export interface NotificationPrefs {
  allyReminder: boolean;
  weeklyResult: boolean;
  syncProblem: boolean;
}

export interface UserProfilePatch {
  teamName?: string | undefined;
  timeZone?: string | null | undefined;
  dayResetHour?: number | null | undefined;
  notifications?: Partial<NotificationPrefs> | undefined;
}

export interface UpdateUserProfileResponse {
  profile: UserProfileRecord;
  leaguesUpdated: number;
  /** Leagues whose season already started; time zone / reset hour were not applied there. */
  lockedLeagueIds: string[];
}

export interface MemberPreferencesPatch {
  displayName?: string | undefined;
  timeZone?: string | null | undefined;
  dayResetHour?: number | null | undefined;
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
  consolationBracketName?: string | undefined;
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

export interface OAuthConnectionSummary {
  provider: OAuthProvider;
  connectedAt: string;
  lastSyncedAt: string | null;
  lastSyncStatus: string | null;
  scopes: string[];
  externalAthleteId: string;
}

export interface OAuthConnectionsResponse {
  available: {
    strava: boolean;
    fitbit: boolean;
  };
  connections: OAuthConnectionSummary[];
}

export interface LeagueMessageRecord {
  messageId: string;
  leagueId: string;
  authorUid: string;
  authorName: string;
  weekNumber?: number | undefined;
  body: string;
  reactions: Record<string, string[]>;
  createdAt: string;
}

export interface IrPreviewResponse {
  leagueId: string;
  weekNumber: number;
  windowStatus: "upcoming" | "live" | "correcting" | "final";
  locksAtUtc: string;
  irPassesPerSeason: number;
  usedWeeks: number[];
  remainingPasses: number;
  trailingOwnTotals: number[];
  usesLeagueMedianFallback: boolean;
  fallbackFloorPoints: number;
  projectedFloorPoints: number;
  canApply: boolean;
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
export type { SyncTrustSummary };

export interface BlockedUserRecord {
  blockedUid: string;
  displayName: string;
  blockedAt: string;
}
