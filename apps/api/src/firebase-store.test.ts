import { DEFAULT_SCORING_RULESET } from "@fantasy-fitness/scoring-engine";
import type { Firestore } from "firebase-admin/firestore";
import { beforeEach, describe, expect, it, vi } from "vitest";

const appState = {
  apps: [] as { name: string; options: { projectId?: string } }[],
  verifyIdToken: vi.fn(async (token: string, checkRevoked?: boolean) => ({
    uid: `verified-${token}`,
    email: "user@example.com",
    name: checkRevoked ? "Checked User" : "Unchecked User",
  })),
  getFirestoreArgs: [] as { appName: string; databaseId: string }[],
};

vi.mock("firebase-admin/app", () => ({
  getApps: () => appState.apps,
  initializeApp: vi.fn((options: { projectId?: string }, name: string) => {
    const app = { name, options };
    appState.apps.push(app);
    return app;
  }),
}));

vi.mock("firebase-admin/auth", () => ({
  getAuth: vi.fn(() => ({
    verifyIdToken: appState.verifyIdToken,
  })),
}));

vi.mock("firebase-admin/firestore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("firebase-admin/firestore")>();
  return {
    ...actual,
    getFirestore: vi.fn((app: { name: string }, databaseId: string) => {
      appState.getFirestoreArgs.push({ appName: app.name, databaseId });
      return {} as Firestore;
    }),
  };
});

import { initializeApp } from "firebase-admin/app";
import { FirebaseAuthVerifier, FirestoreAppStore } from "./firebase-store.js";

function cloneDoc<T>(val: T): T {
  return structuredClone(val);
}

