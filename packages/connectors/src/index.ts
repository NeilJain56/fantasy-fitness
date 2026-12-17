import type {
  DailyMetricSnapshot,
  Provenance,
  WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";

export type WearableSource = "apple_shortcut" | "manual" | "simulator" | "fitbit" | "strava";

export interface ConnectorContext {
  userId: string;
  defaultTimeZone: string;
}

export interface NormalizedPayload {
  source: WearableSource;
  provenance: Provenance;
  snapshots: DailyMetricSnapshot[];
  workouts: WorkoutEvent[];
}

export interface WearableConnector {
  readonly source: WearableSource;
  readonly provenance: Provenance;
  normalize(rawPayload: unknown, context: ConnectorContext): NormalizedPayload;
}
