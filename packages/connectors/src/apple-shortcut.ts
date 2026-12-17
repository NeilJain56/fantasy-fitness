import type { ConnectorContext, NormalizedPayload, WearableConnector } from "./index.js";
import { normalizeStandardMetricsPayload } from "./validation.js";

export interface AppleShortcutTemplate {
  endpoint: string;
  method: "POST";
  headers: Record<string, string>;
  samplePayload: Record<string, unknown>;
  steps: string[];
}

export function buildAppleShortcutTemplate(apiBaseUrl: string): AppleShortcutTemplate {
  const normalizedBase = apiBaseUrl.replace(/\/+$/, "");
  return {
    endpoint: `${normalizedBase}/api/ingest/metrics`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer <YOUR_PERSONAL_SYNC_TOKEN>",
    },
    samplePayload: {
      localDate: "2026-04-06",
      steps: 10420,
      sleepMinutes: 465,
      zone2Minutes: 35,
      activeMinutes: 48,
      workoutCount: 1,
      vo2Max: 47.2,
      restingHr: 54,
      workouts: [
        {
          externalId: "hk-2026-04-06-run-1",
          type: "run",
          startedAt: "2026-04-06T07:15:00-04:00",
          durationSec: 2100,
          zone2Minutes: 30,
          activeKcal: 360,
        },
      ],
    },
    steps: [
      "Open Apple Shortcuts on your iPhone and create a new Shortcut named 'Sync Fantasy Fitness'.",
      "Add 'Find Health Samples' actions for Today's Steps, Sleep Analysis, Exercise Minutes, and Workouts synced from your Apple Watch.",
      "Add 'Get Contents of URL' pointing to the endpoint above with Method = POST and your personal Authorization Bearer token header.",
      "Tap the Shortcut once a day (or add a daily 9 PM Personal Automation trigger) to sync into your weekly matchup.",
    ],
  };
}

export class AppleShortcutConnector implements WearableConnector {
  readonly source = "apple_shortcut" as const;
  readonly provenance = "shortcut" as const;

  normalize(rawPayload: unknown, context: ConnectorContext): NormalizedPayload {
    const normalized = normalizeStandardMetricsPayload({
      rawPayload,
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
