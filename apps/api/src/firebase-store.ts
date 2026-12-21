import { createHash } from "node:crypto";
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
import { type App, getApps, initializeApp } from "firebase-admin/app";
import { type Auth, getAuth } from "firebase-admin/auth";
import { FieldValue, type Firestore, getFirestore } from "firebase-admin/firestore";
import type { AuthenticatedUser, AuthVerifier } from "./auth.js";
import type { FirebaseAppConfig } from "./firebase-config.js";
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

const FIRESTORE_BATCH_SAFE_LIMIT = 450;

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) {
      clean[key] = val;
    }
  }
  return clean;
}

function getOrInitAdminApp(projectId: string): App {
  const named = getApps().find((a) => a.name === projectId || a.options.projectId === projectId);
  if (named) {
    return named;
  }
  return initializeApp({ projectId }, projectId);
}

export class FirebaseAuthVerifier implements AuthVerifier {
  private readonly auth: Auth;
  private readonly checkRevoked: boolean;

  constructor(config: Pick<FirebaseAppConfig, "projectId"> & { checkRevoked?: boolean }) {
    if (!config.projectId) {
      throw new Error("Firebase projectId is required for FirebaseAuthVerifier.");
    }
    const app = getOrInitAdminApp(config.projectId);
    this.auth = getAuth(app);
    this.checkRevoked = config.checkRevoked === true;
  }

  async verifyUserToken(idToken: string): Promise<AuthenticatedUser | null> {
    const decoded = await this.auth.verifyIdToken(idToken, this.checkRevoked);
    if (!decoded.uid) {
      return null;
    }
    return {
      uid: decoded.uid,
      ...(typeof decoded.email === "string" ? { email: decoded.email } : {}),
      ...(typeof decoded.name === "string" ? { displayName: decoded.name } : {}),
    };
  }

  async deleteUser(uid: string): Promise<void> {
    try {
      await this.auth.deleteUser(uid);
    } catch (err: unknown) {
      const code =
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        typeof (err as { code: unknown }).code === "string"
          ? (err as { code: string }).code
          : "";
      if (code === "auth/user-not-found") {
        return;
      }
      throw err;
    }
  }
}

export class FirestoreAppStore implements AppStore {
  private readonly db: Firestore;

  constructor(
    config: Pick<FirebaseAppConfig, "projectId" | "firestoreDatabaseId">,
    dbOverride?: Firestore,
  ) {
    if (dbOverride) {
      this.db = dbOverride;
      return;
    }
    if (!config.projectId) {
      throw new Error("Firebase projectId is required for FirestoreAppStore.");
    }
    const app = getOrInitAdminApp(config.projectId);
    const databaseId = config.firestoreDatabaseId ?? "fantasy-fitness-db";
    this.db = getFirestore(app, databaseId);
  }

  async upsertDailySnapshot(snapshot: DailyMetricSnapshot): Promise<void> {
    await this.db
      .collection("dailySnapshots")
      .doc(snapshot.idempotencyKey)
      .set(stripUndefined({ ...snapshot }));
  }

  async upsertWorkout(workout: WorkoutEvent): Promise<void> {
    await this.db
      .collection("workouts")
      .doc(workout.idempotencyKey)
      .set(stripUndefined({ ...workout }));
  }

