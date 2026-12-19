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
    expect(supportHtml).toContain("support@fantasyfitness.club");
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

  it("supports message reporting and mute/block filtering in locker room chat", async () => {
    const { baseUrl, store } = await startTestServer();
    await store.upsertDailySnapshot({
      idempotencyKey: "k_alice",
      userId: "uid_alice",
      localDate: "2026-10-12",
      source: "apple_healthkit",
      provenance: "watch",
      steps: 9000,
      sleepMinutes: 450,
      zone2Minutes: 20,
      activeMinutes: 40,
      workoutCount: 1,
    });
    await store.upsertDailySnapshot({
      idempotencyKey: "k_bob",
      userId: "uid_bob",
      localDate: "2026-10-12",
      source: "health_connect",
      provenance: "watch",
      steps: 8000,
      sleepMinutes: 440,
      zone2Minutes: 15,
      activeMinutes: 35,
      workoutCount: 1,
    });

    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Moderation League",
        seasonStartDate: "2026-10-19",
        timezone: "UTC",
      }),
    });
    expect(createRes.status).toBe(201);
    const { league } = (await createRes.json()) as { league: { leagueId: string } };

    const invRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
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

    const postRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages`, {
      method: "POST",
      headers: { authorization: "Bearer bob", "content-type": "application/json" },
      body: JSON.stringify({ body: "Friendly trash talk!", weekNumber: 1 }),
    });
    expect(postRes.status).toBe(201);
    const { message } = (await postRes.json()) as { message: { messageId: string } };

    // Cannot report own message
    const selfReport = await fetch(
      `${baseUrl}/api/leagues/${league.leagueId}/messages/${message.messageId}/report`,
      {
        method: "POST",
        headers: { authorization: "Bearer bob", "content-type": "application/json" },
        body: JSON.stringify({ reason: "self" }),
      },
    );
    expect(selfReport.status).toBe(400);

    // Alice can report Bob's message
    const reportRes = await fetch(
      `${baseUrl}/api/leagues/${league.leagueId}/messages/${message.messageId}/report`,
      {
        method: "POST",
        headers: { authorization: "Bearer alice", "content-type": "application/json" },
        body: JSON.stringify({ reason: "Spam" }),
      },
    );
    expect(reportRes.status).toBe(200);

    // Cannot block self
    const selfBlock = await fetch(`${baseUrl}/api/me/blocked-users`, {
      method: "POST",
      headers: { authorization: "Bearer alice", "content-type": "application/json" },
      body: JSON.stringify({ blockedUid: "uid_alice" }),
    });
    expect(selfBlock.status).toBe(400);

    // Alice mutes Bob -> Bob's message disappears from Alice's GET messages
    const blockRes = await fetch(`${baseUrl}/api/me/blocked-users`, {
      method: "POST",
      headers: { authorization: "Bearer alice", "content-type": "application/json" },
      body: JSON.stringify({ blockedUid: "uid_bob", displayName: "Bob" }),
    });
    expect(blockRes.status).toBe(200);

    const listAfterBlock = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages`, {
      headers: { authorization: "Bearer alice" },
    });
    const listPayload = (await listAfterBlock.json()) as {
      blockedUids: string[];
      messages: unknown[];
    };
    expect(listPayload.blockedUids).toEqual(["uid_bob"]);
    expect(listPayload.messages).toHaveLength(0);

    // Unmute Bob -> message reappears
    const unblockRes = await fetch(`${baseUrl}/api/me/blocked-users/uid_bob`, {
      method: "DELETE",
      headers: { authorization: "Bearer alice" },
    });
    expect(unblockRes.status).toBe(200);

    const listAfterUnblock = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages`, {
      headers: { authorization: "Bearer alice" },
    });
    const restored = (await listAfterUnblock.json()) as { messages: unknown[] };
    expect(restored.messages).toHaveLength(1);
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
    await fetch(`${baseUrl}/api/leagues/${multiLeague.leagueId}/messages`, {
      method: "POST",
      headers: { authorization: "Bearer alice", "content-type": "application/json" },
      body: JSON.stringify({ body: "Bye everyone!", weekNumber: 1 }),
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
      result: { leaguesDeleted: number; leaguesExited: number; messagesDeleted: number };
    };
    expect(delPayload.ok).toBe(true);
    expect(delPayload.result.leaguesDeleted).toBe(1);
    expect(delPayload.result.leaguesExited).toBe(1);
    expect(delPayload.result.messagesDeleted).toBe(1);
    expect(deletedUids).toEqual(["uid_alice"]);

    // Solo league is gone
    expect(await store.getLeagueById(soloLeague.leagueId)).toBeNull();

    // Multi-member league transferred commissioner to Bob and dropped Alice
    const remaining = await store.getLeagueById(multiLeague.leagueId);
    expect(remaining?.commissionerUid).toBe("uid_bob");
    expect(remaining?.memberUids).toEqual(["uid_bob"]);
    expect(await store.listUserSnapshots("uid_alice")).toHaveLength(0);
  });
});
