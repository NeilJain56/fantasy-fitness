import {
  buildSeasonWeeks,
  type DailyMetricSnapshot,
  DEFAULT_SCORING_RULESET,
  generateRegularSeasonSchedule,
  getMatchupWindowStatus,
  isLocalDateInWeek,
  isTimestampInWeek,
  type Provenance,
  type ScoringRuleset,
  validateScoringRuleset,
  type WeekWindow,
  type WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";
import {
  type AllyPickRecord,
  type ApplyIrOutcome,
  type AppStore,
  type CreateNextRulesetParams,
  type CreateRulesetOutcome,
  type DeleteUserDataResult,
  type IngestLockReason,
  type IngestTargetDates,
  type IngestTokenRecord,
  type JoinInviteOutcome,
  type LeagueInviteRecord,
  type LeagueRecord,
  type LeagueRulesetRecord,
  type LeagueSettingsPatch,
  type OAuthConnectionRecord,
  type OAuthProvider,
  type OAuthStateNonceRecord,
  resolveRulesetForWeek,
  type StoredMatchupRecord,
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
  return {
    ...league,
    memberUids: [...league.memberUids],
    memberProfiles: profileCopy,
    irUsageByUser: irUsageCopy,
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

  async listSnapshotsForUsers(userIds: readonly string[]): Promise<DailyMetricSnapshot[]> {
    const allowed = new Set(userIds);
    const out: DailyMetricSnapshot[] = [];
    for (const snap of this.snapshots.values()) {
      if (allowed.has(snap.userId)) {
        out.push({ ...snap });
      }
    }
    return out;
  }

  async listWorkoutsForUsers(userIds: readonly string[]): Promise<WorkoutEvent[]> {
    const allowed = new Set(userIds);
    const out: WorkoutEvent[] = [];
    for (const workout of this.workouts.values()) {
      if (allowed.has(workout.userId)) {
        out.push({ ...workout });
      }
    }
    return out;
  }

  async isIngestTargetLockedForUser(
    userId: string,
    target: IngestTargetDates,
    nowUtcIso: string,
    options?: { provenance?: Provenance },
  ): Promise<IngestLockReason | null> {
    const windows: WeekWindow[] = [...(this.userWeekWindows.get(userId) ?? [])];
    for (const league of this.leagues.values()) {
      if (league.memberUids.includes(userId)) {
        windows.push(
          ...buildSeasonWeeks({
            seasonStartDate: league.seasonStartDate,
            totalWeeks: league.totalWeeks,
            timeZone: league.timezone,
            statCorrectionHours: league.statCorrectionHours,
          }),
        );
      }
    }

    const isManual = options?.provenance === "manual";
    let sawManualLock = false;
    for (const window of windows) {
      const status = getMatchupWindowStatus(window, nowUtcIso);
      if (status === "upcoming" || status === "live") {
        continue;
      }
      if (status === "correcting" && !isManual) {
        continue;
      }
      const hitsTarget =
        target.localDates.some((localDate) => isLocalDateInWeek(localDate, window)) ||
        target.workoutTimestamps.some((ts) => isTimestampInWeek(ts, window));
      if (!hitsTarget) {
        continue;
      }
      if (status === "final") {
        return "FINALIZED_WEEK_LOCKED";
      }
      sawManualLock = true;
    }
    return sawManualLock ? "MANUAL_WINDOW_CLOSED" : null;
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
    const league = this.leagues.get(leagueId);
    if (!league?.memberUids.includes(userId)) {
      return null;
    }
    league.memberProfiles[userId] = { uid: userId, displayName };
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
    const maxMembers = params.maxMembers ?? 12;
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

    const mergedRuleset: ScoringRuleset = {
      ...(baseRecord?.ruleset ?? DEFAULT_SCORING_RULESET),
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
    if (nextVersion > league.activeRulesetVersion) {
      league.activeRulesetVersion = nextVersion;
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
}
