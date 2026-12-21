import {
  buildMemberWeekWindow,
  buildSeasonWeeks,
  type DailyMetricSnapshot,
  DEFAULT_SCORING_RULESET,
  generateRegularSeasonSchedule,
  getMatchupWindowStatus,
  isLocalDateInWeek,
  isTimestampInWeek,
  type Provenance,
  replaceDepartedMemberInSchedule,
  SCORING_PRESETS,
  type ScoringRuleset,
  validateScoringRuleset,
  type WeekWindow,
  type WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";
import {
  type AllowedMessageReaction,
  type AllyPickRecord,
  type ApplyIrOutcome,
  type AppStore,
  type BlockedUserRecord,
  type CreateNextRulesetParams,
  type CreateRulesetOutcome,
  type DeleteUserDataResult,
  type DepartedMemberRecord,
  type IngestLockReason,
  type IngestTargetDates,
  type IngestTokenRecord,
  type JoinInviteOutcome,
  type LeagueInviteRecord,
  type LeagueMemberPreferences,
  type LeagueMessageRecord,
  type LeagueRecord,
  type LeagueRulesetRecord,
  type LeagueSettingsPatch,
  type MemberPreferencesPatch,
  type MessageReportRecord,
  normalizeNotificationPrefs,
  type OAuthConnectionRecord,
  type OAuthProvider,
  type OAuthStateNonceRecord,
  resolveRulesetForWeek,
  type SnapshotQueryRange,
  type StoredMatchupRecord,
  type UserProfileRecord,
  type WorkoutQueryRange,
} from "./store.js";

function cloneLeague(league: LeagueRecord): LeagueRecord {
  const irUsageCopy: Record<string, number[]> = {};
  for (const [uid, weeks] of Object.entries(league.irUsageByUser)) {
    irUsageCopy[uid] = [...weeks];
  }
  const profileCopy: Record<string, { uid: string; displayName: string }> = {};
  for (const [uid, profile] of Object.entries(league.memberProfiles)) {
    profileCopy[uid] = { ...profile };
  }
  const prefCopy: Record<string, LeagueMemberPreferences> = {};
  if (league.memberPreferences) {
    for (const [uid, pref] of Object.entries(league.memberPreferences)) {
      prefCopy[uid] = { ...pref };
    }
  }
  const departedCopy: Record<string, DepartedMemberRecord> = {};
  if (league.departedMembers) {
    for (const [uid, departed] of Object.entries(league.departedMembers)) {
      departedCopy[uid] = { ...departed };
    }
  }
  return {
    ...league,
    memberUids: [...league.memberUids],
    memberProfiles: profileCopy,
    irUsageByUser: irUsageCopy,
    ...(league.memberPreferences ? { memberPreferences: prefCopy } : {}),
    ...(league.departedMembers ? { departedMembers: departedCopy } : {}),
    ...(league.lockedSchedule
      ? {
          lockedSchedule: league.lockedSchedule.map((wk) => ({
            weekNumber: wk.weekNumber,
            matchups: wk.matchups.map((m) => ({ ...m })),
          })),
        }
      : {}),
  };
}

function cloneMessage(message: LeagueMessageRecord): LeagueMessageRecord {
  const reactionsCopy: Record<string, string[]> = {};
  for (const [emoji, uids] of Object.entries(message.reactions)) {
    reactionsCopy[emoji] = [...uids];
  }
  return {
    ...message,
    memberUids: [...message.memberUids],
    reactions: reactionsCopy,
  };
}

export class InMemoryAppStore implements AppStore {
  private readonly snapshots = new Map<string, DailyMetricSnapshot>();
  private readonly workouts = new Map<string, WorkoutEvent>();
  private readonly tokensById = new Map<string, IngestTokenRecord>();
  private readonly tokenIdByHash = new Map<string, string>();
  private readonly userWeekWindows = new Map<string, WeekWindow[]>();
  private readonly leagues = new Map<string, LeagueRecord>();
  private readonly invitesByHash = new Map<string, LeagueInviteRecord>();
  private readonly rulesetsById = new Map<string, LeagueRulesetRecord>();
  private readonly allyPicksById = new Map<string, AllyPickRecord>();
  private readonly matchupsById = new Map<string, StoredMatchupRecord>();
  private readonly messagesById = new Map<string, LeagueMessageRecord>();
  private readonly messageReportsById = new Map<string, MessageReportRecord>();
  private readonly userBlocks = new Map<
    string,
    { blockerUid: string; blockedUid: string; displayName: string; blockedAt: string }
  >();
  private readonly userProfiles = new Map<string, UserProfileRecord>();
  private readonly oauthConnectionsById = new Map<string, OAuthConnectionRecord>();
  private readonly oauthNoncesById = new Map<string, OAuthStateNonceRecord>();

  setUserWeekWindows(userId: string, windows: readonly WeekWindow[]): void {
    this.userWeekWindows.set(userId, [...windows]);
  }

  async upsertDailySnapshot(snapshot: DailyMetricSnapshot): Promise<void> {
    this.snapshots.set(snapshot.idempotencyKey, { ...snapshot });
  }

  async upsertWorkout(workout: WorkoutEvent): Promise<void> {
    this.workouts.set(workout.idempotencyKey, { ...workout });
  }

  async deleteWorkout(idempotencyKey: string, userId: string): Promise<boolean> {
    const existing = this.workouts.get(idempotencyKey);
    if (!existing || existing.userId !== userId) {
      return false;
    }
    this.workouts.delete(idempotencyKey);
    return true;
  }

  async listWorkoutsByKeys(
    idempotencyKeys: readonly string[],
    userId: string,
  ): Promise<WorkoutEvent[]> {
    const out: WorkoutEvent[] = [];
    for (const key of idempotencyKeys) {
      const existing = this.workouts.get(key);
      if (existing && existing.userId === userId) {
        out.push({ ...existing });
      }
    }
    return out;
  }

  async listUserSnapshots(userId: string): Promise<DailyMetricSnapshot[]> {
    return this.listSnapshotsForUsers([userId]);
  }

  async listUserWorkouts(userId: string): Promise<WorkoutEvent[]> {
    return this.listWorkoutsForUsers([userId]);
  }

  async listSnapshotsForUsers(
    userIds: readonly string[],
    range?: SnapshotQueryRange,
  ): Promise<DailyMetricSnapshot[]> {
    const allowed = new Set(userIds);
    const out: DailyMetricSnapshot[] = [];
    for (const snap of this.snapshots.values()) {
      if (!allowed.has(snap.userId)) {
        continue;
      }
      if (range?.minLocalDate && snap.localDate < range.minLocalDate) {
        continue;
      }
      if (range?.maxLocalDate && snap.localDate > range.maxLocalDate) {
        continue;
      }
      out.push({ ...snap });
    }
    return out;
  }

  async listWorkoutsForUsers(
    userIds: readonly string[],
    range?: WorkoutQueryRange,
  ): Promise<WorkoutEvent[]> {
    const allowed = new Set(userIds);
    const minMs = range?.minStartedAtIso ? Date.parse(range.minStartedAtIso) : Number.NaN;
    const maxMs = range?.maxStartedAtIso ? Date.parse(range.maxStartedAtIso) : Number.NaN;
    const out: WorkoutEvent[] = [];
    for (const workout of this.workouts.values()) {
      if (!allowed.has(workout.userId)) {
        continue;
      }
      if (Number.isFinite(minMs) || Number.isFinite(maxMs)) {
        const startedMs = Date.parse(workout.startedAt);
        if (Number.isFinite(minMs) && startedMs < minMs) {
          continue;
        }
        if (Number.isFinite(maxMs) && startedMs > maxMs) {
          continue;
        }
      }
      out.push({ ...workout });
    }
    return out;
  }

  async isIngestTargetLockedForUser(
    userId: string,
    target: IngestTargetDates,
    nowUtcIso: string,
    options?: { provenance?: Provenance },
  ): Promise<IngestLockReason | null> {
    const windowPairs: { rawWindow: WeekWindow; memberWindow: WeekWindow }[] = (
      this.userWeekWindows.get(userId) ?? []
    ).map((w) => ({ rawWindow: w, memberWindow: w }));
    for (const league of this.leagues.values()) {
      if (league.memberUids.includes(userId)) {
        const leagueWindows = buildSeasonWeeks({
          seasonStartDate: league.seasonStartDate,
          totalWeeks: league.totalWeeks,
          timeZone: league.timezone,
          statCorrectionHours: league.statCorrectionHours,
        });
        const pref = league.memberPreferences?.[userId];
        for (const w of leagueWindows) {
          windowPairs.push({
            rawWindow: w,
            memberWindow:
              pref && (pref.timeZone !== undefined || pref.dayResetHour !== undefined)
                ? buildMemberWeekWindow(w, pref.timeZone ?? league.timezone, pref.dayResetHour ?? 0)
                : w,
          });
        }
      }
    }

    const isManual = options?.provenance === "manual";
    let sawManualLock = false;
    for (const { rawWindow, memberWindow } of windowPairs) {
      const rawStatus = getMatchupWindowStatus(rawWindow, nowUtcIso);
      const memberStatus = getMatchupWindowStatus(memberWindow, nowUtcIso);
      const hitsTarget =
        target.localDates.some((localDate) => isLocalDateInWeek(localDate, memberWindow)) ||
        target.workoutTimestamps.some((ts) => isTimestampInWeek(ts, memberWindow));
      if (!hitsTarget) {
        continue;
      }
      if (rawStatus === "final") {
        return "FINALIZED_WEEK_LOCKED";
      }
      if (isManual && (memberStatus === "correcting" || memberStatus === "final")) {
        sawManualLock = true;
      }
    }
    return sawManualLock ? "MANUAL_WINDOW_CLOSED" : null;
  }

  async listFinalizedMemberWindows(userId: string, nowUtcIso: string): Promise<WeekWindow[]> {
    const finalized: WeekWindow[] = [];
    for (const w of this.userWeekWindows.get(userId) ?? []) {
      if (getMatchupWindowStatus(w, nowUtcIso) === "final") {
        finalized.push(w);
      }
    }
    for (const league of this.leagues.values()) {
      if (!league.memberUids.includes(userId)) continue;
      const pref = league.memberPreferences?.[userId];
      const leagueWindows = buildSeasonWeeks({
        seasonStartDate: league.seasonStartDate,
        totalWeeks: league.totalWeeks,
        timeZone: league.timezone,
        statCorrectionHours: league.statCorrectionHours,
      });
      for (const rawWindow of leagueWindows) {
        if (getMatchupWindowStatus(rawWindow, nowUtcIso) !== "final") continue;
        finalized.push(
          pref && (pref.timeZone !== undefined || pref.dayResetHour !== undefined)
            ? buildMemberWeekWindow(
                rawWindow,
                pref.timeZone ?? league.timezone,
                pref.dayResetHour ?? 0,
              )
            : rawWindow,
        );
      }
    }
    return finalized;
  }

  async createIngestToken(record: IngestTokenRecord): Promise<void> {
    this.tokensById.set(record.tokenId, { ...record });
    this.tokenIdByHash.set(record.tokenHash, record.tokenId);
  }

  async listIngestTokens(userId: string): Promise<IngestTokenRecord[]> {
    const out: IngestTokenRecord[] = [];
    for (const record of this.tokensById.values()) {
      if (record.userId === userId) {
        out.push({ ...record });
      }
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  }

  async findActiveIngestTokenByHash(tokenHash: string): Promise<IngestTokenRecord | null> {
    const tokenId = this.tokenIdByHash.get(tokenHash);
    if (!tokenId) {
      return null;
    }
    const record = this.tokensById.get(tokenId);
    if (!record || record.revokedAt !== undefined) {
      return null;
    }
    return { ...record };
  }

  async touchIngestToken(tokenId: string, usedAtIso: string): Promise<void> {
    const record = this.tokensById.get(tokenId);
    if (record && record.revokedAt === undefined) {
      record.lastUsedAt = usedAtIso;
    }
  }

  async revokeIngestToken(tokenId: string, userId: string, revokedAtIso: string): Promise<boolean> {
    const record = this.tokensById.get(tokenId);
    if (!record || record.userId !== userId) {
      return false;
    }
    if (record.revokedAt === undefined) {
      record.revokedAt = revokedAtIso;
    }
    return true;
  }

  async createOAuthStateNonce(record: OAuthStateNonceRecord): Promise<void> {
    this.oauthNoncesById.set(record.nonce, { ...record });
  }

  async consumeOAuthStateNonce(
    nonce: string,
    userId: string,
    provider: OAuthProvider,
    nowUtcIso: string,
  ): Promise<"ok" | "not_found" | "used" | "expired" | "mismatch"> {
    const existing = this.oauthNoncesById.get(nonce);
    if (!existing) {
      return "not_found";
    }
    if (existing.userId !== userId || existing.provider !== provider) {
      return "mismatch";
    }
    if (existing.usedAt !== undefined) {
      return "used";
    }
    if (Date.parse(nowUtcIso) >= Date.parse(existing.expiresAt)) {
      return "expired";
    }
    existing.usedAt = nowUtcIso;
    return "ok";
  }

  async upsertOAuthConnection(record: OAuthConnectionRecord): Promise<void> {
    this.oauthConnectionsById.set(record.connectionId, {
      ...record,
      scopes: [...record.scopes],
    });
  }

  async getOAuthConnection(
    userId: string,
    provider: OAuthProvider,
  ): Promise<OAuthConnectionRecord | null> {
    const rec = this.oauthConnectionsById.get(`${userId}_${provider}`);
    return rec ? { ...rec, scopes: [...rec.scopes] } : null;
  }

  async listOAuthConnections(userId: string): Promise<OAuthConnectionRecord[]> {
    const out: OAuthConnectionRecord[] = [];
    for (const rec of this.oauthConnectionsById.values()) {
      if (rec.userId === userId) {
        out.push({ ...rec, scopes: [...rec.scopes] });
      }
    }
    return out.sort((a, b) => a.provider.localeCompare(b.provider));
  }

  async deleteOAuthConnection(userId: string, provider: OAuthProvider): Promise<boolean> {
    const key = `${userId}_${provider}`;
    const existing = this.oauthConnectionsById.get(key);
    if (!existing || existing.userId !== userId) {
      return false;
    }
    return this.oauthConnectionsById.delete(key);
  }

  async deleteAllUserData(userId: string): Promise<DeleteUserDataResult> {
    let snapshotsDeleted = 0;
    for (const [k, snap] of this.snapshots.entries()) {
      if (snap.userId === userId) {
        this.snapshots.delete(k);
        snapshotsDeleted += 1;
      }
    }
    let workoutsDeleted = 0;
    for (const [k, w] of this.workouts.entries()) {
      if (w.userId === userId) {
        this.workouts.delete(k);
        workoutsDeleted += 1;
      }
    }
    let tokensDeleted = 0;
    for (const [k, tok] of this.tokensById.entries()) {
      if (tok.userId === userId) {
        this.tokensById.delete(k);
        this.tokenIdByHash.delete(tok.tokenHash);
        tokensDeleted += 1;
      }
    }
    let oauthConnectionsDeleted = 0;
    for (const [k, conn] of this.oauthConnectionsById.entries()) {
      if (conn.userId === userId) {
        this.oauthConnectionsById.delete(k);
        oauthConnectionsDeleted += 1;
      }
    }
    let oauthNoncesDeleted = 0;
    for (const [k, nonce] of this.oauthNoncesById.entries()) {
      if (nonce.userId === userId) {
        this.oauthNoncesById.delete(k);
        oauthNoncesDeleted += 1;
      }
    }
    return {
      snapshotsDeleted,
      workoutsDeleted,
      tokensDeleted,
      oauthConnectionsDeleted,
      oauthNoncesDeleted,
    };
  }

  async createLeagueWithRuleset(
    league: LeagueRecord,
    initialRuleset: LeagueRulesetRecord,
  ): Promise<void> {
    this.leagues.set(league.leagueId, cloneLeague(league));
    this.rulesetsById.set(initialRuleset.rulesetId, {
      ...initialRuleset,
      memberUids: [...initialRuleset.memberUids],
      ruleset: { ...initialRuleset.ruleset },
    });
  }

  async getLeagueById(leagueId: string): Promise<LeagueRecord | null> {
    const league = this.leagues.get(leagueId);
    return league ? cloneLeague(league) : null;
  }

  async listLeaguesForUser(userId: string): Promise<LeagueRecord[]> {
    const out: LeagueRecord[] = [];
    for (const league of this.leagues.values()) {
      if (league.memberUids.includes(userId)) {
        out.push(cloneLeague(league));
      }
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  }

  async updateMemberDisplayName(
    leagueId: string,
    userId: string,
    displayName: string,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null> {
    return this.updateMemberPreferences(leagueId, userId, { displayName }, updatedAtIso);
  }

  async updateMemberPreferences(
    leagueId: string,
    userId: string,
    patch: MemberPreferencesPatch,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null> {
    const league = this.leagues.get(leagueId);
    if (!league?.memberUids.includes(userId)) {
      return null;
    }
    if (patch.displayName !== undefined) {
      league.memberProfiles[userId] = { uid: userId, displayName: patch.displayName };
    }
    if (patch.timeZone !== undefined || patch.dayResetHour !== undefined) {
      const nextPrefs: Record<string, LeagueMemberPreferences> = {
        ...(league.memberPreferences ?? {}),
      };
      const current: LeagueMemberPreferences = { ...(nextPrefs[userId] ?? {}) };
      if (patch.timeZone === null) {
        delete current.timeZone;
      } else if (patch.timeZone !== undefined) {
        current.timeZone = patch.timeZone;
      }
      if (patch.dayResetHour === null) {
        delete current.dayResetHour;
      } else if (patch.dayResetHour !== undefined) {
        current.dayResetHour = patch.dayResetHour;
      }
      if (current.timeZone === undefined && current.dayResetHour === undefined) {
        delete nextPrefs[userId];
      } else {
        nextPrefs[userId] = current;
      }
      league.memberPreferences = nextPrefs;
    }
    league.updatedAt = updatedAtIso;
    return cloneLeague(league);
  }

  async updateLeagueSettings(
    leagueId: string,
    patch: LeagueSettingsPatch,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null> {
    const league = this.leagues.get(leagueId);
    if (!league) {
      return null;
    }
    if (patch.name !== undefined) league.name = patch.name;
    if (patch.timezone !== undefined) league.timezone = patch.timezone;
    if (patch.seasonStartDate !== undefined) league.seasonStartDate = patch.seasonStartDate;
    if (patch.totalWeeks !== undefined) league.totalWeeks = patch.totalWeeks;
    if (patch.regularSeasonWeeks !== undefined) {
      league.regularSeasonWeeks = patch.regularSeasonWeeks;
    }
    if (patch.statCorrectionHours !== undefined) {
      league.statCorrectionHours = patch.statCorrectionHours;
    }
    if (patch.irPassesPerSeason !== undefined) {
      league.irPassesPerSeason = patch.irPassesPerSeason;
    }
    if (patch.useLeagueMedian !== undefined) {
      league.useLeagueMedian = patch.useLeagueMedian;
    }
    if (patch.scoringPreset !== undefined) {
      league.scoringPreset = patch.scoringPreset;
    }
    if (patch.maxMembers !== undefined) {
      league.maxMembers = patch.maxMembers;
    }
    if (patch.consolationBracketName !== undefined) {
      league.consolationBracketName = patch.consolationBracketName;
    }
    if (patch.autoRolloverAllyFlex !== undefined) {
      league.autoRolloverAllyFlex = patch.autoRolloverAllyFlex;
    }
    league.updatedAt = updatedAtIso;
    return cloneLeague(league);
  }

  async lockLeagueSchedule(leagueId: string, lockedAtIso: string): Promise<LeagueRecord | null> {
    const league = this.leagues.get(leagueId);
    if (!league) {
      return null;
    }
    if (league.lockedSchedule && league.lockedSchedule.length > 0) {
      return cloneLeague(league);
    }
    if (league.memberUids.length < 2) {
      return cloneLeague(league);
    }
    league.lockedSchedule = generateRegularSeasonSchedule({
      memberIds: league.memberUids,
      regularSeasonWeeks: league.regularSeasonWeeks,
      useLeagueMedian: league.useLeagueMedian,
      seed: league.scheduleSeed,
    });
    league.scheduleLockedAt = lockedAtIso;
    league.updatedAt = lockedAtIso;
    return cloneLeague(league);
  }

  async removeMemberFromLeague(
    leagueId: string,
    userId: string,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null> {
    const league = this.leagues.get(leagueId);
    if (!league?.memberUids.includes(userId)) {
      return null;
    }
    league.memberUids = league.memberUids.filter((id) => id !== userId);
    delete league.memberProfiles[userId];
    delete league.irUsageByUser[userId];
    if (league.memberPreferences) {
      delete league.memberPreferences[userId];
    }
    league.updatedAt = updatedAtIso;

    for (const ruleset of this.rulesetsById.values()) {
      if (ruleset.leagueId === league.leagueId) {
        ruleset.memberUids = ruleset.memberUids.filter((id) => id !== userId);
      }
    }
    for (const [pickId, pick] of this.allyPicksById.entries()) {
      if (pick.leagueId === league.leagueId) {
        if (pick.pickerId === userId || pick.targetUserId === userId) {
          this.allyPicksById.delete(pickId);
        } else {
          pick.memberUids = pick.memberUids.filter((id) => id !== userId);
        }
      }
    }
    for (const matchup of this.matchupsById.values()) {
      if (matchup.leagueId === league.leagueId) {
        matchup.memberUids = matchup.memberUids.filter((id) => id !== userId);
      }
    }
    for (const msg of this.messagesById.values()) {
      if (msg.leagueId === league.leagueId) {
        msg.memberUids = msg.memberUids.filter((id) => id !== userId);
      }
    }
    return cloneLeague(league);
  }

  async dropMemberMidSeason(params: {
    leagueId: string;
    userId: string;
    departedFromWeek: number;
    reason?: string | undefined;
    updatedAtIso: string;
  }): Promise<LeagueRecord | null> {
    const league = this.leagues.get(params.leagueId);
    if (!league?.memberUids.includes(params.userId) || league.commissionerUid === params.userId) {
      return null;
    }

    const departedDisplayName =
      league.memberProfiles[params.userId]?.displayName ?? "Former Manager";
    const baseSchedule =
      league.lockedSchedule && league.lockedSchedule.length > 0
        ? league.lockedSchedule
        : league.memberUids.length >= 2
          ? generateRegularSeasonSchedule({
              memberIds: league.memberUids,
              regularSeasonWeeks: league.regularSeasonWeeks,
              useLeagueMedian: league.useLeagueMedian,
              seed: league.scheduleSeed,
            })
          : [];
    const nextLockedSchedule = replaceDepartedMemberInSchedule(
      baseSchedule,
      params.userId,
      params.departedFromWeek,
    );

    league.memberUids = league.memberUids.filter((id) => id !== params.userId);
    delete league.memberProfiles[params.userId];
    const priorIr = league.irUsageByUser[params.userId] ?? [];
    const keptIr = priorIr.filter((wk) => wk < params.departedFromWeek);
    if (keptIr.length > 0) {
      league.irUsageByUser[params.userId] = keptIr;
    } else {
      delete league.irUsageByUser[params.userId];
    }
    league.departedMembers = {
      ...(league.departedMembers ?? {}),
      [params.userId]: {
        uid: params.userId,
        displayName: departedDisplayName,
        departedAt: params.updatedAtIso,
        departedFromWeek: params.departedFromWeek,
        ...(params.reason ? { reason: params.reason } : {}),
      },
    };
    league.lockedSchedule = nextLockedSchedule;
    league.scheduleLockedAt ??= params.updatedAtIso;
    league.updatedAt = params.updatedAtIso;

    for (const ruleset of this.rulesetsById.values()) {
      if (ruleset.leagueId === league.leagueId) {
        ruleset.memberUids = ruleset.memberUids.filter((id) => id !== params.userId);
      }
    }
    for (const [pickId, pick] of this.allyPicksById.entries()) {
      if (pick.leagueId === league.leagueId) {
        if (
          pick.weekNumber >= params.departedFromWeek &&
          (pick.pickerId === params.userId || pick.targetUserId === params.userId)
        ) {
          this.allyPicksById.delete(pickId);
        } else {
          pick.memberUids = pick.memberUids.filter((id) => id !== params.userId);
        }
      }
    }
    for (const matchup of this.matchupsById.values()) {
      if (matchup.leagueId === league.leagueId) {
        matchup.memberUids = matchup.memberUids.filter((id) => id !== params.userId);
      }
    }
    for (const msg of this.messagesById.values()) {
      if (msg.leagueId === league.leagueId) {
        msg.memberUids = msg.memberUids.filter((id) => id !== params.userId);
      }
    }
    return cloneLeague(league);
  }

  async deleteLeague(leagueId: string): Promise<boolean> {
    if (!this.leagues.has(leagueId)) {
      return false;
    }
    this.leagues.delete(leagueId);
    for (const [tokenHash, invite] of this.invitesByHash.entries()) {
      if (invite.leagueId === leagueId) {
        this.invitesByHash.delete(tokenHash);
      }
    }
    for (const [id, ruleset] of this.rulesetsById.entries()) {
      if (ruleset.leagueId === leagueId) {
        this.rulesetsById.delete(id);
      }
    }
    for (const [id, pick] of this.allyPicksById.entries()) {
      if (pick.leagueId === leagueId) {
        this.allyPicksById.delete(id);
      }
    }
    for (const [id, matchup] of this.matchupsById.entries()) {
      if (matchup.leagueId === leagueId) {
        this.matchupsById.delete(id);
      }
    }
    for (const [id, msg] of this.messagesById.entries()) {
      if (msg.leagueId === leagueId) {
        this.messagesById.delete(id);
      }
    }
    return true;
  }

  async createLeagueInvite(invite: LeagueInviteRecord): Promise<void> {
    this.invitesByHash.set(invite.tokenHash, { ...invite });
  }

  async getInvitePreviewByTokenHash(
    tokenHash: string,
  ): Promise<{ invite: LeagueInviteRecord; league: LeagueRecord } | null> {
    const invite = this.invitesByHash.get(tokenHash);
    if (!invite) {
      return null;
    }
    const league = this.leagues.get(invite.leagueId);
    if (!league) {
      return null;
    }
    return {
      invite: { ...invite },
      league: cloneLeague(league),
    };
  }

  async listLeagueInvites(leagueId: string): Promise<LeagueInviteRecord[]> {
    const out: LeagueInviteRecord[] = [];
    for (const invite of this.invitesByHash.values()) {
      if (invite.leagueId === leagueId) {
        out.push({ ...invite });
      }
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  }

  async revokeLeagueInvite(
    inviteId: string,
    leagueId: string,
    revokedAtIso: string,
  ): Promise<boolean> {
    for (const invite of this.invitesByHash.values()) {
      if (invite.inviteId === inviteId && invite.leagueId === leagueId) {
        if (invite.revokedAt === undefined) {
          invite.revokedAt = revokedAtIso;
        }
        return true;
      }
    }
    return false;
  }

  async joinLeagueWithInvite(params: {
    tokenHash: string;
    userId: string;
    displayName: string;
    nowUtcIso: string;
    maxMembers?: number;
  }): Promise<JoinInviteOutcome> {
    const invite = this.invitesByHash.get(params.tokenHash);
    if (!invite) {
      return { ok: false, code: "INVITE_INVALID", message: "Invite code is invalid." };
    }
    if (invite.revokedAt !== undefined) {
      return { ok: false, code: "INVITE_REVOKED", message: "Invite link has been revoked." };
    }
    if (Date.parse(params.nowUtcIso) >= Date.parse(invite.expiresAt)) {
      return { ok: false, code: "INVITE_EXPIRED", message: "Invite link has expired." };
    }
    const league = this.leagues.get(invite.leagueId);
    if (!league) {
      return { ok: false, code: "LEAGUE_NOT_FOUND", message: "League no longer exists." };
    }
    if (league.memberUids.includes(params.userId)) {
      return { ok: true, alreadyMember: true, league: cloneLeague(league) };
    }
    if (league.lockedSchedule && league.lockedSchedule.length > 0) {
      return {
        ok: false,
        code: "SCHEDULE_LOCKED",
        message: "League roster and schedule are locked for this season.",
      };
    }
    if (invite.usedCount >= invite.maxUses) {
      return {
        ok: false,
        code: "INVITE_EXHAUSTED",
        message: "Invite link has reached its maximum uses.",
      };
    }
    const maxMembers = Math.max(4, Math.min(24, league.maxMembers ?? params.maxMembers ?? 12));
    if (league.memberUids.length >= maxMembers) {
      return {
        ok: false,
        code: "LEAGUE_FULL",
        message: `League already has the maximum of ${maxMembers} members.`,
      };
    }

    invite.usedCount += 1;
    league.memberUids.push(params.userId);
    league.memberProfiles[params.userId] = {
      uid: params.userId,
      displayName: params.displayName,
    };
    league.updatedAt = params.nowUtcIso;

    for (const ruleset of this.rulesetsById.values()) {
      if (ruleset.leagueId === league.leagueId) {
        ruleset.memberUids = [...league.memberUids];
      }
    }
    for (const pick of this.allyPicksById.values()) {
      if (pick.leagueId === league.leagueId) {
        pick.memberUids = [...league.memberUids];
      }
    }
    for (const matchup of this.matchupsById.values()) {
      if (matchup.leagueId === league.leagueId) {
        matchup.memberUids = [...league.memberUids];
      }
    }
    for (const msg of this.messagesById.values()) {
      if (msg.leagueId === league.leagueId) {
        msg.memberUids = [...league.memberUids];
      }
    }

    return { ok: true, alreadyMember: false, league: cloneLeague(league) };
  }

  async listLeagueRulesets(leagueId: string): Promise<LeagueRulesetRecord[]> {
    const out: LeagueRulesetRecord[] = [];
    for (const record of this.rulesetsById.values()) {
      if (record.leagueId === leagueId) {
        out.push({
          ...record,
          memberUids: [...record.memberUids],
          ruleset: { ...record.ruleset },
        });
      }
    }
    return out.sort((a, b) => a.version - b.version);
  }

  async createNextLeagueRuleset(params: CreateNextRulesetParams): Promise<CreateRulesetOutcome> {
    const league = this.leagues.get(params.leagueId);
    if (!league) {
      return { ok: false, code: "LEAGUE_NOT_FOUND", message: "League not found." };
    }
    if (
      !Number.isInteger(params.effectiveFromWeek) ||
      params.effectiveFromWeek < 1 ||
      params.effectiveFromWeek > league.totalWeeks ||
      params.effectiveFromWeek <= params.currentWeekNumber
    ) {
      return {
        ok: false,
        code: "IMMUTABLE_PAST_WEEK_RULESET",
        message: `Cannot modify scoring ruleset for past or in-progress week ${params.effectiveFromWeek}.`,
      };
    }

    const existing = await this.listLeagueRulesets(params.leagueId);
    const maxVersion = existing.reduce(
      (acc, r) => Math.max(acc, r.version),
      league.activeRulesetVersion,
    );
    const nextVersion = maxVersion + 1;
    const baseRecord = resolveRulesetForWeek(existing, params.effectiveFromWeek);
    const presetBase = params.scoringPreset
      ? SCORING_PRESETS[params.scoringPreset].ruleset
      : undefined;

    const mergedRuleset: ScoringRuleset = {
      ...(presetBase ?? baseRecord?.ruleset ?? DEFAULT_SCORING_RULESET),
      ...params.rulesetPatch,
      version: nextVersion,
    };
    try {
      validateScoringRuleset(mergedRuleset);
    } catch (err) {
      return {
        ok: false,
        code: "INVALID_RULESET",
        message: err instanceof Error ? err.message : "Invalid ruleset configuration.",
      };
    }

    const record: LeagueRulesetRecord = {
      rulesetId: `${params.leagueId}_v${nextVersion}`,
      leagueId: params.leagueId,
      version: nextVersion,
      effectiveFromWeek: params.effectiveFromWeek,
      memberUids: [...league.memberUids],
      ruleset: mergedRuleset,
      createdByUid: params.createdByUid,
      createdAt: params.createdAt,
    };
    this.rulesetsById.set(record.rulesetId, record);
    if (nextVersion > league.activeRulesetVersion || params.scoringPreset !== undefined) {
      if (nextVersion > league.activeRulesetVersion) {
        league.activeRulesetVersion = nextVersion;
      }
      if (params.scoringPreset !== undefined) {
        league.scoringPreset = params.scoringPreset;
      }
      league.updatedAt = params.createdAt;
    }

    return { ok: true, record };
  }

  async upsertAllyPick(pick: AllyPickRecord): Promise<void> {
    const league = this.leagues.get(pick.leagueId);
    this.allyPicksById.set(pick.pickId, {
      ...pick,
      memberUids: league ? [...league.memberUids] : [...pick.memberUids],
    });
  }

  async listAllyPicksForLeague(leagueId: string): Promise<AllyPickRecord[]> {
    const out: AllyPickRecord[] = [];
    for (const pick of this.allyPicksById.values()) {
      if (pick.leagueId === leagueId) {
        out.push({ ...pick, memberUids: [...pick.memberUids] });
      }
    }
    return out;
  }

  async applyIrPass(
    leagueId: string,
    userId: string,
    weekNumber: number,
    nowUtcIso: string,
  ): Promise<ApplyIrOutcome> {
    const league = this.leagues.get(leagueId);
    if (!league) {
      return { ok: false, code: "LEAGUE_NOT_FOUND" };
    }
    if (!league.memberUids.includes(userId)) {
      return { ok: false, code: "FORBIDDEN" };
    }
    const existingWeeks = league.irUsageByUser[userId] ?? [];
    if (existingWeeks.includes(weekNumber)) {
      return { ok: false, code: "IR_ALREADY_USED" };
    }
    if (existingWeeks.length >= league.irPassesPerSeason) {
      return { ok: false, code: "IR_LIMIT_REACHED" };
    }
    league.irUsageByUser[userId] = [...existingWeeks, weekNumber];
    league.updatedAt = nowUtcIso;
    return { ok: true, league: cloneLeague(league) };
  }

  async upsertWeeklyMatchups(records: readonly StoredMatchupRecord[]): Promise<void> {
    for (const m of records) {
      const league = this.leagues.get(m.leagueId);
      this.matchupsById.set(m.matchupId, {
        ...m,
        memberUids: league ? [...league.memberUids] : [...m.memberUids],
      });
    }
  }

  async listWeeklyMatchupsForLeague(leagueId: string): Promise<StoredMatchupRecord[]> {
    const out: StoredMatchupRecord[] = [];
    for (const m of this.matchupsById.values()) {
      if (m.leagueId === leagueId) {
        out.push({ ...m, memberUids: [...m.memberUids] });
      }
    }
    return out.sort(
      (a, b) => a.weekNumber - b.weekNumber || a.matchupId.localeCompare(b.matchupId),
    );
  }

  async createLeagueMessage(message: LeagueMessageRecord): Promise<LeagueMessageRecord | null> {
    const league = this.leagues.get(message.leagueId);
    if (!league?.memberUids.includes(message.authorUid)) {
      return null;
    }
    const stored = cloneMessage({
      ...message,
      memberUids: [...league.memberUids],
    });
    this.messagesById.set(stored.messageId, stored);
    return cloneMessage(stored);
  }

  async listLeagueMessages(
    leagueId: string,
    options?: { weekNumber?: number | undefined; limit?: number | undefined },
  ): Promise<LeagueMessageRecord[]> {
    const limit = Math.max(1, Math.min(100, options?.limit ?? 50));
    const filtered: LeagueMessageRecord[] = [];
    for (const msg of this.messagesById.values()) {
      if (msg.leagueId !== leagueId) {
        continue;
      }
      if (options?.weekNumber !== undefined && msg.weekNumber !== options.weekNumber) {
        continue;
      }
      filtered.push(cloneMessage(msg));
    }
    filtered.sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.messageId.localeCompare(a.messageId),
    );
    return filtered.slice(0, limit).reverse();
  }

  async toggleLeagueMessageReaction(params: {
    leagueId: string;
    messageId: string;
    userId: string;
    emoji: AllowedMessageReaction;
  }): Promise<LeagueMessageRecord | null> {
    const league = this.leagues.get(params.leagueId);
    const msg = this.messagesById.get(params.messageId);
    if (!league || !msg || msg.leagueId !== params.leagueId) {
      return null;
    }
    if (!league.memberUids.includes(params.userId)) {
      return null;
    }
    const current = msg.reactions[params.emoji] ?? [];
    const nextReactors = current.includes(params.userId)
      ? current.filter((uid) => uid !== params.userId)
      : [...current, params.userId];
    if (nextReactors.length === 0) {
      delete msg.reactions[params.emoji];
    } else {
      msg.reactions[params.emoji] = nextReactors;
    }
    return cloneMessage(msg);
  }

  async deleteLeagueMessage(params: {
    leagueId: string;
    messageId: string;
    actorUid: string;
  }): Promise<"deleted" | "not_found" | "forbidden"> {
    const league = this.leagues.get(params.leagueId);
    const msg = this.messagesById.get(params.messageId);
    if (!league || !msg || msg.leagueId !== params.leagueId) {
      return "not_found";
    }
    if (!league.memberUids.includes(params.actorUid)) {
      return "forbidden";
    }
    if (msg.authorUid !== params.actorUid && league.commissionerUid !== params.actorUid) {
      return "forbidden";
    }
    this.messagesById.delete(params.messageId);
    return "deleted";
  }

  async getLeagueMessageById(
    leagueId: string,
    messageId: string,
  ): Promise<LeagueMessageRecord | null> {
    const msg = this.messagesById.get(messageId);
    if (!msg || msg.leagueId !== leagueId) {
      return null;
    }
    return cloneMessage(msg);
  }

  async transferLeagueCommissioner(
    leagueId: string,
    nextCommissionerUid: string,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null> {
    const league = this.leagues.get(leagueId);
    if (!league?.memberUids.includes(nextCommissionerUid)) {
      return null;
    }
    league.commissionerUid = nextCommissionerUid;
    league.updatedAt = updatedAtIso;
    return cloneLeague(league);
  }

  async deleteUserSocialData(
    userId: string,
  ): Promise<{ messagesDeleted: number; blocksDeleted: number }> {
    let messagesDeleted = 0;
    for (const [messageId, msg] of this.messagesById.entries()) {
      if (msg.authorUid === userId) {
        this.messagesById.delete(messageId);
        messagesDeleted += 1;
      }
    }
    let blocksDeleted = 0;
    for (const [key, rec] of this.userBlocks.entries()) {
      if (rec.blockerUid === userId || rec.blockedUid === userId) {
        this.userBlocks.delete(key);
        blocksDeleted += 1;
      }
    }
    return { messagesDeleted, blocksDeleted };
  }

  async createMessageReport(report: MessageReportRecord): Promise<void> {
    this.messageReportsById.set(report.reportId, { ...report });
  }

  async blockUser(params: {
    blockerUid: string;
    blockedUid: string;
    displayName: string;
    blockedAt: string;
  }): Promise<BlockedUserRecord> {
    const key = `${params.blockerUid}\0${params.blockedUid}`;
    this.userBlocks.set(key, { ...params });
    return {
      blockedUid: params.blockedUid,
      displayName: params.displayName,
      blockedAt: params.blockedAt,
    };
  }

  async unblockUser(blockerUid: string, blockedUid: string): Promise<boolean> {
    const key = `${blockerUid}\0${blockedUid}`;
    return this.userBlocks.delete(key);
  }

  async listBlockedUsers(blockerUid: string): Promise<BlockedUserRecord[]> {
    const rows: BlockedUserRecord[] = [];
    for (const rec of this.userBlocks.values()) {
      if (rec.blockerUid === blockerUid) {
        rows.push({
          blockedUid: rec.blockedUid,
          displayName: rec.displayName,
          blockedAt: rec.blockedAt,
        });
      }
    }
    rows.sort((a, b) => b.blockedAt.localeCompare(a.blockedAt));
    return rows;
  }

  async getUserProfile(uid: string): Promise<UserProfileRecord | null> {
    const rec = this.userProfiles.get(uid);
    return rec ? { ...rec, notifications: normalizeNotificationPrefs(rec.notifications) } : null;
  }

  async upsertUserProfile(profile: UserProfileRecord): Promise<void> {
    this.userProfiles.set(profile.uid, {
      ...profile,
      notifications: { ...profile.notifications },
    });
  }

  async deleteUserProfile(uid: string): Promise<boolean> {
    return this.userProfiles.delete(uid);
  }
}
