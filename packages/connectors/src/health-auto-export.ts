import { parseHealthAutoExportToDailyPayload } from "./import-parser.js";
import type { ConnectorContext, NormalizedPayload, WearableConnector } from "./index.js";
import { normalizeStandardMetricsPayload } from "./validation.js";

export interface HealthAutoExportGuide {
  endpoint: string;
  method: "POST";
  headers: Record<string, string>;
  steps: string[];
}

export function buildHealthAutoExportGuide(apiBaseUrl: string): HealthAutoExportGuide {
  const normalizedBase = apiBaseUrl.replace(/\/+$/, "");
  return {
    endpoint: `${normalizedBase}/api/ingest/health-auto-export`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer <YOUR_PERSONAL_SYNC_TOKEN>",
    },
    steps: [
      "Install 'Health Auto Export - JSON+CSV' on your iPhone and enable HealthKit permissions for Steps, Sleep Analysis, Exercise Time, VO2 Max, Resting HR, and Workouts.",
      "Create a REST API Automation with Export Format = JSON (v2), summarize by Day, and paste the webhook URL + Authorization Bearer header.",
      "Tap Manual Export or wait for your scheduled automatic sync, then click 'Verify Watch Sync' inside Fantasy Fitness.",
    ],
  };
}

export class HealthAutoExportConnector implements WearableConnector {
  readonly source = "health_auto_export" as const;
  readonly provenance = "shortcut" as const;

  normalize(rawPayload: unknown, context: ConnectorContext): NormalizedPayload {
    const parsed = parseHealthAutoExportToDailyPayload(rawPayload, context.defaultTimeZone);
    const normalized = normalizeStandardMetricsPayload({
      rawPayload: {
        days: parsed.days,
        ...(parsed.workouts.length > 0 ? { workouts: parsed.workouts } : {}),
      },
      userId: context.userId,
      source: this.source,
      provenance: this.provenance,
    });
    return {
      source: this.source,
      provenance: this.provenance,
      snapshots: normalized.snapshots,
      workouts: normalized.workouts,
    };
  }
}
