import type {
  DailyMetricSnapshot,
  MetricCategory,
  Provenance,
  ScheduledWeek,
  ScoringPresetId,
  ScoringRuleset,
  WeekWindow,
  WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";

export type OAuthProvider = "strava" | "fitbit";

export type IngestLockReason = "FINALIZED_WEEK_LOCKED" | "MANUAL_WINDOW_CLOSED";

export interface SnapshotQueryRange {
  minLocalDate?: string | undefined;
  maxLocalDate?: string | undefined;
}

export interface WorkoutQueryRange {
  minStartedAtIso?: string | undefined;
  maxStartedAtIso?: string | undefined;
}

export interface OAuthConnectionRecord {
  connectionId: string;
  userId: string;
  provider: OAuthProvider;
  externalAthleteId: string;
  accessTokenEnc: string;
  refreshTokenEnc: string;
  expiresAtUtc: string;
  scopes: string[];
  connectedAt: string;
  lastSyncedAt?: string | undefined;
  lastSyncStatus?: string | undefined;
}

export interface OAuthStateNonceRecord {
  nonce: string;
  userId: string;
  provider: OAuthProvider;
  redirectUri: string;
  expiresAt: string;
  createdAt: string;
  usedAt?: string | undefined;
}

export interface DeleteUserDataResult {
  snapshotsDeleted: number;
  workoutsDeleted: number;
  tokensDeleted: number;
  oauthConnectionsDeleted: number;
  oauthNoncesDeleted: number;
}

export interface IngestTokenRecord {
  tokenId: string;
  tokenHash: string;
  userId: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string | undefined;
  revokedAt?: string | undefined;
}

export interface IngestTargetDates {
  localDates: readonly string[];
  workoutTimestamps: readonly string[];
}

export interface LeagueMemberProfile {
  uid: string;
  displayName: string;
}

export interface LeagueMemberPreferences {
  timeZone?: string | undefined;
  dayResetHour?: number | undefined;
}

export interface MemberPreferencesPatch {
  displayName?: string | undefined;
  timeZone?: string | null | undefined;
  dayResetHour?: number | null | undefined;
}

export interface DepartedMemberRecord {
  uid: string;
  displayName: string;
  departedAt: string;
  departedFromWeek: number;
  reason?: string | undefined;
}

/**
 * Older league documents may still carry an `isDemo` field from the removed
 * public demo; it is ignored everywhere and never written for new leagues.
 */
export interface LeagueRecord {
  leagueId: string;
  name: string;
  commissionerUid: string;
  memberUids: string[];
  memberProfiles: Record<string, LeagueMemberProfile>;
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
  memberPreferences?: Record<string, LeagueMemberPreferences> | undefined;
  departedMembers?: Record<string, DepartedMemberRecord> | undefined;
  lockedSchedule?: ScheduledWeek[] | undefined;
  scheduleLockedAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export type LeagueSettingsPatch = Partial<
  Pick<
    LeagueRecord,
    | "name"
    | "timezone"
    | "seasonStartDate"
    | "totalWeeks"
    | "regularSeasonWeeks"
    | "statCorrectionHours"
    | "irPassesPerSeason"
    | "useLeagueMedian"
    | "scoringPreset"
    | "maxMembers"
    | "consolationBracketName"
    | "autoRolloverAllyFlex"
  >
>;

export interface LeagueInviteRecord {
  inviteId: string;
  tokenHash: string;
  leagueId: string;
  createdByUid: string;
  createdAt: string;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
  revokedAt?: string | undefined;
  /** Set on the league's one shared invite: the short code, normalized (no hyphen), so the
   * commissioner can copy it again. Per-use minted invites only keep the hash. */
  shareCode?: string | undefined;
}

export interface LeagueRulesetRecord {
  rulesetId: string;
  leagueId: string;
  version: number;
  effectiveFromWeek: number;
  memberUids: string[];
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
  memberUids: string[];
  lockedAt: string;
  updatedAt: string;
}

export interface StoredMatchupRecord {
  matchupId: string;
  leagueId: string;
  weekNumber: number;
  memberUids: string[];
  status: string;
  homeUserId: string;
  awayUserId: string;
  homePoints: number;
  awayPoints: number;
  finalWinnerId: string | null;
  updatedAt: string;
}

export const ALLOWED_MESSAGE_REACTIONS = ["🔥", "💪", "😴", "🏆", "👀", "👏"] as const;

export type AllowedMessageReaction = (typeof ALLOWED_MESSAGE_REACTIONS)[number];

export interface LeagueMessageRecord {
  messageId: string;
  leagueId: string;
  memberUids: string[];
  authorUid: string;
  authorName: string;
  weekNumber?: number | undefined;
  body: string;
  reactions: Record<string, string[]>;
  createdAt: string;
}

export type JoinInviteOutcome =
  | { ok: true; alreadyMember: boolean; league: LeagueRecord }
  | {
      ok: false;
      code:
        | "INVITE_INVALID"
        | "INVITE_REVOKED"
        | "INVITE_EXPIRED"
        | "INVITE_EXHAUSTED"
        | "SCHEDULE_LOCKED"
        | "LEAGUE_FULL"
        | "LEAGUE_NOT_FOUND";
      message: string;
    };

export type ApplyIrOutcome =
  | { ok: true; league: LeagueRecord }
  | { ok: false; code: "LEAGUE_NOT_FOUND" | "FORBIDDEN" | "IR_ALREADY_USED" | "IR_LIMIT_REACHED" };

export interface CreateNextRulesetParams {
  leagueId: string;
  effectiveFromWeek: number;
  currentWeekNumber: number;
  rulesetPatch: Partial<ScoringRuleset>;
  scoringPreset?: ScoringPresetId | undefined;
  createdByUid: string;
  createdAt: string;
}

export type CreateRulesetOutcome =
  | { ok: true; record: LeagueRulesetRecord }
  | {
      ok: false;
      code: "LEAGUE_NOT_FOUND" | "IMMUTABLE_PAST_WEEK_RULESET" | "INVALID_RULESET";
      message: string;
    };

export function resolveRulesetForWeek(
  rulesets: readonly LeagueRulesetRecord[],
  weekNumber: number,
): LeagueRulesetRecord | undefined {
  const ordered = [...rulesets].sort(
    (a, b) => b.effectiveFromWeek - a.effectiveFromWeek || b.version - a.version,
  );
  return ordered.find((rec) => rec.effectiveFromWeek <= weekNumber) ?? ordered[ordered.length - 1];
}

export interface MessageReportRecord {
  reportId: string;
  leagueId: string;
  messageId: string;
  authorUid: string;
  reporterUid: string;
  reason: string | null;
  createdAt: string;
}

export interface BlockedUserRecord {
  blockedUid: string;
  displayName: string;
  blockedAt: string;
}

/**
 * Account-wide manager profile. Set once in Settings and applied to every league the user is in
 * (team name always; timezone/day reset only where the season has not started yet).
 */
export interface UserProfileRecord {
  uid: string;
  teamName: string | null;
  timeZone: string | null;
  dayResetHour: number | null;
  /** Phone-app notification switches (Settings → Notifications). All default on. */
  notifications: UserNotificationPrefs;
  updatedAt: string;
}

/** Which push notifications the phone app may send this user. Sending is not implemented yet. */
export interface UserNotificationPrefs {
  allyReminder: boolean;
  weeklyResult: boolean;
  syncProblem: boolean;
}

export const NOTIFICATION_PREF_KEYS = ["allyReminder", "weeklyResult", "syncProblem"] as const;

export const DEFAULT_NOTIFICATION_PREFS: Readonly<UserNotificationPrefs> = Object.freeze({
  allyReminder: true,
  weeklyResult: true,
  syncProblem: true,
});

/** Fills missing or malformed switches with the default (on). */
export function normalizeNotificationPrefs(raw: unknown): UserNotificationPrefs {
  const rec = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: UserNotificationPrefs = { ...DEFAULT_NOTIFICATION_PREFS };
  for (const key of NOTIFICATION_PREF_KEYS) {
    if (typeof rec[key] === "boolean") out[key] = rec[key];
  }
  return out;
}

export interface DeleteUserAccountResult {
  dataDeleted: DeleteUserDataResult;
  leaguesDeleted: number;
  leaguesExited: number;
  messagesDeleted: number;
  blocksDeleted: number;
}

export interface AppStore {
  upsertDailySnapshot(snapshot: DailyMetricSnapshot): Promise<void>;
  upsertWorkout(workout: WorkoutEvent): Promise<void>;
  deleteWorkout(idempotencyKey: string, userId: string): Promise<boolean>;
  listWorkoutsByKeys(idempotencyKeys: readonly string[], userId: string): Promise<WorkoutEvent[]>;
  listUserSnapshots(userId: string): Promise<DailyMetricSnapshot[]>;
  listUserWorkouts(userId: string): Promise<WorkoutEvent[]>;
  listSnapshotsForUsers(
    userIds: readonly string[],
    range?: SnapshotQueryRange,
  ): Promise<DailyMetricSnapshot[]>;
  listWorkoutsForUsers(
    userIds: readonly string[],
    range?: WorkoutQueryRange,
  ): Promise<WorkoutEvent[]>;
  isIngestTargetLockedForUser(
    userId: string,
    target: IngestTargetDates,
    nowUtcIso: string,
    options?: { provenance?: Provenance },
  ): Promise<IngestLockReason | null>;
  listFinalizedMemberWindows(userId: string, nowUtcIso: string): Promise<WeekWindow[]>;

  createIngestToken(record: IngestTokenRecord): Promise<void>;
  listIngestTokens(userId: string): Promise<IngestTokenRecord[]>;
  findActiveIngestTokenByHash(tokenHash: string): Promise<IngestTokenRecord | null>;
  touchIngestToken(tokenId: string, usedAtIso: string): Promise<void>;
  revokeIngestToken(tokenId: string, userId: string, revokedAtIso: string): Promise<boolean>;

  createOAuthStateNonce(record: OAuthStateNonceRecord): Promise<void>;
  consumeOAuthStateNonce(
    nonce: string,
    userId: string,
    provider: OAuthProvider,
    nowUtcIso: string,
  ): Promise<"ok" | "not_found" | "used" | "expired" | "mismatch">;
  upsertOAuthConnection(record: OAuthConnectionRecord): Promise<void>;
  getOAuthConnection(
    userId: string,
    provider: OAuthProvider,
  ): Promise<OAuthConnectionRecord | null>;
  listOAuthConnections(userId: string): Promise<OAuthConnectionRecord[]>;
  deleteOAuthConnection(userId: string, provider: OAuthProvider): Promise<boolean>;

  deleteAllUserData(userId: string): Promise<DeleteUserDataResult>;

  createLeagueWithRuleset(league: LeagueRecord, initialRuleset: LeagueRulesetRecord): Promise<void>;
  getLeagueById(leagueId: string): Promise<LeagueRecord | null>;
  listLeaguesForUser(userId: string): Promise<LeagueRecord[]>;
  updateMemberDisplayName(
    leagueId: string,
    userId: string,
    displayName: string,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null>;
  updateMemberPreferences(
    leagueId: string,
    userId: string,
    patch: MemberPreferencesPatch,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null>;
  updateLeagueSettings(
    leagueId: string,
    patch: LeagueSettingsPatch,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null>;
  lockLeagueSchedule(leagueId: string, lockedAtIso: string): Promise<LeagueRecord | null>;
  removeMemberFromLeague(
    leagueId: string,
    userId: string,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null>;
  dropMemberMidSeason(params: {
    leagueId: string;
    userId: string;
    departedFromWeek: number;
    reason?: string | undefined;
    updatedAtIso: string;
  }): Promise<LeagueRecord | null>;
  deleteLeague(leagueId: string): Promise<boolean>;

  createLeagueInvite(invite: LeagueInviteRecord): Promise<void>;
  getInvitePreviewByTokenHash(
    tokenHash: string,
  ): Promise<{ invite: LeagueInviteRecord; league: LeagueRecord } | null>;
  listLeagueInvites(leagueId: string): Promise<LeagueInviteRecord[]>;
  revokeLeagueInvite(inviteId: string, leagueId: string, revokedAtIso: string): Promise<boolean>;
  joinLeagueWithInvite(params: {
    tokenHash: string;
    userId: string;
    displayName: string;
    nowUtcIso: string;
    maxMembers?: number;
  }): Promise<JoinInviteOutcome>;

  listLeagueRulesets(leagueId: string): Promise<LeagueRulesetRecord[]>;
  createNextLeagueRuleset(params: CreateNextRulesetParams): Promise<CreateRulesetOutcome>;

  upsertAllyPick(pick: AllyPickRecord): Promise<void>;
  listAllyPicksForLeague(leagueId: string): Promise<AllyPickRecord[]>;

  applyIrPass(
    leagueId: string,
    userId: string,
    weekNumber: number,
    nowUtcIso: string,
  ): Promise<ApplyIrOutcome>;

  upsertWeeklyMatchups(records: readonly StoredMatchupRecord[]): Promise<void>;
  listWeeklyMatchupsForLeague(leagueId: string): Promise<StoredMatchupRecord[]>;

  createLeagueMessage(message: LeagueMessageRecord): Promise<LeagueMessageRecord | null>;
  listLeagueMessages(
    leagueId: string,
    options?: { weekNumber?: number | undefined; limit?: number | undefined },
  ): Promise<LeagueMessageRecord[]>;
  toggleLeagueMessageReaction(params: {
    leagueId: string;
    messageId: string;
    userId: string;
    emoji: AllowedMessageReaction;
  }): Promise<LeagueMessageRecord | null>;
  deleteLeagueMessage(params: {
    leagueId: string;
    messageId: string;
    actorUid: string;
  }): Promise<"deleted" | "not_found" | "forbidden">;
  getLeagueMessageById(leagueId: string, messageId: string): Promise<LeagueMessageRecord | null>;
  transferLeagueCommissioner(
    leagueId: string,
    nextCommissionerUid: string,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null>;
  deleteUserSocialData(userId: string): Promise<{ messagesDeleted: number; blocksDeleted: number }>;
  createMessageReport(report: MessageReportRecord): Promise<void>;
  blockUser(params: {
    blockerUid: string;
    blockedUid: string;
    displayName: string;
    blockedAt: string;
  }): Promise<BlockedUserRecord>;
  unblockUser(blockerUid: string, blockedUid: string): Promise<boolean>;
  listBlockedUsers(blockerUid: string): Promise<BlockedUserRecord[]>;
  getUserProfile(uid: string): Promise<UserProfileRecord | null>;
  upsertUserProfile(profile: UserProfileRecord): Promise<void>;
  deleteUserProfile(uid: string): Promise<boolean>;
}
