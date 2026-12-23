import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthVerifier } from "./auth.js";
import { InMemoryAppStore } from "./memory-store.js";
import { createAppServer } from "./server.js";

const servers: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop();
    if (s) await s.close();
  }
});

async function startTestServer(options?: { env?: NodeJS.ProcessEnv; nowIso?: string }) {
  const store = new InMemoryAppStore();
  const deletedUids: string[] = [];
  const authVerifier: AuthVerifier = {
    async verifyUserToken(token: string) {
      if (token === "alice") return { uid: "uid_alice", displayName: "Alice" };
      if (token === "bob") return { uid: "uid_bob", displayName: "Bob" };
      if (token === "carol") return { uid: "uid_carol", displayName: "Carol" };
      return null;
    },
    async deleteUser(uid: string) {
      deletedUids.push(uid);
    },
  };
  const now = () => new Date(options?.nowIso ?? "2026-10-14T18:00:00.000Z");
  const server = createAppServer({
    store,
    authVerifier,
    now,
    staticDir: null,
    marketingStaticDir: null,
    env: options?.env ?? {},
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  servers.push({
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  });
  return { baseUrl: `http://127.0.0.1:${port}`, store, deletedUids };
}

describe("store submission compliance APIs", () => {
  it("serves /support, updated /terms with Apple Sign-In, and env-driven /.well-known files", async () => {
    const { baseUrl } = await startTestServer({
      env: {
        APPLE_TEAM_ID: "ABCDE12345",
        ANDROID_SHA256_CERT_FINGERPRINTS:
          "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99",
      },
    });

    const supportRes = await fetch(`${baseUrl}/support`);
    expect(supportRes.status).toBe(200);
    const supportHtml = await supportRes.text();
    expect(supportHtml).toContain('id="delete-account"');
    expect(supportHtml).toContain("support@playscrimmage.com");
    expect(supportHtml).toContain("WHOOP");
    expect(supportHtml).toContain("DELETE /api/me/account");

    const supportHead = await fetch(`${baseUrl}/support`, { method: "HEAD" });
    expect(supportHead.status).toBe(200);
    expect(await supportHead.text()).toBe("");

    const termsRes = await fetch(`${baseUrl}/terms`);
    expect(termsRes.status).toBe(200);
    expect(await termsRes.text()).toContain("Google or Sign in with Apple");

    const aasaRes = await fetch(`${baseUrl}/.well-known/apple-app-site-association`);
    expect(aasaRes.status).toBe(200);
    const aasa = (await aasaRes.json()) as { applinks: { details: Array<{ appIDs: string[] }> } };
    expect(aasa.applinks.details[0]?.appIDs).toEqual(["ABCDE12345.club.fantasyfitness.app"]);

    const assetLinksRes = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
    expect(assetLinksRes.status).toBe(200);
    const assetLinks = (await assetLinksRes.json()) as Array<{
      target: { package_name: string; sha256_cert_fingerprints: string[] };
    }>;
    expect(assetLinks[0]?.target.package_name).toBe("club.fantasyfitness.app");
    expect(assetLinks[0]?.target.sha256_cert_fingerprints).toHaveLength(1);
  });

  it("no longer serves league chat, reporting, or mute/block endpoints", async () => {
    const { baseUrl } = await startTestServer();
    const routes: [string, string][] = [
      ["GET", "/api/leagues/lg_x/messages"],
      ["POST", "/api/leagues/lg_x/messages"],
      ["POST", "/api/leagues/lg_x/messages/msg_1/reactions"],
      ["POST", "/api/leagues/lg_x/messages/msg_1/report"],
      ["DELETE", "/api/leagues/lg_x/messages/msg_1"],
      ["GET", "/api/me/blocked-users"],
      ["POST", "/api/me/blocked-users"],
      ["DELETE", "/api/me/blocked-users/uid_bob"],
    ];
    for (const [method, path] of routes) {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { authorization: "Bearer alice", "content-type": "application/json" },
        ...(method === "POST" ? { body: JSON.stringify({ body: "hi" }) } : {}),
      });
      expect(res.status, `${method} ${path}`).toBe(404);
    }
  });

  it("deletes account, transfers commissioner on active multi-member league, deletes solo league, and deletes Firebase Auth user", async () => {
    const { baseUrl, store, deletedUids } = await startTestServer({
      nowIso: "2026-10-20T12:00:00.000Z",
    });

    for (const [uid, source] of [
      ["uid_alice", "apple_healthkit"],
      ["uid_bob", "health_connect"],
    ] as const) {
      await store.upsertDailySnapshot({
        idempotencyKey: `k_${uid}`,
        userId: uid,
        localDate: "2026-10-19",
        source,
        provenance: "watch",
        steps: 9000,
        sleepMinutes: 450,
        zone2Minutes: 20,
        activeMinutes: 40,
        workoutCount: 1,
      });
    }

    // Create multi-member league (Alice is commissioner, Bob joins)
    const multiRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Active League",
        seasonStartDate: "2026-10-19",
        timezone: "UTC",
      }),
    });
    const { league: multiLeague } = (await multiRes.json()) as { league: { leagueId: string } };
    const invRes = await fetch(`${baseUrl}/api/leagues/${multiLeague.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 5 }),
    });
    const { inviteCode } = (await invRes.json()) as { inviteCode: string };
    const joinRes = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode, displayName: "Bob" }),
    });
    expect(joinRes.status).toBe(200);

    // Records left by the retired chat and mute/block features
    store.seedLegacyRecord("leagueMessages", "msg_alice", {
      leagueId: multiLeague.leagueId,
      authorUid: "uid_alice",
      authorName: "Alice",
    });
    store.seedLegacyRecord("leagueMessages", "msg_bob", {
      leagueId: multiLeague.leagueId,
      authorUid: "uid_bob",
    });
    store.seedLegacyRecord("messageReports", "rep_by_alice", {
      leagueId: multiLeague.leagueId,
      reporterUid: "uid_alice",
      authorUid: "uid_bob",
    });
    store.seedLegacyRecord("messageReports", "rep_of_alice", {
      leagueId: multiLeague.leagueId,
      reporterUid: "uid_bob",
      authorUid: "uid_alice",
    });
    store.seedLegacyRecord("userBlocks", "blk_1", {
      blockerUid: "uid_bob",
      blockedUid: "uid_alice",
      displayName: "Alice",
    });
    store.seedLegacyRecord("userBlocks", "blk_2", {
      blockerUid: "uid_bob",
      blockedUid: "uid_carol",
    });

    // Create solo league for Alice
    const soloRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Solo League",
        seasonStartDate: "2026-10-26",
        timezone: "UTC",
      }),
    });
    const { league: soloLeague } = (await soloRes.json()) as { league: { leagueId: string } };

    // Wrong confirm rejected
    const badConfirm = await fetch(`${baseUrl}/api/me/account`, {
      method: "DELETE",
      headers: { authorization: "Bearer alice", "content-type": "application/json" },
      body: JSON.stringify({ confirm: "NOPE" }),
    });
    expect(badConfirm.status).toBe(400);

    // Full account deletion succeeds
    const delRes = await fetch(`${baseUrl}/api/me/account`, {
      method: "DELETE",
      headers: { authorization: "Bearer alice", "content-type": "application/json" },
      body: JSON.stringify({ confirm: "DELETE_MY_ACCOUNT" }),
    });
    expect(delRes.status).toBe(200);
    const delPayload = (await delRes.json()) as {
      ok: boolean;
      result: {
        leaguesDeleted: number;
        leaguesExited: number;
        accountRecords: { socialRecordsDeleted: number; recordsPseudonymized: number };
      };
    };
    expect(delPayload.ok).toBe(true);
    expect(delPayload.result.leaguesDeleted).toBe(1);
    expect(delPayload.result.leaguesExited).toBe(1);
    expect(delPayload.result.accountRecords.socialRecordsDeleted).toBe(4);
    expect(delPayload.result.accountRecords.recordsPseudonymized).toBeGreaterThan(0);
    expect(deletedUids).toEqual(["uid_alice"]);

    // Every leftover chat, report and block record involving Alice is gone; Bob's own remain
    expect(store.listLegacyRecords("leagueMessages")).toEqual([
      { leagueId: multiLeague.leagueId, authorUid: "uid_bob" },
    ]);
    expect(store.listLegacyRecords("messageReports")).toEqual([]);
    expect(store.listLegacyRecords("userBlocks")).toEqual([
      { blockerUid: "uid_bob", blockedUid: "uid_carol" },
    ]);

    // Solo league is gone
    expect(await store.getLeagueById(soloLeague.leagueId)).toBeNull();

    // Multi-member league transferred commissioner to Bob and dropped Alice
    const remaining = await store.getLeagueById(multiLeague.leagueId);
    expect(remaining?.commissionerUid).toBe("uid_bob");
    expect(remaining?.memberUids).toEqual(["uid_bob"]);
    expect(await store.listUserSnapshots("uid_alice")).toHaveLength(0);

    // The season had started, so Alice stays in history, but only as a nameless stand-in
    expect(JSON.stringify(remaining)).not.toContain("uid_alice");
    const departed = Object.values(remaining?.departedMembers ?? {});
    expect(departed).toHaveLength(1);
    expect(departed[0]?.uid).toMatch(/^deleted-user-[A-Za-z0-9_-]{12}$/);
    expect(departed[0]?.displayName).toBe("Former Manager");
    expect(departed[0]).not.toHaveProperty("reason");
    const invites = await store.listLeagueInvites(multiLeague.leagueId);
    expect(invites.length).toBeGreaterThan(0);
    expect(invites.every((inv) => inv.createdByUid !== "uid_alice")).toBe(true);
    const rulesets = await store.listLeagueRulesets(multiLeague.leagueId);
    expect(JSON.stringify(rulesets)).not.toContain("uid_alice");
  });
});
