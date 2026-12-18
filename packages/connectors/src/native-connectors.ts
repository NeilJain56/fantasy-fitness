import type { ConnectorContext, NormalizedPayload, WearableConnector } from "./index.js";
import { normalizeStandardMetricsPayload } from "./validation.js";

export class AppleHealthKitConnector implements WearableConnector {
  readonly source = "apple_healthkit" as const;
  readonly provenance = "watch" as const;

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

export class HealthConnectConnector implements WearableConnector {
  readonly source = "health_connect" as const;
  readonly provenance = "watch" as const;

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