function createFakeFirestore() {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  const committedBatches: { ops: { col: string; id: string; data: Record<string, unknown> }[] }[] =
    [];

  const getCol = (name: string) => {
    let map = collections.get(name);
    if (!map) {
      map = new Map();
      collections.set(name, map);
    }
    return map;
  };

  const applyFieldUpdates = (
    target: Record<string, unknown>,
    updates: Record<string, unknown>,
  ): Record<string, unknown> => {
    const next = { ...target };
    for (const [key, value] of Object.entries(updates)) {
      if (
        value &&
        typeof value === "object" &&
        "elements" in value &&
        Array.isArray((value as { elements?: unknown[] }).elements)
      ) {
        const existing = Array.isArray(next[key]) ? [...(next[key] as unknown[])] : [];
        for (const el of (value as { elements: unknown[] }).elements) {
          if (!existing.includes(el)) {
            existing.push(el);
          }
        }
        next[key] = existing;
      } else {
        next[key] = cloneDoc(value);
      }
    }
    return next;
  };

  const makeDocRef = (colName: string, id: string) => ({
    id,
    path: `${colName}/${id}`,
    __colName: colName,
    async set(data: Record<string, unknown>) {
      getCol(colName).set(id, cloneDoc(data));
    },
    async update(data: Record<string, unknown>) {
      const existing = getCol(colName).get(id);
      if (!existing) {
        throw new Error(`Document missing: ${colName}/${id}`);
      }
      getCol(colName).set(id, applyFieldUpdates(existing, data));
    },
    async get() {
      const data = getCol(colName).get(id);
      return {
        exists: data !== undefined,
        id,
        ref: makeDocRef(colName, id),
        data: () => (data ? cloneDoc(data) : undefined),
      };
    },
    async delete() {
      getCol(colName).delete(id);
    },
  });

  const makeQuery = (
    colName: string,
    filters: { field: string; op: string; value: unknown }[] = [],
    limitCount?: number,
  ) => ({
    where(field: string, op: string, value: unknown) {
      return makeQuery(colName, [...filters, { field, op, value }], limitCount);
    },
    limit(n: number) {
      return makeQuery(colName, filters, n);
    },
    async get() {
      const all = [...getCol(colName).entries()];
      const matched = all.filter(([, doc]) =>
        filters.every((f) => {
          if (f.op === "==") {
            return doc[f.field] === f.value;
          }
          if (f.op === "array-contains") {
            const fieldVal = doc[f.field];
            return Array.isArray(fieldVal) && fieldVal.includes(f.value);
          }
          if (f.op === "in" && Array.isArray(f.value)) {
            return f.value.includes(doc[f.field]);
          }
          return true;
        }),
      );
      const sliced = limitCount !== undefined ? matched.slice(0, limitCount) : matched;
      return {
        docs: sliced.map(([id, doc]) => ({
          id,
          ref: makeDocRef(colName, id),
          data: () => cloneDoc(doc),
        })),
      };
    },
  });

  const db = {
    collection(colName: string) {
      return {
        doc(id: string) {
          return makeDocRef(colName, id);
        },
        where(field: string, op: string, value: unknown) {
          return makeQuery(colName, [{ field, op, value }]);
        },
      };
    },
    async runTransaction<T>(fn: (tx: Record<string, unknown>) => Promise<T>): Promise<T> {
      const stagedWrites: (() => void)[] = [];
      const tx = {
        async get(refOrQuery: { get?: () => Promise<unknown> }) {
          if (typeof refOrQuery.get === "function") {
            return refOrQuery.get();
          }
          throw new Error("Unsupported tx.get target");
        },
        create(ref: { __colName: string; id: string }, data: Record<string, unknown>) {
          if (getCol(ref.__colName).has(ref.id)) {
            throw new Error(`ALREADY_EXISTS: ${ref.__colName}/${ref.id}`);
          }
          stagedWrites.push(() => {
            getCol(ref.__colName).set(ref.id, cloneDoc(data));
          });
        },
        set(ref: { __colName: string; id: string }, data: Record<string, unknown>) {
          stagedWrites.push(() => {
            getCol(ref.__colName).set(ref.id, cloneDoc(data));
          });
        },
        update(ref: { __colName: string; id: string }, data: Record<string, unknown>) {
          stagedWrites.push(() => {
            const existing = getCol(ref.__colName).get(ref.id);
            if (!existing) {
              throw new Error(`NOT_FOUND: ${ref.__colName}/${ref.id}`);
            }
            getCol(ref.__colName).set(ref.id, applyFieldUpdates(existing, data));
          });
        },
        delete(ref: { __colName: string; id: string }) {
          stagedWrites.push(() => {
            getCol(ref.__colName).delete(ref.id);
          });
        },
      };
      const result = await fn(tx);
      for (const write of stagedWrites) {
        write();
      }
      return result;
    },
    batch() {
      const ops: {
        col: string;
        id: string;
        data: Record<string, unknown>;
        kind: "set" | "update";
      }[] = [];
      return {
        set(ref: { __colName: string; id: string }, data: Record<string, unknown>) {
          ops.push({ col: ref.__colName, id: ref.id, data, kind: "set" });
        },
        update(ref: { __colName: string; id: string }, data: Record<string, unknown>) {
          ops.push({ col: ref.__colName, id: ref.id, data, kind: "update" });
        },
        async commit() {
          for (const op of ops) {
            if (op.kind === "set") {
              getCol(op.col).set(op.id, cloneDoc(op.data));
              continue;
            }
            const existing = getCol(op.col).get(op.id);
            if (!existing) {
              throw new Error(`Batch target missing: ${op.col}/${op.id}`);
            }
            getCol(op.col).set(op.id, applyFieldUpdates(existing, op.data));
          }
          committedBatches.push({ ops: [...ops] });
        },
      };
    },
  };

  return {
    db: db as unknown as Firestore,
    collections,
    committedBatches,
  };
}

