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

export {
  AppleShortcutConnector,
  type AppleShortcutTemplate,
  buildAppleShortcutTemplate,
} from "./apple-shortcut.js";
export { type ConnectorErrorCode, ConnectorValidationError } from "./errors.js";
export { buildDailySnapshotKey, buildWorkoutKey, hashSecretToken } from "./keys.js";
export { ManualConnector } from "./manual.js";
export {
  type DemoArchetype,
  type GenerateDemoWeekInput,
  generateDeterministicDemoWeek,
  SimulatorConnector,
} from "./simulator.js";
export {
  MAX_DAYS_PER_PAYLOAD,
  MAX_WORKOUTS_PER_PAYLOAD,
  normalizeStandardMetricsPayload,
} from "./validation.js";
