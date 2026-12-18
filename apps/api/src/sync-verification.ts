import type { Provenance } from "@fantasy-fitness/scoring-engine";
import type { AppStore, OAuthProvider } from "./store.js";

export type SyncVerificationMethod = "oauth" | "watch_token" | "snapshot";

export interface SyncVerificationStatus {
  verified: boolean;
  methods: SyncVerificationMethod[];
  connectedProviders: OAuthProvider[];
  verifiedTokenCount: number;
  realSnapshotCount: number;
  latestSnapshotDate: string | null;
  latestProvenance: Provenance | null;
  verifiedAt: string | null;
}

const PROVENANCE_RANK: Record<Provenance, number> = {
  oauth: 4,
  watch: 3,
  shortcut: 2,
  manual: 1,
  simulator: 0,
};

function maxIso(current: string | null, candidate: string | undefined): string | null {
  if (!candidate) return current;
  if (!current) return candidate;
  const currentMs = Date.parse(current);
  const candidateMs = Date.parse(candidate);
  if (Number.isNaN(candidateMs)) return current;
  if (Number.isNaN(currentMs)) return candidate;
  return candidateMs > currentMs ? candidate : current;
}

export async function computeUserSyncVerification(
  store: AppStore,
  userId: string,
): Promise<SyncVerificationStatus> {
  const [oauthConnections, ingestTokens, snapshots] = await Promise.all([
    store.listOAuthConnections(userId),
    store.listIngestTokens(userId),
    store.listUserSnapshots(userId),
  ]);

  const connectedProviders = oauthConnections.map((c) => c.provider);
  const verifiedTokens = ingestTokens.filter(
    (t) => t.revokedAt === undefined && t.lastUsedAt !== undefined,
  );
  const realSnapshots = snapshots.filter((s) => s.provenance !== "simulator");

  const methods: SyncVerificationMethod[] = [];
  if (connectedProviders.length > 0) {
    methods.push("oauth");
  }
  if (verifiedTokens.length > 0) {
    methods.push("watch_token");
  }
  if (realSnapshots.length > 0) {
    methods.push("snapshot");
  }

  let latestSnapshotDate: string | null = null;
  let latestProvenance: Provenance | null = null;
  let verifiedAt: string | null = null;

  for (const conn of oauthConnections) {
    verifiedAt = maxIso(verifiedAt, conn.lastSyncedAt ?? conn.connectedAt);
  }
  for (const tok of verifiedTokens) {
    verifiedAt = maxIso(verifiedAt, tok.lastUsedAt);
  }
  for (const snap of realSnapshots) {
    if (
      latestSnapshotDate === null ||
      snap.localDate > latestSnapshotDate ||
      (snap.localDate === latestSnapshotDate &&
        latestProvenance !== null &&
        PROVENANCE_RANK[snap.provenance] > PROVENANCE_RANK[latestProvenance])
    ) {
      latestSnapshotDate = snap.localDate;
      latestProvenance = snap.provenance;
    }
  }

  return {
    verified: methods.length > 0,
    methods,
    connectedProviders,
    verifiedTokenCount: verifiedTokens.length,
    realSnapshotCount: realSnapshots.length,
    latestSnapshotDate,
    latestProvenance,
    verifiedAt,
  };
}
