import {
  type DailyMetricSnapshot,
  getMatchupWindowStatus,
  isLocalDateInWeek,
  isTimestampInWeek,
  type WeekWindow,
  type WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";
import type { AppStore, IngestTargetDates, IngestTokenRecord } from "./store.js";

export class InMemoryAppStore implements AppStore {
  private readonly snapshots = new Map<string, DailyMetricSnapshot>();
  private readonly workouts = new Map<string, WorkoutEvent>();
  private readonly tokensById = new Map<string, IngestTokenRecord>();
  private readonly tokenIdByHash = new Map<string, string>();
  private readonly userWeekWindows = new Map<string, WeekWindow[]>();

  setUserWeekWindows(userId: string, windows: readonly WeekWindow[]): void {
    this.userWeekWindows.set(userId, [...windows]);
  }

  async upsertDailySnapshot(snapshot: DailyMetricSnapshot): Promise<void> {
    this.snapshots.set(snapshot.idempotencyKey, snapshot);
  }

  async upsertWorkout(workout: WorkoutEvent): Promise<void> {
    this.workouts.set(workout.idempotencyKey, workout);
  }

  async listUserSnapshots(userId: string): Promise<DailyMetricSnapshot[]> {
    const out: DailyMetricSnapshot[] = [];
    for (const snap of this.snapshots.values()) {
      if (snap.userId === userId) {
        out.push(snap);
      }
    }
    return out;
  }

  async listUserWorkouts(userId: string): Promise<WorkoutEvent[]> {
    const out: WorkoutEvent[] = [];
    for (const workout of this.workouts.values()) {
      if (workout.userId === userId) {
        out.push(workout);
      }
    }
    return out;
  }

  async isIngestTargetLockedForUser(
    userId: string,
    target: IngestTargetDates,
    nowUtcIso: string,
  ): Promise<boolean> {
    const windows = this.userWeekWindows.get(userId) ?? [];
    for (const window of windows) {
      if (getMatchupWindowStatus(window, nowUtcIso) !== "final") {
        continue;
      }
      for (const localDate of target.localDates) {
        if (isLocalDateInWeek(localDate, window)) {
          return true;
        }
      }
      for (const ts of target.workoutTimestamps) {
        if (isTimestampInWeek(ts, window)) {
          return true;
        }
      }
    }
    return false;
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
}
