import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
} from "firebase/firestore";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only under the Firestore emulator (`bun run test:rules`); skipped in a plain `vitest run`.
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

const ALICE = "alice";
const BOB = "bob";
const MALLORY = "mallory";

const SERVER_ONLY_COLLECTIONS = [
  "rulesets",
  "weeklyMatchups",
  "leagueMessages",
  "allyPicks",
  "leagueInvites",
  "ingestTokens",
  "oauthConnections",
  "oauthStateNonces",
  "users",
  "someFutureCollection",
];

describe.skipIf(!emulatorHost)("firestore.rules", () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => {
    const [host, port] = (emulatorHost ?? "127.0.0.1:8080").split(":");
    env = await initializeTestEnvironment({
      projectId: "demo-scrimmage-rules",
      firestore: {
        rules: readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8"),
        host: host ?? "127.0.0.1",
        port: Number(port ?? 8080),
      },
    });
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "leagues/lg1"), {
        leagueId: "lg1",
        name: "Test League",
        commissionerUid: ALICE,
        memberUids: [ALICE, BOB],
      });
      await setDoc(doc(db, "dailySnapshots/s1"), { userId: ALICE, localDate: "2026-12-01" });
      await setDoc(doc(db, "dailySnapshots/s2"), { userId: BOB, localDate: "2026-12-01" });
      await setDoc(doc(db, "workouts/w1"), { userId: ALICE, type: "run" });
      for (const name of SERVER_ONLY_COLLECTIONS) {
        await setDoc(doc(db, `${name}/x`), { memberUids: [ALICE], userId: ALICE });
      }
    });
  });

  afterAll(async () => {
    await env?.cleanup();
  });

  describe("leagues", () => {
    it("lets a member read their league", async () => {
      await assertSucceeds(getDoc(doc(env.authenticatedContext(ALICE).firestore(), "leagues/lg1")));
    });

    it("denies non-members and signed-out users", async () => {
      await assertFails(getDoc(doc(env.authenticatedContext(MALLORY).firestore(), "leagues/lg1")));
      await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "leagues/lg1")));
    });

    it("allows listing only the caller's own leagues", async () => {
      const db = env.authenticatedContext(BOB).firestore();
      const mine = await assertSucceeds(
        getDocs(query(collection(db, "leagues"), where("memberUids", "array-contains", BOB))),
      );
      expect(mine.size).toBe(1);
      await assertFails(getDocs(collection(db, "leagues")));
      await assertFails(
        getDocs(query(collection(db, "leagues"), where("memberUids", "array-contains", ALICE))),
      );
    });

    it("denies all client writes, even by the commissioner", async () => {
      const db = env.authenticatedContext(ALICE).firestore();
      await assertFails(setDoc(doc(db, "leagues/lg1"), { name: "Renamed" }, { merge: true }));
      await assertFails(setDoc(doc(db, "leagues/lg2"), { memberUids: [ALICE] }));
      await assertFails(deleteDoc(doc(db, "leagues/lg1")));
    });
  });

  for (const name of ["dailySnapshots", "workouts"]) {
    describe(name, () => {
      it("lets the owner read their own records", async () => {
        const db = env.authenticatedContext(ALICE).firestore();
        await assertSucceeds(getDoc(doc(db, `${name}/${name === "workouts" ? "w1" : "s1"}`)));
        await assertSucceeds(getDocs(query(collection(db, name), where("userId", "==", ALICE))));
      });

      it("denies other users' records and unfiltered lists", async () => {
        const db = env.authenticatedContext(MALLORY).firestore();
        await assertFails(getDoc(doc(db, `${name}/${name === "workouts" ? "w1" : "s1"}`)));
        await assertFails(getDocs(query(collection(db, name), where("userId", "==", ALICE))));
        await assertFails(getDocs(collection(db, name)));
        await assertFails(
          getDocs(query(collection(env.unauthenticatedContext().firestore(), name))),
        );
      });

      it("denies client writes", async () => {
        const db = env.authenticatedContext(ALICE).firestore();
        await assertFails(setDoc(doc(db, `${name}/new`), { userId: ALICE }));
      });
    });
  }

  describe("server-only collections", () => {
    for (const name of SERVER_ONLY_COLLECTIONS) {
      it(`denies all client access to ${name}`, async () => {
        const db = env.authenticatedContext(ALICE).firestore();
        await assertFails(getDoc(doc(db, `${name}/x`)));
        await assertFails(getDocs(collection(db, name)));
        await assertFails(setDoc(doc(db, `${name}/y`), { userId: ALICE }));
      });
    }
  });
});
