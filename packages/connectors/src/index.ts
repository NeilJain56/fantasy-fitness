import type {
  DailyMetricSnapshot,
  Provenance,
  WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";

export type WearableSource =
  "apple_shortcut" | "health_auto_export" | "manual" | "simulator" | "fitbit" | "strava";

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
export {
  buildHealthAutoExportGuide,
  HealthAutoExportConnector,
  type HealthAutoExportGuide,
} from "./health-auto-export.js";
export {
  isHealthAutoExportPayload,
  type ParsedHealthDay,
  type ParsedHealthImportBatch,
  type ParsedHealthImportResult,
  type ParsedHealthWorkout,
  parseHealthAutoExportToDailyPayload,
  parseHealthImportText,
} from "./import-parser.js";
export { buildDailySnapshotKey, buildWorkoutKey, hashSecretToken } from "./keys.js";
export { ManualConnector } from "./manual.js";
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
