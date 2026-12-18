import type {
  DailyMetricSnapshot,
  MetricCategory,
  Provenance,
  ScheduledWeek,
  ScoringRuleset,
  WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";

export type OAuthProvider = "strava" | "fitbit";

export type IngestLockReason = "FINALIZED_WEEK_LOCKED" | "MANUAL_WINDOW_CLOSED";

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

export interface LeagueRecord {
  leagueId: string;
  name: string;
  commissionerUid: string;
  memberUids: string[];
  memberProfiles: Record<string, LeagueMemberProfile>;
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

export interface AppStore {
  upsertDailySnapshot(snapshot: DailyMetricSnapshot): Promise<void>;
  upsertWorkout(workout: WorkoutEvent): Promise<void>;
  deleteWorkout(idempotencyKey: string, userId: string): Promise<boolean>;
  listWorkoutsByKeys(idempotencyKeys: readonly string[], userId: string): Promise<WorkoutEvent[]>;
  listUserSnapshots(userId: string): Promise<DailyMetricSnapshot[]>;
  listUserWorkouts(userId: string): Promise<WorkoutEvent[]>;
  listSnapshotsForUsers(userIds: readonly string[]): Promise<DailyMetricSnapshot[]>;
  listWorkoutsForUsers(userIds: readonly string[]): Promise<WorkoutEvent[]>;
  isIngestTargetLockedForUser(
    userId: string,
    target: IngestTargetDates,
    nowUtcIso: string,
    options?: { provenance?: Provenance },
  ): Promise<IngestLockReason | null>;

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
}
