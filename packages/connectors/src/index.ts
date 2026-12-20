import type {
  DailyMetricSnapshot,
  Provenance,
  WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";

export type WearableSource = "apple_healthkit" | "health_connect" | "simulator";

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

export { type ConnectorErrorCode, ConnectorValidationError } from "./errors.js";
export { buildDailySnapshotKey, buildWorkoutKey, hashSecretToken } from "./keys.js";
export { AppleHealthKitConnector, HealthConnectConnector } from "./native-connectors.js";
export {
  type NativeHealthDayPayload,
  type NativeHealthEntryMetadata,
  type NativeHealthExerciseBucket,
  type NativeHealthIngestBatch,
  type NativeHealthQuantitySample,
  type NativeHealthRawData,
  type NativeHealthSleepSample,
  type NativeHealthSource,
  type NativeHealthStepBucket,
  type NativeHealthWorkoutPayload,
  type NativeHealthWorkoutSample,
  type NormalizeNativeHealthOptions,
  type NormalizeNativeHealthResult,
  normalizeNativeHealthSamples,
} from "./native-health.js";
export {
  type DemoArchetype,
  type GenerateDemoWeekInput,
  generateDeterministicDemoWeek,
  SimulatorConnector,
} from "./simulator.js";
export {
  assertCleanObjectKeys,
  MAX_DAYS_PER_PAYLOAD,
  MAX_WORKOUTS_PER_PAYLOAD,
  normalizeStandardMetricsPayload,
} from "./validation.js";
