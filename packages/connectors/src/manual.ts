import type { ConnectorContext, NormalizedPayload, WearableConnector } from "./index.js";
import { normalizeStandardMetricsPayload } from "./validation.js";

export class ManualConnector implements WearableConnector {
  readonly source = "manual" as const;
  readonly provenance = "manual" as const;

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
