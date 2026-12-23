import { DEFAULT_SCORING_RULESET } from "@fantasy-fitness/scoring-engine";
import type { Firestore } from "firebase-admin/firestore";
import { beforeEach, describe, expect, it, vi } from "vitest";

const appState = {
  apps: [] as { name: string; options: { projectId?: string } }[],
  verifyIdToken: vi.fn(async (token: string, _checkRevoked?: boolean) => ({
    uid: `verified-${token}`,
    email: "user@example.com",
    name: "Signed In User",
    // Signed in 2025-01-01, after tokensValidAfterTime below.
    auth_time: 1_735_689_600,
  })),
  getUser: vi.fn(async (uid: string) => ({
    uid,
    disabled: false,
    tokensValidAfterTime: "Mon, 01 Jan 2024 00:00:00 GMT",
  })),
  deleteUser: vi.fn(async (_uid: string) => undefined),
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
    getUser: appState.getUser,
    deleteUser: appState.deleteUser,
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
        const elements = (value as { elements: unknown[] }).elements;
        const isRemove =
          value.constructor?.name === "ArrayRemoveTransform" ||
          (value as { methodName?: string }).methodName === "FieldValue.arrayRemove";
        if (isRemove) {
          next[key] = existing.filter((el) => !elements.includes(el));
        } else {
          for (const el of elements) {
            if (!existing.includes(el)) {
              existing.push(el);
            }
          }
          next[key] = existing;
        }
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
        data?: Record<string, unknown>;
        kind: "set" | "update" | "delete";
      }[] = [];
      return {
        set(ref: { __colName: string; id: string }, data: Record<string, unknown>) {
          ops.push({ col: ref.__colName, id: ref.id, data, kind: "set" });
        },
        update(ref: { __colName: string; id: string }, data: Record<string, unknown>) {
          ops.push({ col: ref.__colName, id: ref.id, data, kind: "update" });
        },
        delete(ref: { __colName: string; id: string }) {
          ops.push({ col: ref.__colName, id: ref.id, kind: "delete" });
        },
        async commit() {
          for (const op of ops) {
            if (op.kind === "set") {
              getCol(op.col).set(op.id, cloneDoc(op.data ?? {}));
              continue;
            }
            if (op.kind === "delete") {
              getCol(op.col).delete(op.id);
              continue;
            }
            const existing = getCol(op.col).get(op.id);
            if (!existing) {
              throw new Error(`Batch target missing: ${op.col}/${op.id}`);
            }
            getCol(op.col).set(op.id, applyFieldUpdates(existing, op.data ?? {}));
          }
          committedBatches.push({
            ops: ops.map((op) => ({ col: op.col, id: op.id, data: op.data ?? {} })),
          });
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

  it("initializes named admin app per projectId and verifies Firebase ID tokens without revocation check by default", async () => {
    const verifier = new FirebaseAuthVerifier({ projectId: "proj-alpha" });
    expect(initializeApp).toHaveBeenCalledWith({ projectId: "proj-alpha" }, "proj-alpha");

    const user = await verifier.verifyUserToken("tok-123");
    expect(appState.verifyIdToken).toHaveBeenCalledWith("tok-123", false);
    expect(appState.getUser).not.toHaveBeenCalled();
    expect(user).toEqual({
      uid: "verified-tok-123",
      email: "user@example.com",
      displayName: "Signed In User",
    });

    const store = new FirestoreAppStore({ projectId: "proj-alpha", firestoreDatabaseId: "ff-db" });
    expect(store).toBeDefined();
    expect(appState.getFirestoreArgs).toEqual([{ appName: "proj-alpha", databaseId: "ff-db" }]);
  });

  it("checks revocation with a per-uid cache, and rejects deleted, disabled, and signed-out users", async () => {
    let nowMs = Date.parse("2026-04-01T00:00:00.000Z");
    const verifier = new FirebaseAuthVerifier({
      projectId: "proj-alpha",
      checkRevoked: true,
      nowMs: () => nowMs,
    });

    // First request looks the user up; requests within 5 minutes reuse it.
    expect((await verifier.verifyUserToken("tok-a"))?.uid).toBe("verified-tok-a");
    expect(await verifier.verifyUserToken("tok-a")).not.toBeNull();
    expect(appState.getUser).toHaveBeenCalledTimes(1);
    nowMs += 4 * 60_000;
    await verifier.verifyUserToken("tok-a");
    expect(appState.getUser).toHaveBeenCalledTimes(1);

    // After the TTL the lookup runs again and sees tokens revoked after this sign-in.
    nowMs += 2 * 60_000;
    appState.getUser.mockResolvedValueOnce({
      uid: "verified-tok-a",
      disabled: false,
      tokensValidAfterTime: "Wed, 01 Apr 2026 00:00:00 GMT",
    });
    await expect(verifier.verifyUserToken("tok-a")).rejects.toMatchObject({
      code: "auth/id-token-revoked",
    });
    expect(appState.getUser).toHaveBeenCalledTimes(2);

    // Deleted (user-not-found) and disabled accounts are rejected.
    appState.getUser.mockRejectedValueOnce(
      Object.assign(new Error("gone"), { code: "auth/user-not-found" }),
    );
    await expect(verifier.verifyUserToken("tok-deleted")).rejects.toMatchObject({
      code: "auth/user-disabled",
    });
    appState.getUser.mockResolvedValueOnce({
      uid: "verified-tok-off",
      disabled: true,
      tokensValidAfterTime: undefined as unknown as string,
    });
    await expect(verifier.verifyUserToken("tok-off")).rejects.toMatchObject({
      code: "auth/user-disabled",
    });

    // Deleting the account blocks its still-valid token immediately, even with a warm cache.
    expect(await verifier.verifyUserToken("tok-b")).not.toBeNull();
    await verifier.deleteUser("verified-tok-b");
    expect(appState.deleteUser).toHaveBeenCalledWith("verified-tok-b");
    await expect(verifier.verifyUserToken("tok-b")).rejects.toMatchObject({
      code: "auth/user-disabled",
    });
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

  it("removeMemberFromLeague chunks >450-op ACL cleanup and deletes allyPicks involving removed member", async () => {
    const fake = createFakeFirestore();
    const store = new FirestoreAppStore(
      { projectId: "proj-rem", firestoreDatabaseId: "ff-db" },
      fake.db,
    );

    fake.collections.set(
      "leagues",
      new Map([
        [
          "lg-rem",
          {
            leagueId: "lg-rem",
            name: "Removal League",
            timezone: "America/New_York",
            seasonStartDate: "2026-04-06",
            totalWeeks: 16,
            regularSeasonWeeks: 13,
            statCorrectionHours: 24,
            irPassesPerSeason: 1,
            useLeagueMedian: true,
            commissionerUid: "u-alice",
            memberUids: ["u-alice", "u-bob", "u-carol"],
            memberProfiles: {
              "u-alice": { uid: "u-alice", displayName: "Alice" },
              "u-bob": { uid: "u-bob", displayName: "Bob" },
              "u-carol": { uid: "u-carol", displayName: "Carol" },
            },
            irUsageByUser: { "u-bob": [1] },
            scheduleSeed: 7,
            createdAt: "2026-04-01T00:00:00.000Z",
            updatedAt: "2026-04-01T00:00:00.000Z",
          },
        ],
        [
          "lg-other",
          {
            leagueId: "lg-other",
            name: "Untouched Other League",
            memberUids: ["u-alice", "u-bob"],
          },
        ],
      ]),
    );
    fake.collections.set(
      "rulesets",
      new Map([
        [
          "rs-1",
          {
            rulesetId: "rs-1",
            leagueId: "lg-rem",
            version: 1,
            memberUids: ["u-alice", "u-bob", "u-carol"],
          },
        ],
        [
          "rs-other",
          {
            rulesetId: "rs-other",
            leagueId: "lg-other",
            version: 1,
            memberUids: ["u-alice", "u-bob"],
          },
        ],
      ]),
    );
    fake.collections.set(
      "weeklyMatchups",
      new Map([
        [
          "wm-1",
          {
            matchupId: "wm-1",
            leagueId: "lg-rem",
            weekNumber: 1,
            memberUids: ["u-alice", "u-bob", "u-carol"],
          },
        ],
        [
          "wm-other",
          {
            matchupId: "wm-other",
            leagueId: "lg-other",
            weekNumber: 1,
            memberUids: ["u-alice", "u-bob"],
          },
        ],
      ]),
    );

    const allyCol = new Map<string, Record<string, unknown>>();
    allyCol.set("pick-by-bob", {
      pickId: "pick-by-bob",
      leagueId: "lg-rem",
      pickerId: "u-bob",
      targetUserId: "u-carol",
      memberUids: ["u-alice", "u-bob", "u-carol"],
    });
    allyCol.set("pick-for-bob", {
      pickId: "pick-for-bob",
      leagueId: "lg-rem",
      pickerId: "u-alice",
      targetUserId: "u-bob",
      memberUids: ["u-alice", "u-bob", "u-carol"],
    });
    allyCol.set("pick-other", {
      pickId: "pick-other",
      leagueId: "lg-other",
      pickerId: "u-bob",
      targetUserId: "u-alice",
      memberUids: ["u-alice", "u-bob"],
    });
    for (let i = 0; i < 452; i++) {
      allyCol.set(`pick-ac-${i}`, {
        pickId: `pick-ac-${i}`,
        leagueId: "lg-rem",
        pickerId: "u-alice",
        targetUserId: "u-carol",
        memberUids: ["u-alice", "u-bob", "u-carol"],
      });
    }
    fake.collections.set("allyPicks", allyCol);

    const updated = await store.removeMemberFromLeague(
      "lg-rem",
      "u-bob",
      "2026-04-02T00:00:00.000Z",
    );

    expect(updated?.memberUids).toEqual(["u-alice", "u-carol"]);
    expect(updated?.memberProfiles["u-bob"]).toBeUndefined();
    expect(updated?.irUsageByUser["u-bob"]).toBeUndefined();
    expect(allyCol.has("pick-by-bob")).toBe(false);
    expect(allyCol.has("pick-for-bob")).toBe(false);
    expect(allyCol.get("pick-ac-451")?.memberUids).toEqual(["u-alice", "u-carol"]);
    expect(fake.collections.get("rulesets")?.get("rs-1")?.memberUids).toEqual([
      "u-alice",
      "u-carol",
    ]);
    expect(fake.collections.get("weeklyMatchups")?.get("wm-1")?.memberUids).toEqual([
      "u-alice",
      "u-carol",
    ]);
    // Cross-league isolation checks
    expect(fake.collections.get("leagues")?.get("lg-other")?.memberUids).toEqual([
      "u-alice",
      "u-bob",
    ]);
    expect(fake.collections.get("rulesets")?.get("rs-other")?.memberUids).toEqual([
      "u-alice",
      "u-bob",
    ]);
    expect(fake.collections.get("weeklyMatchups")?.get("wm-other")?.memberUids).toEqual([
      "u-alice",
      "u-bob",
    ]);
    expect(allyCol.get("pick-other")?.memberUids).toEqual(["u-alice", "u-bob"]);
    expect(fake.committedBatches).toHaveLength(2);
    expect(fake.committedBatches[0]?.ops).toHaveLength(450);
    expect(fake.committedBatches[1]?.ops).toHaveLength(6);

    expect(
      await store.removeMemberFromLeague("lg-rem", "u-bob", "2026-04-02T00:05:00.000Z"),
    ).toBeNull();
  });

  it("deleteLeague cascades deletes across league collections in <=450-op batches without touching other leagues", async () => {
    const fake = createFakeFirestore();
    const store = new FirestoreAppStore(
      { projectId: "proj-del-lg", firestoreDatabaseId: "ff-db" },
      fake.db,
    );

    fake.collections.set(
      "leagues",
      new Map([
        ["lg-del", { leagueId: "lg-del" }],
        ["lg-other", { leagueId: "lg-other" }],
      ]),
    );
    fake.collections.set(
      "leagueInvites",
      new Map([
        ["inv-1", { inviteId: "inv-1", leagueId: "lg-del" }],
        ["inv-other", { inviteId: "inv-other", leagueId: "lg-other" }],
      ]),
    );
    fake.collections.set(
      "rulesets",
      new Map([
        ["rs-1", { rulesetId: "rs-1", leagueId: "lg-del" }],
        ["rs-other", { rulesetId: "rs-other", leagueId: "lg-other" }],
      ]),
    );
    fake.collections.set(
      "allyPicks",
      new Map([
        ["ap-1", { pickId: "ap-1", leagueId: "lg-del" }],
        ["ap-other", { pickId: "ap-other", leagueId: "lg-other" }],
      ]),
    );

    const matchups = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < 452; i++) {
      matchups.set(`wm-${i}`, { matchupId: `wm-${i}`, leagueId: "lg-del" });
    }
    matchups.set("wm-other", { matchupId: "wm-other", leagueId: "lg-other" });
    fake.collections.set("weeklyMatchups", matchups);

    expect(await store.deleteLeague("lg-del")).toBe(true);
    expect(fake.collections.get("leagues")?.has("lg-del")).toBe(false);
    expect(fake.collections.get("leagues")?.has("lg-other")).toBe(true);
    expect(fake.collections.get("leagueInvites")?.has("inv-other")).toBe(true);
    expect(fake.collections.get("leagueInvites")?.size).toBe(1);
    expect(fake.collections.get("rulesets")?.has("rs-other")).toBe(true);
    expect(fake.collections.get("rulesets")?.size).toBe(1);
    expect(fake.collections.get("allyPicks")?.has("ap-other")).toBe(true);
    expect(fake.collections.get("allyPicks")?.size).toBe(1);
    expect(fake.collections.get("weeklyMatchups")?.has("wm-other")).toBe(true);
    expect(fake.collections.get("weeklyMatchups")?.size).toBe(1);
    expect(fake.committedBatches).toHaveLength(2);
    expect(fake.committedBatches[0]?.ops).toHaveLength(450);
    expect(fake.committedBatches[1]?.ops).toHaveLength(6);
    expect(fake.committedBatches[1]?.ops.at(-1)).toMatchObject({ col: "leagues", id: "lg-del" });
    expect(await store.deleteLeague("lg-del")).toBe(false);

    // Upserting weeklyMatchups or allyPicks on a deleted/missing league writes zero docs
    await store.upsertAllyPick({
      pickId: "ap-deleted",
      leagueId: "lg-del",
      weekNumber: 1,
      pickerId: "u-alice",
      targetUserId: "u-bob",
      opponentUserId: "u-carol",
      metricCategory: "steps",
      memberUids: ["u-alice", "u-bob"],
      lockedAt: "2026-04-06T00:00:00.000Z",
      updatedAt: "2026-04-06T00:00:00.000Z",
    });
    await store.upsertWeeklyMatchups([
      {
        matchupId: "wm-deleted",
        leagueId: "lg-del",
        weekNumber: 1,
        memberUids: ["u-alice", "u-bob"],
        status: "final",
        homeUserId: "u-alice",
        awayUserId: "u-bob",
        homePoints: 50,
        awayPoints: 40,
        finalWinnerId: "u-alice",
        updatedAt: "2026-04-14T00:00:00.000Z",
      },
    ]);
    expect(fake.collections.get("allyPicks")?.has("ap-deleted")).toBe(false);
    expect(fake.collections.get("weeklyMatchups")?.has("wm-deleted")).toBe(false);
  });

  it("persists display names, league settings, idempotent transactional schedule locks, and SCHEDULE_LOCKED joins", async () => {
    const fake = createFakeFirestore();
    const store = new FirestoreAppStore(
      { projectId: "proj-lock", firestoreDatabaseId: "ff-db" },
      fake.db,
    );

    fake.collections.set(
      "leagues",
      new Map([
        [
          "lg-lock",
          {
            leagueId: "lg-lock",
            name: "Before Name",
            timezone: "America/New_York",
            seasonStartDate: "2026-04-06",
            totalWeeks: 16,
            regularSeasonWeeks: 13,
            statCorrectionHours: 24,
            irPassesPerSeason: 1,
            useLeagueMedian: true,
            commissionerUid: "u-alice",
            memberUids: ["u-alice", "u-bob"],
            memberProfiles: {
              "u-alice": { uid: "u-alice", displayName: "Alice" },
              "u-bob": { uid: "u-bob", displayName: "Bob" },
            },
            irUsageByUser: {},
            scheduleSeed: 42,
            createdAt: "2026-04-01T00:00:00.000Z",
            updatedAt: "2026-04-01T00:00:00.000Z",
          },
        ],
        [
          "lg-solo",
          {
            leagueId: "lg-solo",
            name: "Solo League",
            timezone: "America/New_York",
            seasonStartDate: "2026-04-06",
            totalWeeks: 16,
            regularSeasonWeeks: 13,
            statCorrectionHours: 24,
            irPassesPerSeason: 1,
            useLeagueMedian: true,
            commissionerUid: "u-alice",
            memberUids: ["u-alice"],
            memberProfiles: { "u-alice": { uid: "u-alice", displayName: "Alice" } },
            irUsageByUser: {},
            scheduleSeed: 42,
            createdAt: "2026-04-01T00:00:00.000Z",
            updatedAt: "2026-04-01T00:00:00.000Z",
          },
        ],
      ]),
    );

    await store.createLeagueInvite({
      inviteId: "inv-lock",
      tokenHash: "hash-lock",
      leagueId: "lg-lock",
      createdByUid: "u-alice",
      createdAt: "2026-04-01T00:00:00.000Z",
      expiresAt: "2026-04-10T00:00:00.000Z",
      maxUses: 5,
      usedCount: 0,
    });

    const renamedMember = await store.updateMemberDisplayName(
      "lg-lock",
      "u-bob",
      "Coach Bob",
      "2026-04-01T01:00:00.000Z",
    );
    expect(renamedMember?.memberProfiles["u-bob"]?.displayName).toBe("Coach Bob");
    expect(
      await store.updateMemberDisplayName("lg-lock", "u-eve", "Eve", "2026-04-01T01:00:00.000Z"),
    ).toBeNull();

    const patchedLeague = await store.updateLeagueSettings(
      "lg-lock",
      { name: "After Name", timezone: "America/Los_Angeles" },
      "2026-04-01T02:00:00.000Z",
    );
    expect(patchedLeague?.name).toBe("After Name");
    expect(patchedLeague?.timezone).toBe("America/Los_Angeles");
    expect(
      await store.updateLeagueSettings("lg-missing", { name: "No" }, "2026-04-01T02:00:00.000Z"),
    ).toBeNull();

    const previewBeforeLock = await store.getInvitePreviewByTokenHash("hash-lock");
    expect(previewBeforeLock?.league.name).toBe("After Name");
    expect(await store.getInvitePreviewByTokenHash("hash-missing")).toBeNull();

    // Solo league remains unlocked if lockLeagueSchedule is called before >=2 members join
    const soloResult = await store.lockLeagueSchedule("lg-solo", "2026-04-01T02:30:00.000Z");
    expect(soloResult?.lockedSchedule).toBeUndefined();
    expect(await store.lockLeagueSchedule("lg-missing", "2026-04-01T02:30:00.000Z")).toBeNull();

    const lockedFirst = await store.lockLeagueSchedule("lg-lock", "2026-04-01T03:00:00.000Z");
    expect(lockedFirst?.lockedSchedule).toHaveLength(13);
    expect(lockedFirst?.scheduleLockedAt).toBe("2026-04-01T03:00:00.000Z");

    // Mutate memberUids transiently and re-call lockLeagueSchedule -> idempotent, preserves first lock
    const rawDoc = fake.collections.get("leagues")?.get("lg-lock");
    if (rawDoc) {
      rawDoc.memberUids = ["u-alice", "u-bob", "u-carol"];
    }
    const lockedSecond = await store.lockLeagueSchedule("lg-lock", "2026-04-01T04:00:00.000Z");
    expect(lockedSecond?.lockedSchedule).toEqual(lockedFirst?.lockedSchedule);
    expect(lockedSecond?.scheduleLockedAt).toBe("2026-04-01T03:00:00.000Z");

    const lateJoin = await store.joinLeagueWithInvite({
      tokenHash: "hash-lock",
      userId: "u-dave",
      displayName: "Dave",
      nowUtcIso: "2026-04-01T05:00:00.000Z",
    });
    expect(lateJoin).toMatchObject({ ok: false, code: "SCHEDULE_LOCKED" });
    expect(fake.collections.get("leagueInvites")?.get("hash-lock")?.usedCount).toBe(0);
  });

  it("enforces manual vs correcting lock separation and chunked deleteAllUserData that also purges retired OAuth records", async () => {
    const fake = createFakeFirestore();
    const store = new FirestoreAppStore(
      { projectId: "test-project", firestoreDatabaseId: "ff-db" },
      fake.db,
    );

    await store.createLeagueWithRuleset(
      {
        leagueId: "lg-lock-check",
        name: "Lock League",
        commissionerUid: "u-alice",
        memberUids: ["u-alice"],
        memberProfiles: { "u-alice": { uid: "u-alice", displayName: "Alice" } },
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 2,
        regularSeasonWeeks: 2,
        statCorrectionHours: 24,
        activeRulesetVersion: 1,
        useLeagueMedian: true,
        irPassesPerSeason: 1,
        irUsageByUser: {},
        scheduleSeed: 1,
        createdAt: "2026-04-01T00:00:00.000Z",
        updatedAt: "2026-04-01T00:00:00.000Z",
      },
      {
        rulesetId: "lg-lock-check_v1",
        leagueId: "lg-lock-check",
        version: 1,
        effectiveFromWeek: 1,
        memberUids: ["u-alice"],
        ruleset: DEFAULT_SCORING_RULESET,
        createdByUid: "u-alice",
        createdAt: "2026-04-01T00:00:00.000Z",
      },
    );

    // During correcting window: manual locked (MANUAL_WINDOW_CLOSED), oauth open (null)
    expect(
      await store.isIngestTargetLockedForUser(
        "u-alice",
        { localDates: ["2026-04-08"], workoutTimestamps: [] },
        "2026-04-13T12:00:00.000Z",
        { provenance: "manual" },
      ),
    ).toBe("MANUAL_WINDOW_CLOSED");
    expect(
      await store.isIngestTargetLockedForUser(
        "u-alice",
        { localDates: ["2026-04-08"], workoutTimestamps: [] },
        "2026-04-13T12:00:00.000Z",
        { provenance: "oauth" },
      ),
    ).toBeNull();

    // During FINAL window: BOTH manual and oauth return FINALIZED_WEEK_LOCKED
    expect(
      await store.isIngestTargetLockedForUser(
        "u-alice",
        { localDates: ["2026-04-08"], workoutTimestamps: [] },
        "2026-04-14T00:01:00.000Z",
        { provenance: "manual" },
      ),
    ).toBe("FINALIZED_WEEK_LOCKED");
    expect(
      await store.isIngestTargetLockedForUser(
        "u-alice",
        { localDates: ["2026-04-08"], workoutTimestamps: [] },
        "2026-04-14T00:01:00.000Z",
        { provenance: "oauth" },
      ),
    ).toBe("FINALIZED_WEEK_LOCKED");

    // Documents left by the retired Strava/Fitbit connectors (nothing writes these any more)
    fake.collections.set(
      "oauthConnections",
      new Map([
        ["u-alice_strava", { userId: "u-alice", provider: "strava" }],
        ["u-bob_strava", { userId: "u-bob", provider: "strava" }],
      ]),
    );
    fake.collections.set(
      "oauthStateNonces",
      new Map([
        ["nonce-abc", { userId: "u-alice", provider: "strava" }],
        ["nonce-bob", { userId: "u-bob", provider: "strava" }],
      ]),
    );
    await store.createIngestToken({
      tokenId: "tok-1",
      tokenHash: "a".repeat(64),
      userId: "u-alice",
      label: "Watch",
      createdAt: "2026-04-08T00:00:00.000Z",
    });
    await store.createIngestToken({
      tokenId: "tok-bob-1",
      tokenHash: "b".repeat(64),
      userId: "u-bob",
      label: "Bob Watch",
      createdAt: "2026-04-08T00:00:00.000Z",
    });
    await store.upsertWorkout({
      idempotencyKey: "alice-w1".padEnd(64, "0"),
      userId: "u-alice",
      source: "strava",
      externalId: "a1",
      type: "Run",
      startedAt: "2026-04-07T12:00:00.000Z",
      durationSec: 1800,
      provenance: "oauth",
    });
    await store.upsertWorkout({
      idempotencyKey: "bob-w1".padEnd(64, "0"),
      userId: "u-bob",
      source: "strava",
      externalId: "b1",
      type: "Run",
      startedAt: "2026-04-07T12:00:00.000Z",
      durationSec: 1800,
      provenance: "oauth",
    });
    for (let i = 0; i < 460; i++) {
      await store.upsertDailySnapshot({
        idempotencyKey: `snap-${String(i).padStart(4, "0")}`.padEnd(64, "0"),
        userId: "u-alice",
        source: "manual",
        localDate: "2026-04-06",
        steps: 1000 + i,
        sleepMinutes: 420,
        zone2Minutes: 20,
        activeMinutes: 30,
        workoutCount: 0,
        provenance: "manual",
      });
    }
    await store.upsertDailySnapshot({
      idempotencyKey: "bob-snap".padEnd(64, "0"),
      userId: "u-bob",
      source: "manual",
      localDate: "2026-04-06",
      steps: 8000,
      sleepMinutes: 450,
      zone2Minutes: 25,
      activeMinutes: 35,
      workoutCount: 0,
      provenance: "manual",
    });

    const purge = await store.deleteAllUserData("u-alice");
    expect(purge).toEqual({
      snapshotsDeleted: 460,
      workoutsDeleted: 1,
      tokensDeleted: 1,
      legacyOAuthRecordsDeleted: 2,
    });
    expect(await store.listUserSnapshots("u-alice")).toHaveLength(0);
    expect(await store.listUserWorkouts("u-alice")).toHaveLength(0);
    expect(await store.listIngestTokens("u-alice")).toHaveLength(0);
    expect([...(fake.collections.get("oauthConnections")?.keys() ?? [])]).toEqual(["u-bob_strava"]);
    expect([...(fake.collections.get("oauthStateNonces")?.keys() ?? [])]).toEqual(["nonce-bob"]);
    expect(await store.listUserSnapshots("u-bob")).toHaveLength(1);
    expect(await store.listUserWorkouts("u-bob")).toHaveLength(1);
    expect(await store.listIngestTokens("u-bob")).toHaveLength(1);
    expect(fake.committedBatches.length).toBeGreaterThanOrEqual(2);

    // Retired league chat: leftover messages and reports are deleted with the league
    fake.collections.set(
      "messageReports",
      new Map([
        ["rep-1", { reportId: "rep-1", leagueId: "lg-lock-check", messageId: "msg-1" }],
        ["rep-other", { reportId: "rep-other", leagueId: "lg-other", messageId: "msg-9" }],
      ]),
    );
    fake.collections.set(
      "leagueMessages",
      new Map([
        [
          "msg-1",
          {
            messageId: "msg-1",
            leagueId: "lg-lock-check",
            memberUids: ["u-alice"],
            authorUid: "u-alice",
            body: "Lock in Week 1",
          },
        ],
      ]),
    );
    await store.createLeagueInvite({
      inviteId: "inv-msg",
      tokenHash: "hash-msg",
      leagueId: "lg-lock-check",
      createdByUid: "u-alice",
      createdAt: "2026-04-01T00:00:00.000Z",
      expiresAt: "2026-04-20T00:00:00.000Z",
      maxUses: 5,
      usedCount: 0,
    });
    const joinMsgOutcome = await store.joinLeagueWithInvite({
      tokenHash: "hash-msg",
      userId: "u-bob",
      displayName: "Bob",
      nowUtcIso: "2026-04-02T00:00:00.000Z",
    });
    expect(joinMsgOutcome.ok).toBe(true);
    await store.removeMemberFromLeague("lg-lock-check", "u-bob", "2026-04-03T00:00:00.000Z");

    await store.deleteLeague("lg-lock-check");
    expect(fake.collections.get("leagueMessages")?.has("msg-1")).toBe(false);
    expect([...(fake.collections.get("messageReports")?.keys() ?? [])]).toEqual(["rep-other"]);
  });

  it("supports range-bounded single-field queries, member preferences, mid-season drops preserving past allyPicks, matchup queries, and account-deletion pseudonymization", async () => {
    const fake = createFakeFirestore();
    const queryFilterCounts: number[] = [];
    const rawCollection = (
      fake.db as unknown as {
        collection: (name: string) => Record<string, unknown>;
      }
    ).collection.bind(fake.db);
    (fake.db as unknown as { collection: (name: string) => Record<string, unknown> }).collection = (
      colName: string,
    ) => {
      const col = rawCollection(colName) as {
        where: (
          field: string,
          op: string,
          val: unknown,
        ) => {
          where?: (f: string, o: string, v: unknown) => unknown;
          get: () => Promise<unknown>;
        };
      };
      return {
        ...col,
        where(field: string, op: string, value: unknown) {
          let count = 1;
          const inner = col.where(field, op, value);
          const wrap = (q: typeof inner): typeof inner => ({
            ...q,
            where(f2: string, o2: string, v2: unknown) {
              count += 1;
              return wrap(
                (
                  q as unknown as { where: (a: string, b: string, c: unknown) => typeof inner }
                ).where(f2, o2, v2),
              );
            },
            async get() {
              queryFilterCounts.push(count);
              return q.get();
            },
          });
          return wrap(inner);
        },
      };
    };

    const store = new FirestoreAppStore(
      { projectId: "proj-test", firestoreDatabaseId: "ff-db" },
      fake.db,
    );

    // Date-bounded snapshot & workout queries use single-field Firestore queries only
    await store.upsertDailySnapshot({
      idempotencyKey: "1".repeat(64),
      userId: "u-alice",
      source: "manual",
      localDate: "2026-01-15",
      steps: 2000,
      sleepMinutes: 400,
      zone2Minutes: 0,
      activeMinutes: 10,
      workoutCount: 0,
      provenance: "manual",
    });
    await store.upsertDailySnapshot({
      idempotencyKey: "2".repeat(64),
      userId: "u-alice",
      source: "manual",
      localDate: "2026-04-07",
      steps: 9000,
      sleepMinutes: 420,
      zone2Minutes: 20,
      activeMinutes: 40,
      workoutCount: 1,
      provenance: "manual",
    });
    await store.upsertWorkout({
      idempotencyKey: "3".repeat(64),
      userId: "u-alice",
      source: "strava",
      externalId: "old",
      type: "Run",
      startedAt: "2026-01-15T12:00:00.000Z",
      durationSec: 1200,
      provenance: "oauth",
    });
    await store.upsertWorkout({
      idempotencyKey: "4".repeat(64),
      userId: "u-alice",
      source: "strava",
      externalId: "cur",
      type: "Run",
      startedAt: "2026-04-07T12:00:00.000Z",
      durationSec: 1800,
      provenance: "oauth",
    });

    const filteredSnaps = await store.listSnapshotsForUsers(["u-alice"], {
      minLocalDate: "2026-03-01",
      maxLocalDate: "2026-04-30",
    });
    const filteredWorkouts = await store.listWorkoutsForUsers(["u-alice"], {
      minStartedAtIso: "2026-03-01T00:00:00.000Z",
      maxStartedAtIso: "2026-04-30T23:59:59.000Z",
    });
    expect(filteredSnaps.map((s) => s.localDate)).toEqual(["2026-04-07"]);
    expect(filteredWorkouts.map((w) => w.externalId)).toEqual(["cur"]);
    expect(queryFilterCounts.every((c) => c === 1)).toBe(true);

    // League creation, member preferences, mid-season drop preserving Week 1 allyPicks
    await store.createLeagueWithRuleset(
      {
        leagueId: "lg-s3",
        name: "Store Slice 3",
        commissionerUid: "u-alice",
        memberUids: ["u-alice", "u-bob", "u-carol"],
        memberProfiles: {
          "u-alice": { uid: "u-alice", displayName: "Alice" },
          "u-bob": { uid: "u-bob", displayName: "Bob" },
          "u-carol": { uid: "u-carol", displayName: "Carol" },
        },
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 2,
        statCorrectionHours: 24,
        activeRulesetVersion: 1,
        useLeagueMedian: true,
        irPassesPerSeason: 1,
        irUsageByUser: { "u-bob": [1, 2] },
        scheduleSeed: 1,
        scoringPreset: "balanced",
        maxMembers: 16,
        consolationBracketName: "Redemption Cup",
        autoRolloverAllyFlex: true,
        createdAt: "2026-04-01T00:00:00.000Z",
        updatedAt: "2026-04-01T00:00:00.000Z",
      },
      {
        rulesetId: "lg-s3_v1",
        leagueId: "lg-s3",
        version: 1,
        effectiveFromWeek: 1,
        memberUids: ["u-alice", "u-bob", "u-carol"],
        ruleset: DEFAULT_SCORING_RULESET,
        createdByUid: "u-alice",
        createdAt: "2026-04-01T00:00:00.000Z",
      },
    );

    const updatedPrefs = await store.updateMemberPreferences(
      "lg-s3",
      "u-bob",
      { timeZone: "America/Phoenix", dayResetHour: 4 },
      "2026-04-02T00:00:00.000Z",
    );
    expect(updatedPrefs?.memberPreferences?.["u-bob"]).toEqual({
      timeZone: "America/Phoenix",
      dayResetHour: 4,
    });

    await store.upsertAllyPick({
      pickId: "lg-s3_w1_u-carol",
      leagueId: "lg-s3",
      weekNumber: 1,
      pickerId: "u-carol",
      targetUserId: "u-bob",
      opponentUserId: "u-alice",
      metricCategory: "steps",
      memberUids: ["u-alice", "u-bob", "u-carol"],
      lockedAt: "2026-04-06T00:00:00.000Z",
      updatedAt: "2026-04-05T00:00:00.000Z",
    });
    await store.upsertAllyPick({
      pickId: "lg-s3_w2_u-bob",
      leagueId: "lg-s3",
      weekNumber: 2,
      pickerId: "u-bob",
      targetUserId: "u-carol",
      opponentUserId: "u-alice",
      metricCategory: "sleep",
      memberUids: ["u-alice", "u-bob", "u-carol"],
      lockedAt: "2026-04-13T00:00:00.000Z",
      updatedAt: "2026-04-12T00:00:00.000Z",
    });
    await store.upsertWeeklyMatchups([
      {
        matchupId: "lg-s3_w1_0",
        leagueId: "lg-s3",
        weekNumber: 1,
        memberUids: ["u-alice", "u-bob", "u-carol"],
        status: "final",
        homeUserId: "u-alice",
        awayUserId: "u-bob",
        homePoints: 20,
        awayPoints: 25,
        finalWinnerId: "u-bob",
        updatedAt: "2026-04-14T00:00:00.000Z",
      },
    ]);

    // Leftovers from retired chat and mute/block that involve u-bob (plus unrelated ones)
    fake.collections.set(
      "leagueMessages",
      new Map([
        ["msg-bob", { messageId: "msg-bob", leagueId: "lg-s3", authorUid: "u-bob" }],
        ["msg-carol", { messageId: "msg-carol", leagueId: "lg-s3", authorUid: "u-carol" }],
      ]),
    );
    fake.collections.set(
      "messageReports",
      new Map([
        ["rep-by-bob", { leagueId: "lg-s3", reporterUid: "u-bob", authorUid: "u-carol" }],
        ["rep-of-bob", { leagueId: "lg-s3", reporterUid: "u-carol", authorUid: "u-bob" }],
        ["rep-other", { leagueId: "lg-s3", reporterUid: "u-carol", authorUid: "u-alice" }],
      ]),
    );
    fake.collections.set(
      "userBlocks",
      new Map([
        ["blk-1", { blockerUid: "u-bob", blockedUid: "u-alice" }],
        ["blk-2", { blockerUid: "u-alice", blockedUid: "u-bob" }],
        ["blk-3", { blockerUid: "u-alice", blockedUid: "u-carol" }],
      ]),
    );

    const dropped = await store.dropMemberMidSeason({
      leagueId: "lg-s3",
      userId: "u-bob",
      departedFromWeek: 2,
      reason: "Schedule conflict",
      updatedAtIso: "2026-04-14T01:00:00.000Z",
    });
    expect(dropped?.memberUids).toEqual(["u-alice", "u-carol"]);
    expect(dropped?.departedMembers?.["u-bob"]?.displayName).toBe("Bob");
    expect(dropped?.departedMembers?.["u-bob"]?.departedFromWeek).toBe(2);
    expect(
      dropped?.lockedSchedule?.[0]?.matchups.some(
        (m) => m.homeUserId === "u-bob" || m.awayUserId === "u-bob",
      ),
    ).toBe(true);
    expect(
      dropped?.lockedSchedule?.[1]?.matchups.some((m) => m.awayUserId === "LEAGUE_MEDIAN"),
    ).toBe(true);
    expect(dropped?.irUsageByUser["u-bob"]).toEqual([1]); // Week 1 IR preserved, Week 2 removed

    // Week 1 allyPick targeting u-bob is preserved with u-bob stripped from ACLs; Week 2 pick deleted
    expect(fake.collections.get("allyPicks")?.has("lg-s3_w1_u-carol")).toBe(true);
    expect(fake.collections.get("allyPicks")?.get("lg-s3_w1_u-carol")?.memberUids).toEqual([
      "u-alice",
      "u-carol",
    ]);
    expect(fake.collections.get("allyPicks")?.has("lg-s3_w2_u-bob")).toBe(false);

    // Account deletion: u-bob's leftovers are deleted and league history keeps a tombstone id
    await store.createLeagueInvite({
      inviteId: "inv-bob",
      tokenHash: "hash-bob",
      leagueId: "lg-s3",
      createdByUid: "u-bob",
      createdAt: "2026-04-01T00:00:00.000Z",
      expiresAt: "2026-04-20T00:00:00.000Z",
      maxUses: 5,
      usedCount: 0,
    });
    const purged = await store.purgeUserAccountRecords({
      userId: "u-bob",
      tombstoneUid: "deleted-user-test",
      knownLeagueIds: [],
    });
    expect(purged.socialRecordsDeleted).toBe(5);
    expect([...(fake.collections.get("leagueMessages")?.keys() ?? [])]).toEqual(["msg-carol"]);
    expect([...(fake.collections.get("messageReports")?.keys() ?? [])]).toEqual(["rep-other"]);
    expect([...(fake.collections.get("userBlocks")?.keys() ?? [])]).toEqual(["blk-3"]);
    const scrubbed = await store.getLeagueById("lg-s3");
    expect(scrubbed?.departedMembers?.["u-bob"]).toBeUndefined();
    expect(scrubbed?.departedMembers?.["deleted-user-test"]).toEqual({
      uid: "deleted-user-test",
      displayName: "Former Manager",
      departedAt: "2026-04-14T01:00:00.000Z",
      departedFromWeek: 2,
    });
    expect(scrubbed?.irUsageByUser["deleted-user-test"]).toEqual([1]);
    expect(JSON.stringify(scrubbed)).not.toContain("u-bob");
    expect(JSON.stringify(scrubbed)).not.toContain('"Bob"');
    const matchupsAfter = await store.listWeeklyMatchupsForLeague("lg-s3");
    expect(matchupsAfter[0]).toMatchObject({
      awayUserId: "deleted-user-test",
      finalWinnerId: "deleted-user-test",
    });
    expect(fake.collections.get("allyPicks")?.get("lg-s3_w1_u-carol")?.targetUserId).toBe(
      "deleted-user-test",
    );
    expect(fake.collections.get("leagueInvites")?.get("hash-bob")?.createdByUid).toBe(
      "deleted-user-test",
    );
    for (const col of ["allyPicks", "weeklyMatchups", "leagueInvites", "leagues"]) {
      expect(JSON.stringify([...(fake.collections.get(col)?.values() ?? [])])).not.toContain(
        "u-bob",
      );
    }

    await store.createLeagueWithRuleset(
      {
        leagueId: "lg-other-msg",
        name: "Other League",
        commissionerUid: "u-alice",
        memberUids: ["u-alice", "u-carol"],
        memberProfiles: {
          "u-alice": { uid: "u-alice", displayName: "Alice" },
          "u-carol": { uid: "u-carol", displayName: "Carol" },
        },
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 2,
        statCorrectionHours: 24,
        activeRulesetVersion: 1,
        useLeagueMedian: true,
        irPassesPerSeason: 1,
        irUsageByUser: {},
        scheduleSeed: 2,
        createdAt: "2026-04-01T00:00:00.000Z",
        updatedAt: "2026-04-01T00:00:00.000Z",
      },
      {
        rulesetId: "lg-other-msg_v1",
        leagueId: "lg-other-msg",
        version: 1,
        effectiveFromWeek: 1,
        memberUids: ["u-alice", "u-carol"],
        ruleset: DEFAULT_SCORING_RULESET,
        createdByUid: "u-alice",
        createdAt: "2026-04-01T00:00:00.000Z",
      },
    );
    // createNextLeagueRuleset with scoringPreset switches both ruleset & league.scoringPreset
    const presetOutcome = await store.createNextLeagueRuleset({
      leagueId: "lg-other-msg",
      effectiveFromWeek: 2,
      currentWeekNumber: 1,
      rulesetPatch: {},
      scoringPreset: "endurance",
      createdByUid: "u-alice",
      createdAt: "2026-04-07T00:00:00.000Z",
    });
    expect(presetOutcome.ok).toBe(true);
    if (presetOutcome.ok) {
      expect(presetOutcome.record.ruleset.zone2WeeklyCapMinutes).toBe(360);
    }
    expect((await store.getLeagueById("lg-other-msg"))?.scoringPreset).toBe("endurance");

    expect(await store.listWeeklyMatchupsForLeague("lg-s3")).toHaveLength(1);
    // East-timezone member (New York) in a West-timezone league (Los Angeles, statCorrectionHours: 0)
    // can ingest a Monday 1:00 AM EDT (05:00Z) Week 2 workout once Week 1 LA rawWindow is final (07:00Z)
    await store.createLeagueWithRuleset(
      {
        leagueId: "lg-ny-in-la",
        name: "NY in LA",
        commissionerUid: "u-zoe",
        memberUids: ["u-zoe"],
        memberProfiles: { "u-zoe": { uid: "u-zoe", displayName: "Zoe" } },
        memberPreferences: { "u-zoe": { timeZone: "America/New_York" } },
        timezone: "America/Los_Angeles",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 2,
        statCorrectionHours: 0,
        activeRulesetVersion: 1,
        useLeagueMedian: true,
        irPassesPerSeason: 1,
        irUsageByUser: {},
        scheduleSeed: 1,
        createdAt: "2026-04-01T00:00:00.000Z",
        updatedAt: "2026-04-01T00:00:00.000Z",
      },
      {
        rulesetId: "lg-ny-in-la_v1",
        leagueId: "lg-ny-in-la",
        version: 1,
        effectiveFromWeek: 1,
        memberUids: ["u-zoe"],
        ruleset: DEFAULT_SCORING_RULESET,
        createdByUid: "u-zoe",
        createdAt: "2026-04-01T00:00:00.000Z",
      },
    );
    expect(
      await store.isIngestTargetLockedForUser(
        "u-zoe",
        { localDates: [], workoutTimestamps: ["2026-04-13T05:00:00.000Z"] },
        "2026-04-13T15:00:00.000Z",
        { provenance: "manual" },
      ),
    ).toBeNull();
    expect(
      await store.isIngestTargetLockedForUser(
        "u-zoe",
        { localDates: [], workoutTimestamps: ["2026-04-13T03:00:00.000Z"] },
        "2026-04-13T15:00:00.000Z",
        { provenance: "manual" },
      ),
    ).toBe("FINALIZED_WEEK_LOCKED");
  });
  it("round-trips userProfiles via get/upsert/delete and normalizes malformed fields", async () => {
    const fake = createFakeFirestore();
    const store = new FirestoreAppStore(
      { projectId: "proj-test", firestoreDatabaseId: "ff-db" },
      fake.db,
    );

    expect(await store.getUserProfile("u-alice")).toBeNull();
    expect(await store.deleteUserProfile("u-alice")).toBe(false);

    const profile = {
      uid: "u-alice",
      teamName: "Alice Aces",
      timeZone: "America/Chicago",
      dayResetHour: 4,
      updatedAt: "2026-04-04T12:00:00.000Z",
    };
    await store.upsertUserProfile(profile);
    expect(fake.collections.get("userProfiles")?.get("u-alice")).toEqual(profile);
    expect(await store.getUserProfile("u-alice")).toEqual(profile);

    // Upsert overwrites, including clearing fields to null
    await store.upsertUserProfile({ ...profile, timeZone: null, dayResetHour: null });
    expect(await store.getUserProfile("u-alice")).toEqual({
      ...profile,
      timeZone: null,
      dayResetHour: null,
    });

    // Malformed stored data normalizes to nulls / empty updatedAt; the retired notification
    // switches on older profiles are ignored.
    fake.collections.get("userProfiles")?.set("u-bob", {
      teamName: 7,
      dayResetHour: "5",
      notifications: { weeklyResult: false, syncProblem: "no" },
    });
    expect(await store.getUserProfile("u-bob")).toEqual({
      uid: "u-bob",
      teamName: null,
      timeZone: null,
      dayResetHour: null,
      updatedAt: "",
    });

    expect(await store.deleteUserProfile("u-alice")).toBe(true);
    expect(await store.getUserProfile("u-alice")).toBeNull();
    expect(fake.collections.get("userProfiles")?.has("u-alice")).toBe(false);
    expect(await store.getUserProfile("u-bob")).not.toBeNull();
  });
});