describe("FirestoreAppStore & FirebaseAuthVerifier", () => {
  beforeEach(() => {
    appState.apps.length = 0;
    appState.getFirestoreArgs.length = 0;
    vi.clearAllMocks();
  });

  it("initializes named admin app per projectId and verifies Firebase ID tokens with revocation checks", async () => {
    const verifier = new FirebaseAuthVerifier({ projectId: "proj-alpha" });
    expect(initializeApp).toHaveBeenCalledWith({ projectId: "proj-alpha" }, "proj-alpha");

    const user = await verifier.verifyUserToken("tok-123");
    expect(appState.verifyIdToken).toHaveBeenCalledWith("tok-123", true);
    expect(user).toEqual({
      uid: "verified-tok-123",
      email: "user@example.com",
      displayName: "Checked User",
    });

    const store = new FirestoreAppStore({ projectId: "proj-alpha", firestoreDatabaseId: "ff-db" });
    expect(store).toBeDefined();
    expect(appState.getFirestoreArgs).toEqual([{ appName: "proj-alpha", databaseId: "ff-db" }]);
  });

  it("uses tx.create atomically for out-of-order ruleset versions without overwriting prior versions", async () => {
    const fake = createFakeFirestore();
    const store = new FirestoreAppStore(
      { projectId: "proj-test", firestoreDatabaseId: "ff-db" },
      fake.db,
    );

    await store.createLeagueWithRuleset(
      {
        leagueId: "lg-1",
        name: "Rules League",
        commissionerUid: "u-alice",
        memberUids: ["u-alice", "u-bob"],
        memberProfiles: {
          "u-alice": { uid: "u-alice", displayName: "Alice" },
          "u-bob": { uid: "u-bob", displayName: "Bob" },
        },
        isDemo: false,
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 8,
        regularSeasonWeeks: 6,
        statCorrectionHours: 24,
        activeRulesetVersion: 1,
        useLeagueMedian: true,
        irPassesPerSeason: 1,
        irUsageByUser: {},
        scheduleSeed: 42,
        createdAt: "2026-04-01T00:00:00.000Z",
        updatedAt: "2026-04-01T00:00:00.000Z",
      },
      {
        rulesetId: "lg-1_v1",
        leagueId: "lg-1",
        version: 1,
        effectiveFromWeek: 1,
        memberUids: ["u-alice", "u-bob"],
        ruleset: { ...DEFAULT_SCORING_RULESET },
        createdByUid: "u-alice",
        createdAt: "2026-04-01T00:00:00.000Z",
      },
    );

    const v2 = await store.createNextLeagueRuleset({
      leagueId: "lg-1",
      effectiveFromWeek: 5,
      currentWeekNumber: 1,
      rulesetPatch: { stepsTier1PerThousand: 3 },
      createdByUid: "u-alice",
      createdAt: "2026-04-07T00:00:00.000Z",
    });
    expect(v2.ok).toBe(true);
    if (v2.ok) {
      expect(v2.record.version).toBe(2);
      expect(v2.record.rulesetId).toBe("lg-1_v2");
      expect(v2.record.effectiveFromWeek).toBe(5);
      expect(v2.record.ruleset.stepsTier1PerThousand).toBe(3);
    }

    const v3 = await store.createNextLeagueRuleset({
      leagueId: "lg-1",
      effectiveFromWeek: 2,
      currentWeekNumber: 1,
      rulesetPatch: { stepsTier1PerThousand: 2 },
      createdByUid: "u-alice",
      createdAt: "2026-04-07T01:00:00.000Z",
    });
    expect(v3.ok).toBe(true);
    if (v3.ok) {
      expect(v3.record.version).toBe(3);
      expect(v3.record.effectiveFromWeek).toBe(2);
      expect(v3.record.ruleset.stepsTier1PerThousand).toBe(2);
    }

    const pastReject = await store.createNextLeagueRuleset({
      leagueId: "lg-1",
      effectiveFromWeek: 2,
      currentWeekNumber: 2,
      rulesetPatch: { stepsTier1PerThousand: 4 },
      createdByUid: "u-alice",
      createdAt: "2026-04-14T00:00:00.000Z",
    });
    expect(pastReject).toMatchObject({ ok: false, code: "IMMUTABLE_PAST_WEEK_RULESET" });

    const league = await store.getLeagueById("lg-1");
    expect(league?.activeRulesetVersion).toBe(3);
  });

  it("chunks memberUids arrayUnion sync batches below 450 ops when joining a large league", async () => {
    const fake = createFakeFirestore();
    const store = new FirestoreAppStore(
      { projectId: "proj-batch", firestoreDatabaseId: "ff-db" },
      fake.db,
    );

    await store.createLeagueWithRuleset(
      {
        leagueId: "lg-big",
        name: "Big Season",
        commissionerUid: "u-alice",
        memberUids: ["u-alice"],
        memberProfiles: { "u-alice": { uid: "u-alice", displayName: "Alice" } },
        isDemo: false,
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 16,
        regularSeasonWeeks: 13,
        statCorrectionHours: 24,
        activeRulesetVersion: 1,
        useLeagueMedian: true,
        irPassesPerSeason: 1,
        irUsageByUser: {},
        scheduleSeed: 99,
        createdAt: "2026-04-01T00:00:00.000Z",
        updatedAt: "2026-04-01T00:00:00.000Z",
      },
      {
        rulesetId: "lg-big_v1",
        leagueId: "lg-big",
        version: 1,
        effectiveFromWeek: 1,
        memberUids: ["u-alice"],
        ruleset: { ...DEFAULT_SCORING_RULESET },
        createdByUid: "u-alice",
        createdAt: "2026-04-01T00:00:00.000Z",
      },
    );
    fake.committedBatches.length = 0;

    // Seed 460 allyPicks docs (plus 1 ruleset doc = 461 league collection docs > 450 safe batch limit).
    const allyCol = new Map<string, Record<string, unknown>>();
    fake.collections.set("allyPicks", allyCol);
    for (let i = 0; i < 460; i++) {
      allyCol.set(`pick-${i}`, {
        pickId: `pick-${i}`,
        leagueId: "lg-big",
        weekNumber: 1,
        pickerId: "u-alice",
        targetUserId: "u-alice",
        opponentUserId: null,
        metricCategory: "steps",
        memberUids: ["u-alice"],
        lockedAt: "2026-04-06T00:00:00.000Z",
        updatedAt: "2026-04-01T00:00:00.000Z",
      });
    }

    await store.createLeagueInvite({
      inviteId: "inv-1",
      leagueId: "lg-big",
      tokenHash: "hash-big",
      createdByUid: "u-alice",
      maxUses: 10,
      usedCount: 0,
      expiresAt: "2026-04-10T00:00:00.000Z",
      createdAt: "2026-04-01T00:00:00.000Z",
    });

    const outcome = await store.joinLeagueWithInvite({
      tokenHash: "hash-big",
      userId: "u-bob",
      displayName: "Bob",
      nowUtcIso: "2026-04-02T00:00:00.000Z",
    });

    expect(outcome.ok).toBe(true);
    expect(fake.committedBatches).toHaveLength(2);
    expect(fake.committedBatches[0]?.ops).toHaveLength(450);
    expect(fake.committedBatches[1]?.ops).toHaveLength(11);
    expect(allyCol.get("pick-459")?.memberUids).toEqual(["u-alice", "u-bob"]);
  });

  it("deleteWorkout deletes owner manual workout while refusing cross-user deletion and listWorkoutsByKeys filters by owner", async () => {
    const fake = createFakeFirestore();
    const store = new FirestoreAppStore(
      { projectId: "proj-del", firestoreDatabaseId: "ff-db" },
      fake.db,
    );

    await store.upsertWorkout({
      idempotencyKey: "w-alice-1",
      userId: "u-alice",
      source: "manual",
      externalId: "manual-2026-04-06",
      type: "Manual Activity",
      startedAt: "2026-04-06T12:00:00.000Z",
      durationSec: 1800,
      provenance: "manual",
    });
    await store.upsertWorkout({
      idempotencyKey: "w-bob-1",
      userId: "u-bob",
      source: "manual",
      externalId: "manual-2026-04-06",
      type: "Manual Activity",
      startedAt: "2026-04-06T12:00:00.000Z",
      durationSec: 1800,
      provenance: "manual",
    });

    const filtered = await store.listWorkoutsByKeys(
      ["w-alice-1", "w-bob-1", "w-missing"],
      "u-alice",
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.idempotencyKey).toBe("w-alice-1");

    // Cross-user deletion must be refused and preserve document
    expect(await store.deleteWorkout("w-alice-1", "u-bob")).toBe(false);
    expect(fake.collections.get("workouts")?.has("w-alice-1")).toBe(true);

    // Owner deletion succeeds and removes document
    expect(await store.deleteWorkout("w-alice-1", "u-alice")).toBe(true);
    expect(fake.collections.get("workouts")?.has("w-alice-1")).toBe(false);
    expect(await store.deleteWorkout("w-alice-1", "u-alice")).toBe(false);
  });
});