  async deleteWorkout(idempotencyKey: string, userId: string): Promise<boolean> {
    const ref = this.db.collection("workouts").doc(idempotencyKey);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        return false;
      }
      const data = snap.data() as WorkoutEvent;
      if (data.userId !== userId) {
        return false;
      }
      tx.delete(ref);
      return true;
    });
  }

  async listWorkoutsByKeys(
    idempotencyKeys: readonly string[],
    userId: string,
  ): Promise<WorkoutEvent[]> {
    const unique = [...new Set(idempotencyKeys)];
    if (unique.length === 0) return [];
    const snaps = await Promise.all(
      unique.map((key) => this.db.collection("workouts").doc(key).get()),
    );
    const out: WorkoutEvent[] = [];
    for (const snap of snaps) {
      if (!snap.exists) continue;
      const data = snap.data() as WorkoutEvent;
      if (data.userId === userId) {
        out.push(data);
      }
    }
    return out;
  }

  async listUserSnapshots(userId: string): Promise<DailyMetricSnapshot[]> {
    const snap = await this.db.collection("dailySnapshots").where("userId", "==", userId).get();
    return snap.docs.map((doc) => doc.data() as DailyMetricSnapshot);
  }

  async listUserWorkouts(userId: string): Promise<WorkoutEvent[]> {
    const snap = await this.db.collection("workouts").where("userId", "==", userId).get();
    return snap.docs.map((doc) => doc.data() as WorkoutEvent);
  }

  async listSnapshotsForUsers(
    userIds: readonly string[],
    range?: SnapshotQueryRange,
  ): Promise<DailyMetricSnapshot[]> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return [];
    const results: DailyMetricSnapshot[] = [];
    for (let i = 0; i < unique.length; i += 30) {
      const chunk = unique.slice(i, i + 30);
      // Keep single-field Firestore queries only (zero composite indexes required on Starter Tier).
      const snap = await this.db.collection("dailySnapshots").where("userId", "in", chunk).get();
      for (const doc of snap.docs) {
        const data = doc.data() as DailyMetricSnapshot;
        if (range?.minLocalDate && data.localDate < range.minLocalDate) {
          continue;
        }
        if (range?.maxLocalDate && data.localDate > range.maxLocalDate) {
          continue;
        }
        results.push(data);
      }
    }
    return results;
  }

  async listWorkoutsForUsers(
    userIds: readonly string[],
    range?: WorkoutQueryRange,
  ): Promise<WorkoutEvent[]> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return [];
    const minMs = range?.minStartedAtIso ? Date.parse(range.minStartedAtIso) : Number.NaN;
    const maxMs = range?.maxStartedAtIso ? Date.parse(range.maxStartedAtIso) : Number.NaN;
    const results: WorkoutEvent[] = [];
    for (let i = 0; i < unique.length; i += 30) {
      const chunk = unique.slice(i, i + 30);
      const snap = await this.db.collection("workouts").where("userId", "in", chunk).get();
      for (const doc of snap.docs) {
        const data = doc.data() as WorkoutEvent;
        if (Number.isFinite(minMs) || Number.isFinite(maxMs)) {
          const startedMs = Date.parse(data.startedAt);
          if (Number.isFinite(minMs) && startedMs < minMs) {
            continue;
          }
          if (Number.isFinite(maxMs) && startedMs > maxMs) {
            continue;
          }
        }
        results.push(data);
      }
    }
    return results;
  }

  async isIngestTargetLockedForUser(
    userId: string,
    target: IngestTargetDates,
    nowUtcIso: string,
    options?: { provenance?: Provenance },
  ): Promise<IngestLockReason | null> {
    const leagues = await this.listLeaguesForUser(userId);
    const isManual = options?.provenance === "manual";
    let sawManualLock = false;
    for (const league of leagues) {
      const pref = league.memberPreferences?.[userId];
      const windows = buildSeasonWeeks({
        seasonStartDate: league.seasonStartDate,
        totalWeeks: league.totalWeeks,
        timeZone: league.timezone,
        statCorrectionHours: league.statCorrectionHours,
      });
      for (const rawWindow of windows) {
        const memberWindow: WeekWindow =
          pref && (pref.timeZone !== undefined || pref.dayResetHour !== undefined)
            ? buildMemberWeekWindow(
                rawWindow,
                pref.timeZone ?? league.timezone,
                pref.dayResetHour ?? 0,
              )
            : rawWindow;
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
    }
    return sawManualLock ? "MANUAL_WINDOW_CLOSED" : null;
  }

  async listFinalizedMemberWindows(userId: string, nowUtcIso: string): Promise<WeekWindow[]> {
    const leagues = await this.listLeaguesForUser(userId);
    const finalized: WeekWindow[] = [];
    for (const league of leagues) {
      const pref = league.memberPreferences?.[userId];
      const windows = buildSeasonWeeks({
        seasonStartDate: league.seasonStartDate,
        totalWeeks: league.totalWeeks,
        timeZone: league.timezone,
        statCorrectionHours: league.statCorrectionHours,
      });
      for (const rawWindow of windows) {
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
    await this.db
      .collection("ingestTokens")
      .doc(record.tokenId)
      .set(stripUndefined({ ...record }));
  }

  async listIngestTokens(userId: string): Promise<IngestTokenRecord[]> {
    const snap = await this.db.collection("ingestTokens").where("userId", "==", userId).get();
    return snap.docs
      .map((d) => d.data() as IngestTokenRecord)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  }

  async findActiveIngestTokenByHash(tokenHash: string): Promise<IngestTokenRecord | null> {
    const snap = await this.db
      .collection("ingestTokens")
      .where("tokenHash", "==", tokenHash)
      .limit(1)
      .get();
    const doc = snap.docs[0];
    if (!doc) {
      return null;
    }
    const record = doc.data() as IngestTokenRecord;
    return record.revokedAt === undefined ? record : null;
  }

  async touchIngestToken(tokenId: string, usedAtIso: string): Promise<void> {
    await this.db.collection("ingestTokens").doc(tokenId).update({ lastUsedAt: usedAtIso });
  }

  async revokeIngestToken(tokenId: string, userId: string, revokedAtIso: string): Promise<boolean> {
    const ref = this.db.collection("ingestTokens").doc(tokenId);
    const snap = await ref.get();
    if (!snap.exists) {
      return false;
    }
    const data = snap.data() as IngestTokenRecord;
    if (data.userId !== userId) {
      return false;
    }
    if (data.revokedAt === undefined) {
      await ref.update({ revokedAt: revokedAtIso });
    }
    return true;
  }

  async createLeagueWithRuleset(
    league: LeagueRecord,
    initialRuleset: LeagueRulesetRecord,
  ): Promise<void> {
    const batch = this.db.batch();
    batch.set(this.db.collection("leagues").doc(league.leagueId), stripUndefined({ ...league }));
    batch.set(
      this.db.collection("rulesets").doc(initialRuleset.rulesetId),
      stripUndefined({ ...initialRuleset }),
    );
    await batch.commit();
  }

  async getLeagueById(leagueId: string): Promise<LeagueRecord | null> {
    const snap = await this.db.collection("leagues").doc(leagueId).get();
    return snap.exists ? (snap.data() as LeagueRecord) : null;
  }

  async listLeaguesForUser(userId: string): Promise<LeagueRecord[]> {
    const snap = await this.db
      .collection("leagues")
      .where("memberUids", "array-contains", userId)
      .get();
    return snap.docs
      .map((d) => d.data() as LeagueRecord)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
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
    const leagueRef = this.db.collection("leagues").doc(leagueId);
    return this.db.runTransaction<LeagueRecord | null>(async (tx) => {
      const snap = await tx.get(leagueRef);
      if (!snap.exists) {
        return null;
      }
      const league = snap.data() as LeagueRecord;
      if (!league.memberUids.includes(userId)) {
        return null;
      }

      const nextProfiles =
        patch.displayName !== undefined
          ? {
              ...league.memberProfiles,
              [userId]: { uid: userId, displayName: patch.displayName },
            }
          : league.memberProfiles;

      let nextMemberPreferences = league.memberPreferences;
      if (patch.timeZone !== undefined || patch.dayResetHour !== undefined) {
        const prefsMap: Record<string, LeagueMemberPreferences> = {
          ...(league.memberPreferences ?? {}),
        };
        const current: LeagueMemberPreferences = { ...(prefsMap[userId] ?? {}) };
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
          delete prefsMap[userId];
        } else {
          prefsMap[userId] = stripUndefined({ ...current }) as LeagueMemberPreferences;
        }
        nextMemberPreferences = prefsMap;
      }

      const updatePayload: Record<string, unknown> = {
        updatedAt: updatedAtIso,
      };
      if (patch.displayName !== undefined) {
        updatePayload.memberProfiles = nextProfiles;
      }
      if (nextMemberPreferences !== undefined) {
        updatePayload.memberPreferences = nextMemberPreferences;
      }
      tx.update(leagueRef, updatePayload);

      return {
        ...league,
        memberProfiles: nextProfiles,
        ...(nextMemberPreferences !== undefined
          ? { memberPreferences: nextMemberPreferences }
          : {}),
        updatedAt: updatedAtIso,
      };
    });
  }

  async updateLeagueSettings(
    leagueId: string,
    patch: LeagueSettingsPatch,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null> {
    const leagueRef = this.db.collection("leagues").doc(leagueId);
    return this.db.runTransaction<LeagueRecord | null>(async (tx) => {
      const snap = await tx.get(leagueRef);
      if (!snap.exists) {
        return null;
      }
      const league = snap.data() as LeagueRecord;
      const cleanPatch = stripUndefined({ ...patch, updatedAt: updatedAtIso });
      tx.update(leagueRef, cleanPatch);
      return {
        ...league,
        ...cleanPatch,
        updatedAt: updatedAtIso,
      } as LeagueRecord;
    });
  }

  async lockLeagueSchedule(leagueId: string, lockedAtIso: string): Promise<LeagueRecord | null> {
    const leagueRef = this.db.collection("leagues").doc(leagueId);
    return this.db.runTransaction<LeagueRecord | null>(async (tx) => {
      const snap = await tx.get(leagueRef);
      if (!snap.exists) {
        return null;
      }
      const league = snap.data() as LeagueRecord;
      if (league.lockedSchedule && league.lockedSchedule.length > 0) {
        return league;
      }
      if (league.memberUids.length < 2) {
        return league;
      }
      const lockedSchedule = generateRegularSeasonSchedule({
        memberIds: league.memberUids,
        regularSeasonWeeks: league.regularSeasonWeeks,
        useLeagueMedian: league.useLeagueMedian,
        seed: league.scheduleSeed,
      });
      tx.update(leagueRef, {
        lockedSchedule,
        scheduleLockedAt: lockedAtIso,
        updatedAt: lockedAtIso,
      });
      return {
        ...league,
        lockedSchedule,
        scheduleLockedAt: lockedAtIso,
        updatedAt: lockedAtIso,
      };
    });
  }

  private async removeMemberAcrossLeagueCollections(
    leagueId: string,
    userId: string,
    options?: { minAllyWeekToDelete?: number },
  ): Promise<void> {
    const ops: { ref: FirebaseFirestore.DocumentReference; kind: "arrayRemove" | "delete" }[] = [];
    for (const colName of ["rulesets", "weeklyMatchups", "leagueMessages"] as const) {
      const docs = await this.db.collection(colName).where("leagueId", "==", leagueId).get();
      for (const doc of docs.docs) {
        ops.push({ ref: doc.ref, kind: "arrayRemove" });
      }
    }
    const pickDocs = await this.db.collection("allyPicks").where("leagueId", "==", leagueId).get();
    for (const doc of pickDocs.docs) {
      const data = doc.data() as AllyPickRecord;
      const shouldDeletePick =
        (data.pickerId === userId || data.targetUserId === userId) &&
        (options?.minAllyWeekToDelete === undefined ||
          data.weekNumber >= options.minAllyWeekToDelete);
      ops.push({
        ref: doc.ref,
        kind: shouldDeletePick ? "delete" : "arrayRemove",
      });
    }

    for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_SAFE_LIMIT) {
      const chunk = ops.slice(i, i + FIRESTORE_BATCH_SAFE_LIMIT);
      const batch = this.db.batch();
      for (const op of chunk) {
        if (op.kind === "delete") {
          batch.delete(op.ref);
        } else {
          batch.update(op.ref, { memberUids: FieldValue.arrayRemove(userId) });
        }
      }
      await batch.commit();
    }
  }

  async removeMemberFromLeague(
    leagueId: string,
    userId: string,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null> {
    const leagueRef = this.db.collection("leagues").doc(leagueId);
    const updatedLeague = await this.db.runTransaction<LeagueRecord | null>(async (tx) => {
      const snap = await tx.get(leagueRef);
      if (!snap.exists) {
        return null;
      }
      const league = snap.data() as LeagueRecord;
      if (!league.memberUids.includes(userId)) {
        return null;
      }
      const nextMembers = league.memberUids.filter((id) => id !== userId);
      const nextProfiles = { ...league.memberProfiles };
      delete nextProfiles[userId];
      const nextIrUsage = { ...league.irUsageByUser };
      delete nextIrUsage[userId];
      const nextPrefs = league.memberPreferences ? { ...league.memberPreferences } : undefined;
      if (nextPrefs) {
        delete nextPrefs[userId];
      }

      tx.update(leagueRef, {
        memberUids: FieldValue.arrayRemove(userId),
        memberProfiles: nextProfiles,
        irUsageByUser: nextIrUsage,
        ...(nextPrefs ? { memberPreferences: nextPrefs } : {}),
        updatedAt: updatedAtIso,
      });

      return {
        ...league,
        memberUids: nextMembers,
        memberProfiles: nextProfiles,
        irUsageByUser: nextIrUsage,
        ...(nextPrefs ? { memberPreferences: nextPrefs } : {}),
        updatedAt: updatedAtIso,
      };
    });

    if (updatedLeague) {
      await this.removeMemberAcrossLeagueCollections(leagueId, userId);
    }
    return updatedLeague;
  }

  async dropMemberMidSeason(params: {
    leagueId: string;
    userId: string;
    departedFromWeek: number;
    reason?: string | undefined;
    updatedAtIso: string;
  }): Promise<LeagueRecord | null> {
    const leagueRef = this.db.collection("leagues").doc(params.leagueId);
    const updatedLeague = await this.db.runTransaction<LeagueRecord | null>(async (tx) => {
      const snap = await tx.get(leagueRef);
      if (!snap.exists) {
        return null;
      }
      const league = snap.data() as LeagueRecord;
      if (!league.memberUids.includes(params.userId) || league.commissionerUid === params.userId) {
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

      const nextMembers = league.memberUids.filter((id) => id !== params.userId);
      const nextProfiles = { ...league.memberProfiles };
      delete nextProfiles[params.userId];
      const nextIrUsage = { ...league.irUsageByUser };
      const keptIr = (nextIrUsage[params.userId] ?? []).filter(
        (wk) => wk < params.departedFromWeek,
      );
      if (keptIr.length > 0) {
        nextIrUsage[params.userId] = keptIr;
      } else {
        delete nextIrUsage[params.userId];
      }
      const departedEntry = stripUndefined({
        uid: params.userId,
        displayName: departedDisplayName,
        departedAt: params.updatedAtIso,
        departedFromWeek: params.departedFromWeek,
        reason: params.reason,
      }) as unknown as DepartedMemberRecord;
      const nextDeparted: Record<string, DepartedMemberRecord> = {
        ...(league.departedMembers ?? {}),
        [params.userId]: departedEntry,
      };
      const scheduleLockedAt = league.scheduleLockedAt ?? params.updatedAtIso;

      tx.update(leagueRef, {
        memberUids: FieldValue.arrayRemove(params.userId),
        memberProfiles: nextProfiles,
        irUsageByUser: nextIrUsage,
        departedMembers: nextDeparted,
        lockedSchedule: nextLockedSchedule,
        scheduleLockedAt,
        updatedAt: params.updatedAtIso,
      });

      return {
        ...league,
        memberUids: nextMembers,
        memberProfiles: nextProfiles,
        irUsageByUser: nextIrUsage,
        departedMembers: nextDeparted,
        lockedSchedule: nextLockedSchedule,
        scheduleLockedAt,
        updatedAt: params.updatedAtIso,
      };
    });

    if (updatedLeague) {
      await this.removeMemberAcrossLeagueCollections(params.leagueId, params.userId, {
        minAllyWeekToDelete: params.departedFromWeek,
      });
    }
    return updatedLeague;
  }

  async deleteLeague(leagueId: string): Promise<boolean> {
    const leagueRef = this.db.collection("leagues").doc(leagueId);
    const leagueSnap = await leagueRef.get();
    if (!leagueSnap.exists) {
      return false;
    }

    const refsToDelete: FirebaseFirestore.DocumentReference[] = [];
    for (const colName of [
      "leagueInvites",
      "rulesets",
      "allyPicks",
      "weeklyMatchups",
      "leagueMessages",
    ] as const) {
      const docs = await this.db.collection(colName).where("leagueId", "==", leagueId).get();
      for (const doc of docs.docs) {
        refsToDelete.push(doc.ref);
      }
    }
    refsToDelete.push(leagueRef);

    for (let i = 0; i < refsToDelete.length; i += FIRESTORE_BATCH_SAFE_LIMIT) {
      const chunk = refsToDelete.slice(i, i + FIRESTORE_BATCH_SAFE_LIMIT);
      const batch = this.db.batch();
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }
    return true;
  }

  async createLeagueInvite(invite: LeagueInviteRecord): Promise<void> {
    await this.db
      .collection("leagueInvites")
      .doc(invite.tokenHash)
      .set(stripUndefined({ ...invite }));
  }

  async getInvitePreviewByTokenHash(
    tokenHash: string,
  ): Promise<{ invite: LeagueInviteRecord; league: LeagueRecord } | null> {
    const inviteSnap = await this.db.collection("leagueInvites").doc(tokenHash).get();
    if (!inviteSnap.exists) {
      return null;
    }
    const invite = inviteSnap.data() as LeagueInviteRecord;
    const leagueSnap = await this.db.collection("leagues").doc(invite.leagueId).get();
    if (!leagueSnap.exists) {
      return null;
    }
    return {
      invite,
      league: leagueSnap.data() as LeagueRecord,
    };
  }

  async listLeagueInvites(leagueId: string): Promise<LeagueInviteRecord[]> {
    const snap = await this.db.collection("leagueInvites").where("leagueId", "==", leagueId).get();
    return snap.docs
      .map((d) => d.data() as LeagueInviteRecord)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  }

  async revokeLeagueInvite(
    inviteId: string,
    leagueId: string,
    revokedAtIso: string,
  ): Promise<boolean> {
    const snap = await this.db
      .collection("leagueInvites")
      .where("inviteId", "==", inviteId)
      .where("leagueId", "==", leagueId)
      .limit(1)
      .get();
    const doc = snap.docs[0];
    if (!doc) {
      return false;
    }
    const invite = doc.data() as LeagueInviteRecord;
    if (invite.revokedAt === undefined) {
      await doc.ref.update({ revokedAt: revokedAtIso });
    }
    return true;
  }

  private async syncMemberAcrossLeagueCollections(leagueId: string, userId: string): Promise<void> {
    const refsToUpdate: FirebaseFirestore.DocumentReference[] = [];
    for (const colName of ["rulesets", "allyPicks", "weeklyMatchups", "leagueMessages"] as const) {
      const docs = await this.db.collection(colName).where("leagueId", "==", leagueId).get();
      for (const doc of docs.docs) {
        refsToUpdate.push(doc.ref);
      }
    }

    // Commutative FieldValue.arrayUnion prevents concurrent joins from overwriting peer members,
    // and chunking <= 450 guarantees safety under Firestore's 500-op WriteBatch limit.
    for (let i = 0; i < refsToUpdate.length; i += FIRESTORE_BATCH_SAFE_LIMIT) {
      const chunk = refsToUpdate.slice(i, i + FIRESTORE_BATCH_SAFE_LIMIT);
      const batch = this.db.batch();
      for (const ref of chunk) {
        batch.update(ref, { memberUids: FieldValue.arrayUnion(userId) });
      }
      await batch.commit();
    }
  }

  async joinLeagueWithInvite(params: {
    tokenHash: string;
    userId: string;
    displayName: string;
    nowUtcIso: string;
    maxMembers?: number;
  }): Promise<JoinInviteOutcome> {
    const inviteRef = this.db.collection("leagueInvites").doc(params.tokenHash);

    const outcome = await this.db.runTransaction<JoinInviteOutcome>(async (tx) => {
      const inviteSnap = await tx.get(inviteRef);
      if (!inviteSnap.exists) {
        return { ok: false, code: "INVITE_INVALID", message: "Invite code is invalid." };
      }
      const invite = inviteSnap.data() as LeagueInviteRecord;
      if (invite.revokedAt !== undefined) {
        return { ok: false, code: "INVITE_REVOKED", message: "Invite link has been revoked." };
      }
      if (Date.parse(params.nowUtcIso) >= Date.parse(invite.expiresAt)) {
        return { ok: false, code: "INVITE_EXPIRED", message: "Invite link has expired." };
      }

      const leagueRef = this.db.collection("leagues").doc(invite.leagueId);
      const leagueSnap = await tx.get(leagueRef);
      if (!leagueSnap.exists) {
        return { ok: false, code: "LEAGUE_NOT_FOUND", message: "League no longer exists." };
      }
      const league = leagueSnap.data() as LeagueRecord;
      if (league.memberUids.includes(params.userId)) {
        return { ok: true, alreadyMember: true, league };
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

      const nextMembers = [...league.memberUids, params.userId];
      const nextProfiles = {
        ...league.memberProfiles,
        [params.userId]: { uid: params.userId, displayName: params.displayName },
      };

      tx.update(inviteRef, { usedCount: invite.usedCount + 1 });
      tx.update(leagueRef, {
        memberUids: FieldValue.arrayUnion(params.userId),
        memberProfiles: nextProfiles,
        updatedAt: params.nowUtcIso,
      });

      return {
        ok: true,
        alreadyMember: false,
        league: {
          ...league,
          memberUids: nextMembers,
          memberProfiles: nextProfiles,
          updatedAt: params.nowUtcIso,
        },
      };
    });

    if (outcome.ok) {
      // Idempotently ensure memberUids ACLs stay synced even if a prior join retried.
      await this.syncMemberAcrossLeagueCollections(outcome.league.leagueId, params.userId);
    }

    return outcome;
  }

  async listLeagueRulesets(leagueId: string): Promise<LeagueRulesetRecord[]> {
    const snap = await this.db.collection("rulesets").where("leagueId", "==", leagueId).get();
    return snap.docs
      .map((d) => d.data() as LeagueRulesetRecord)
      .sort((a, b) => a.version - b.version);
  }

  async createNextLeagueRuleset(params: CreateNextRulesetParams): Promise<CreateRulesetOutcome> {
    const leagueRef = this.db.collection("leagues").doc(params.leagueId);
    const rulesetsQuery = this.db.collection("rulesets").where("leagueId", "==", params.leagueId);

    return this.db.runTransaction<CreateRulesetOutcome>(async (tx) => {
      const leagueSnap = await tx.get(leagueRef);
      if (!leagueSnap.exists) {
        return { ok: false, code: "LEAGUE_NOT_FOUND", message: "League not found." };
      }
      const league = leagueSnap.data() as LeagueRecord;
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

      const existingSnap = await tx.get(rulesetsQuery);
      const existing = existingSnap.docs
        .map((d) => d.data() as LeagueRulesetRecord)
        .sort((a, b) => a.version - b.version);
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

      const rulesetRef = this.db.collection("rulesets").doc(record.rulesetId);
      tx.create(rulesetRef, stripUndefined({ ...record }));
      if (nextVersion > league.activeRulesetVersion || params.scoringPreset !== undefined) {
        tx.update(
          leagueRef,
          stripUndefined({
            activeRulesetVersion: Math.max(nextVersion, league.activeRulesetVersion),
            scoringPreset: params.scoringPreset,
            updatedAt: params.createdAt,
          }),
        );
      }

      return { ok: true, record };
    });
  }

  async upsertAllyPick(pick: AllyPickRecord): Promise<void> {
    const pickRef = this.db.collection("allyPicks").doc(pick.pickId);
    const leagueRef = this.db.collection("leagues").doc(pick.leagueId);
    await this.db.runTransaction(async (tx) => {
      const leagueSnap = await tx.get(leagueRef);
      if (!leagueSnap.exists) {
        return;
      }
      const liveMembers = (leagueSnap.data() as LeagueRecord).memberUids;
      tx.set(pickRef, stripUndefined({ ...pick, memberUids: [...liveMembers] }));
    });
  }

  async listAllyPicksForLeague(leagueId: string): Promise<AllyPickRecord[]> {
    const snap = await this.db.collection("allyPicks").where("leagueId", "==", leagueId).get();
    return snap.docs.map((d) => d.data() as AllyPickRecord);
  }

  async applyIrPass(
    leagueId: string,
    userId: string,
    weekNumber: number,
    nowUtcIso: string,
  ): Promise<ApplyIrOutcome> {
    const leagueRef = this.db.collection("leagues").doc(leagueId);
    return this.db.runTransaction<ApplyIrOutcome>(async (tx) => {
      const snap = await tx.get(leagueRef);
      if (!snap.exists) {
        return { ok: false, code: "LEAGUE_NOT_FOUND" };
      }
      const league = snap.data() as LeagueRecord;
      if (!league.memberUids.includes(userId)) {
        return { ok: false, code: "FORBIDDEN" };
      }
      const existing = league.irUsageByUser[userId] ?? [];
      if (existing.includes(weekNumber)) {
        return { ok: false, code: "IR_ALREADY_USED" };
      }
      if (existing.length >= league.irPassesPerSeason) {
        return { ok: false, code: "IR_LIMIT_REACHED" };
      }
      const nextUsage = {
        ...league.irUsageByUser,
        [userId]: [...existing, weekNumber],
      };
      tx.update(leagueRef, { irUsageByUser: nextUsage, updatedAt: nowUtcIso });
      return {
        ok: true,
        league: {
          ...league,
          irUsageByUser: nextUsage,
          updatedAt: nowUtcIso,
        },
      };
    });
  }

  async upsertWeeklyMatchups(records: readonly StoredMatchupRecord[]): Promise<void> {
    if (records.length === 0) return;
    const first = records[0];
    if (!first) return;
    const leagueRef = this.db.collection("leagues").doc(first.leagueId);
    await this.db.runTransaction(async (tx) => {
      const leagueSnap = await tx.get(leagueRef);
      if (!leagueSnap.exists) {
        return;
      }
      const liveMembers = (leagueSnap.data() as LeagueRecord).memberUids;
      for (const m of records) {
        tx.set(
          this.db.collection("weeklyMatchups").doc(m.matchupId),
          stripUndefined({ ...m, memberUids: [...liveMembers] }),
        );
      }
    });
  }

  async listWeeklyMatchupsForLeague(leagueId: string): Promise<StoredMatchupRecord[]> {
    const snap = await this.db.collection("weeklyMatchups").where("leagueId", "==", leagueId).get();
    return snap.docs
      .map((d) => d.data() as StoredMatchupRecord)
      .sort((a, b) => a.weekNumber - b.weekNumber || a.matchupId.localeCompare(b.matchupId));
  }

  async createLeagueMessage(message: LeagueMessageRecord): Promise<LeagueMessageRecord | null> {
    const leagueRef = this.db.collection("leagues").doc(message.leagueId);
    const msgRef = this.db.collection("leagueMessages").doc(message.messageId);
    return this.db.runTransaction<LeagueMessageRecord | null>(async (tx) => {
      const leagueSnap = await tx.get(leagueRef);
      if (!leagueSnap.exists) {
        return null;
      }
      const league = leagueSnap.data() as LeagueRecord;
      if (!league.memberUids.includes(message.authorUid)) {
        return null;
      }
      const saved: LeagueMessageRecord = {
        ...message,
        memberUids: [...league.memberUids],
        reactions: { ...message.reactions },
      };
      tx.create(msgRef, stripUndefined({ ...saved }));
      return saved;
    });
  }

  async listLeagueMessages(
    leagueId: string,
    options?: { weekNumber?: number | undefined; limit?: number | undefined },
  ): Promise<LeagueMessageRecord[]> {
    const limit = Math.max(1, Math.min(100, options?.limit ?? 50));
    // Single-field query only: sort and filter in memory to avoid Firestore composite indexes.
    const snap = await this.db.collection("leagueMessages").where("leagueId", "==", leagueId).get();
    const out = snap.docs
      .map((d) => d.data() as LeagueMessageRecord)
      .filter((msg) => options?.weekNumber === undefined || msg.weekNumber === options.weekNumber)
      .sort(
        (a, b) => b.createdAt.localeCompare(a.createdAt) || b.messageId.localeCompare(a.messageId),
      )
      .slice(0, limit)
      .reverse();
    return out;
  }

  async toggleLeagueMessageReaction(params: {
    leagueId: string;
    messageId: string;
    userId: string;
    emoji: AllowedMessageReaction;
  }): Promise<LeagueMessageRecord | null> {
    const leagueRef = this.db.collection("leagues").doc(params.leagueId);
    const msgRef = this.db.collection("leagueMessages").doc(params.messageId);
    return this.db.runTransaction<LeagueMessageRecord | null>(async (tx) => {
      const [leagueSnap, msgSnap] = await Promise.all([tx.get(leagueRef), tx.get(msgRef)]);
      if (!leagueSnap.exists || !msgSnap.exists) {
        return null;
      }
      const league = leagueSnap.data() as LeagueRecord;
      const msg = msgSnap.data() as LeagueMessageRecord;
      if (msg.leagueId !== params.leagueId || !league.memberUids.includes(params.userId)) {
        return null;
      }

      const nextReactions: Record<string, string[]> = {};
      for (const [k, uids] of Object.entries(msg.reactions ?? {})) {
        if (Array.isArray(uids)) {
          nextReactions[k] = [...uids];
        }
      }
      const current = nextReactions[params.emoji] ?? [];
      const updated = current.includes(params.userId)
        ? current.filter((uid) => uid !== params.userId)
        : [...current, params.userId];
      if (updated.length === 0) {
        delete nextReactions[params.emoji];
      } else {
        nextReactions[params.emoji] = updated;
      }

      tx.update(msgRef, { reactions: nextReactions });
      return {
        ...msg,
        reactions: nextReactions,
      };
    });
  }

  async deleteLeagueMessage(params: {
    leagueId: string;
    messageId: string;
    actorUid: string;
  }): Promise<"deleted" | "not_found" | "forbidden"> {
    const leagueRef = this.db.collection("leagues").doc(params.leagueId);
    const msgRef = this.db.collection("leagueMessages").doc(params.messageId);
    return this.db.runTransaction<"deleted" | "not_found" | "forbidden">(async (tx) => {
      const [leagueSnap, msgSnap] = await Promise.all([tx.get(leagueRef), tx.get(msgRef)]);
      if (!leagueSnap.exists || !msgSnap.exists) {
        return "not_found";
      }
      const league = leagueSnap.data() as LeagueRecord;
      const msg = msgSnap.data() as LeagueMessageRecord;
      if (msg.leagueId !== params.leagueId) {
        return "not_found";
      }
      if (!league.memberUids.includes(params.actorUid)) {
        return "forbidden";
      }
      if (msg.authorUid !== params.actorUid && league.commissionerUid !== params.actorUid) {
        return "forbidden";
      }
      tx.delete(msgRef);
      return "deleted";
    });
  }

  async createOAuthStateNonce(record: OAuthStateNonceRecord): Promise<void> {
    await this.db
      .collection("oauthStateNonces")
      .doc(record.nonce)
      .set(stripUndefined({ ...record }));
  }

  async consumeOAuthStateNonce(
    nonce: string,
    userId: string,
    provider: OAuthProvider,
    nowUtcIso: string,
  ): Promise<"ok" | "not_found" | "used" | "expired" | "mismatch"> {
    const ref = this.db.collection("oauthStateNonces").doc(nonce);
    return this.db.runTransaction<"ok" | "not_found" | "used" | "expired" | "mismatch">(
      async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          return "not_found";
        }
        const existing = snap.data() as OAuthStateNonceRecord;
        if (existing.userId !== userId || existing.provider !== provider) {
          return "mismatch";
        }
        if (existing.usedAt !== undefined) {
          return "used";
        }
        if (Date.parse(nowUtcIso) >= Date.parse(existing.expiresAt)) {
          return "expired";
        }
        tx.update(ref, { usedAt: nowUtcIso });
        return "ok";
      },
    );
  }

  async upsertOAuthConnection(record: OAuthConnectionRecord): Promise<void> {
    await this.db
      .collection("oauthConnections")
      .doc(record.connectionId)
      .set(stripUndefined({ ...record, scopes: [...record.scopes] }));
  }

  async getOAuthConnection(
    userId: string,
    provider: OAuthProvider,
  ): Promise<OAuthConnectionRecord | null> {
    const snap = await this.db.collection("oauthConnections").doc(`${userId}_${provider}`).get();
    if (!snap.exists) {
      return null;
    }
    const rec = snap.data() as OAuthConnectionRecord;
    return rec.userId === userId ? rec : null;
  }

  async listOAuthConnections(userId: string): Promise<OAuthConnectionRecord[]> {
    const snap = await this.db.collection("oauthConnections").where("userId", "==", userId).get();
    return snap.docs
      .map((d) => d.data() as OAuthConnectionRecord)
      .sort((a, b) => a.provider.localeCompare(b.provider));
  }

  async deleteOAuthConnection(userId: string, provider: OAuthProvider): Promise<boolean> {
    const ref = this.db.collection("oauthConnections").doc(`${userId}_${provider}`);
    const snap = await ref.get();
    if (!snap.exists) {
      return false;
    }
    const data = snap.data() as OAuthConnectionRecord;
    if (data.userId !== userId) {
      return false;
    }
    await ref.delete();
    return true;
  }

  async deleteAllUserData(userId: string): Promise<DeleteUserDataResult> {
    const collections = [
      ["dailySnapshots", "snapshotsDeleted"],
      ["workouts", "workoutsDeleted"],
      ["ingestTokens", "tokensDeleted"],
      ["oauthConnections", "oauthConnectionsDeleted"],
      ["oauthStateNonces", "oauthNoncesDeleted"],
    ] as const;

    const result: DeleteUserDataResult = {
      snapshotsDeleted: 0,
      workoutsDeleted: 0,
      tokensDeleted: 0,
      oauthConnectionsDeleted: 0,
      oauthNoncesDeleted: 0,
    };

    const refsToDelete: FirebaseFirestore.DocumentReference[] = [];
    for (const [colName, countKey] of collections) {
      const snap = await this.db.collection(colName).where("userId", "==", userId).get();
      result[countKey] = snap.docs.length;
      for (const doc of snap.docs) {
        refsToDelete.push(doc.ref);
      }
    }

    for (let i = 0; i < refsToDelete.length; i += FIRESTORE_BATCH_SAFE_LIMIT) {
      const chunk = refsToDelete.slice(i, i + FIRESTORE_BATCH_SAFE_LIMIT);
      const batch = this.db.batch();
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    return result;
  }

  async getLeagueMessageById(
    leagueId: string,
    messageId: string,
  ): Promise<LeagueMessageRecord | null> {
    const snap = await this.db.collection("leagueMessages").doc(messageId).get();
    if (!snap.exists) {
      return null;
    }
    const data = snap.data() as LeagueMessageRecord;
    return data.leagueId === leagueId ? data : null;
  }

  async transferLeagueCommissioner(
    leagueId: string,
    nextCommissionerUid: string,
    updatedAtIso: string,
  ): Promise<LeagueRecord | null> {
    const leagueRef = this.db.collection("leagues").doc(leagueId);
    return this.db.runTransaction<LeagueRecord | null>(async (tx) => {
      const snap = await tx.get(leagueRef);
      if (!snap.exists) {
        return null;
      }
      const league = snap.data() as LeagueRecord;
      if (!league.memberUids.includes(nextCommissionerUid)) {
        return null;
      }
      tx.update(leagueRef, {
        commissionerUid: nextCommissionerUid,
        updatedAt: updatedAtIso,
      });
      return {
        ...league,
        commissionerUid: nextCommissionerUid,
        updatedAt: updatedAtIso,
      };
    });
  }

  async deleteUserSocialData(
    userId: string,
  ): Promise<{ messagesDeleted: number; blocksDeleted: number }> {
    const [msgSnap, blockerSnap, blockedSnap] = await Promise.all([
      this.db.collection("leagueMessages").where("authorUid", "==", userId).get(),
      this.db.collection("userBlocks").where("blockerUid", "==", userId).get(),
      this.db.collection("userBlocks").where("blockedUid", "==", userId).get(),
    ]);
    const uniqueRefs = new Map<string, FirebaseFirestore.DocumentReference>();
    for (const doc of msgSnap.docs) {
      uniqueRefs.set(doc.ref.path, doc.ref);
    }
    const blockRefs = new Map<string, FirebaseFirestore.DocumentReference>();
    for (const doc of [...blockerSnap.docs, ...blockedSnap.docs]) {
      blockRefs.set(doc.ref.path, doc.ref);
      uniqueRefs.set(doc.ref.path, doc.ref);
    }
    const refsToDelete = [...uniqueRefs.values()];
    for (let i = 0; i < refsToDelete.length; i += FIRESTORE_BATCH_SAFE_LIMIT) {
      const chunk = refsToDelete.slice(i, i + FIRESTORE_BATCH_SAFE_LIMIT);
      const batch = this.db.batch();
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }
    return {
      messagesDeleted: msgSnap.docs.length,
      blocksDeleted: blockRefs.size,
    };
  }

  async createMessageReport(report: MessageReportRecord): Promise<void> {
    await this.db
      .collection("messageReports")
      .doc(report.reportId)
      .set(stripUndefined({ ...report }));
  }

  private userBlockDocId(blockerUid: string, blockedUid: string): string {
    return createHash("sha256").update(`${blockerUid}\0${blockedUid}`).digest("hex");
  }

  async blockUser(params: {
    blockerUid: string;
    blockedUid: string;
    displayName: string;
    blockedAt: string;
  }): Promise<BlockedUserRecord> {
    const docId = this.userBlockDocId(params.blockerUid, params.blockedUid);
    await this.db.collection("userBlocks").doc(docId).set({
      blockerUid: params.blockerUid,
      blockedUid: params.blockedUid,
      displayName: params.displayName,
      blockedAt: params.blockedAt,
    });
    return {
      blockedUid: params.blockedUid,
      displayName: params.displayName,
      blockedAt: params.blockedAt,
    };
  }

  async unblockUser(blockerUid: string, blockedUid: string): Promise<boolean> {
    const docId = this.userBlockDocId(blockerUid, blockedUid);
    const ref = this.db.collection("userBlocks").doc(docId);
    const snap = await ref.get();
    if (!snap.exists) {
      return false;
    }
    await ref.delete();
    return true;
  }

  async listBlockedUsers(blockerUid: string): Promise<BlockedUserRecord[]> {
    const snap = await this.db.collection("userBlocks").where("blockerUid", "==", blockerUid).get();
    return snap.docs
      .map((doc) => {
        const d = doc.data() as {
          blockedUid: string;
          displayName: string;
          blockedAt: string;
        };
        return {
          blockedUid: d.blockedUid,
          displayName: d.displayName,
          blockedAt: d.blockedAt,
        };
      })
      .sort((a, b) => b.blockedAt.localeCompare(a.blockedAt));
  }

  async getUserProfile(uid: string): Promise<UserProfileRecord | null> {
    const snap = await this.db.collection("userProfiles").doc(uid).get();
    if (!snap.exists) {
      return null;
    }
    const d = snap.data() as Partial<UserProfileRecord>;
    return {
      uid,
      teamName: typeof d.teamName === "string" ? d.teamName : null,
      timeZone: typeof d.timeZone === "string" ? d.timeZone : null,
      dayResetHour: typeof d.dayResetHour === "number" ? d.dayResetHour : null,
      notifications: normalizeNotificationPrefs(d.notifications),
      updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : "",
    };
  }

  async upsertUserProfile(profile: UserProfileRecord): Promise<void> {
    await this.db
      .collection("userProfiles")
      .doc(profile.uid)
      .set({ ...profile, notifications: { ...profile.notifications } });
  }

  async deleteUserProfile(uid: string): Promise<boolean> {
    const ref = this.db.collection("userProfiles").doc(uid);
    const snap = await ref.get();
    if (!snap.exists) {
      return false;
    }
    await ref.delete();
    return true;
  }
}
