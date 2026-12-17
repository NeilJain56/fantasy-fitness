import type { DailyMetricSnapshot, WorkoutEvent } from "@fantasy-fitness/scoring-engine";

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

export interface AppStore {
  upsertDailySnapshot(snapshot: DailyMetricSnapshot): Promise<void>;
  upsertWorkout(workout: WorkoutEvent): Promise<void>;
  listUserSnapshots(userId: string): Promise<DailyMetricSnapshot[]>;
  listUserWorkouts(userId: string): Promise<WorkoutEvent[]>;
  isIngestTargetLockedForUser(
    userId: string,
    target: IngestTargetDates,
    nowUtcIso: string,
  ): Promise<boolean>;
  createIngestToken(record: IngestTokenRecord): Promise<void>;
  listIngestTokens(userId: string): Promise<IngestTokenRecord[]>;
  findActiveIngestTokenByHash(tokenHash: string): Promise<IngestTokenRecord | null>;
  touchIngestToken(tokenId: string, usedAtIso: string): Promise<void>;
  revokeIngestToken(tokenId: string, userId: string, revokedAtIso: string): Promise<boolean>;
}
