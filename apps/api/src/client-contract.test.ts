import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthVerifier } from "./auth.js";
import { InMemoryAppStore } from "./memory-store.js";
import { createAppServer } from "./server.js";

const fakeVerifier: AuthVerifier = {
  async verifyUserToken(token: string) {
    if (token === "tok-alice") {
      return { uid: "u-alice", displayName: "Alice" };
    }
    if (token === "tok-bob") {
      return { uid: "u-bob", displayName: "Bob" };
    }
    if (token === "tok-carol") {
      return { uid: "u-carol", displayName: "Carol" };
    }
    return null;
  },
};

describe("Frontend-to-API Payload & DTO Contracts", () => {
  const servers: ReturnType<typeof createAppServer>[] = [];

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (srv) =>
          new Promise<void>((resolveClose) => {
            srv.closeAllConnections?.();
            srv.close(() => resolveClose());
          }),
      ),
    );
  });

  async function startContractServer(nowIso = "2026-12-17T12:00:00.000Z") {
    const store = new InMemoryAppStore();
    await store.createIngestToken({
      tokenId: "tok_preverified_u-alice",
      tokenHash: "hash_preverified_u-alice",
      userId: "u-alice",
      label: "Alice Verified Watch",
      createdAt: nowIso,
      lastUsedAt: nowIso,
    });
    await store.upsertDailySnapshot({
      idempotencyKey: "u-alice|apple_healthkit|2026-12-15",
      userId: "u-alice",
      source: "apple_healthkit",
      localDate: "2026-12-15",
      steps: 8500,
      sleepMinutes: 450,
      zone2Minutes: 25,
      activeMinutes: 40,
      workoutCount: 1,
      provenance: "watch",
    });
    const server = createAppServer({
      store,
      authVerifier: fakeVerifier,
      now: () => new Date(nowIso),
    });
    servers.push(server);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const addr = server.address() as AddressInfo;
    return `http://127.0.0.1:${addr.port}`;
  }

  it("accepts watch-only native HealthKit/Health Connect payloads and rejects retired manual/shortcut endpoints", async () => {
    const baseUrl = await startContractServer("2026-12-17T12:00:00.000Z");

    // 1. Live CreateLeagueResponse shape & maxUses 50 boundary
    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Contract Pacers",
        timezone: "America/New_York",
        totalWeeks: 16,
        regularSeasonWeeks: 13,
        statCorrectionHours: 0,
        irPassesPerSeason: 0,
        useLeagueMedian: true,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      league: { leagueId: string; statCorrectionHours: number; irPassesPerSeason: number };
      activeRuleset: { version: number };
      weeks: unknown[];
      schedule: unknown[];
    };
    expect(created.league.statCorrectionHours).toBe(0);
    expect(created.league.irPassesPerSeason).toBe(0);
    expect(created.activeRuleset.version).toBe(1);
    expect(created.weeks).toHaveLength(16);

    const invOk = await fetch(`${baseUrl}/api/leagues/${created.league.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 50, expiresInHours: 72 }),
    });
    expect(invOk.status).toBe(201);

    // 2. Manual logging is disabled with 403 MANUAL_LOGGING_DISABLED
    const manualRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        localDate: "2026-12-16",
        source: "manual",
        steps: 9500,
        sleepMinutes: 450,
        zone2Minutes: 35,
        activeMinutes: 48,
      }),
    });
    expect(manualRes.status).toBe(403);
    await expect(manualRes.json()).resolves.toMatchObject({
      code: "MANUAL_LOGGING_DISABLED",
    });

    // 3. Mint & list personal sync token, reject shortcut source, accept apple_healthkit
    const mintRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "iPhone 16 Pro (Apple Watch)" }),
    });
    expect(mintRes.status).toBe(201);
    const minted = (await mintRes.json()) as {
      tokenId: string;
      token: string;
      label: string;
      createdAt: string;
    };
    expect(minted.token.startsWith("ff_sync_")).toBe(true);

    const listRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { tokens: Record<string, unknown>[] };
    const mintedEntry = listed.tokens.find((t) => t.tokenId === minted.tokenId);
    expect(mintedEntry).toMatchObject({
      tokenId: minted.tokenId,
      label: "iPhone 16 Pro (Apple Watch)",
      lastUsedAt: null,
      revokedAt: null,
    });
    expect(mintedEntry?.prefix).toBeUndefined();

    const shortcutRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${minted.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        source: "apple_shortcut",
        localDate: "2026-12-17",
        steps: 10450,
      }),
    });
    expect(shortcutRes.status).toBe(403);
    await expect(shortcutRes.json()).resolves.toMatchObject({
      code: "FORBIDDEN_SOURCE",
    });

    const hkRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${minted.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        source: "apple_healthkit",
        localDate: "2026-12-17",
        steps: 10450,
        sleepMinutes: 465,
        zone2Minutes: 38,
        activeMinutes: 52,
        workouts: [
          {
            externalId: "hk-run-2026-12-17",
            type: "Outdoor Run",
            startedAt: "2026-12-17T07:15:00-05:00",
            durationSec: 2100,
            zone2Minutes: 38,
          },
        ],
      }),
    });
    expect(hkRes.status).toBe(200);
    await expect(hkRes.json()).resolves.toMatchObject({
      ok: true,
      source: "apple_healthkit",
      provenance: "watch",
      snapshotsUpserted: 1,
      workoutsUpserted: 1,
    });
  });

  it("supports public invite preview, watch-only sync verification gate, team rename, schedule lock, and /api/me/metrics", async () => {
    const baseUrl = await startContractServer("2026-12-17T12:00:00.000Z");

    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Slice 3 League",
        timezone: "America/New_York",
        seasonStartDate: "2026-12-21",
        totalWeeks: 16,
        regularSeasonWeeks: 13,
        statCorrectionHours: 36,
        irPassesPerSeason: 1,
        useLeagueMedian: true,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      league: { leagueId: string; seasonStartDate: string };
    };
    expect(created.league.seasonStartDate).toBe("2026-12-21");

    const mintInvRes = await fetch(`${baseUrl}/api/leagues/${created.league.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 10, expiresInHours: 168 }),
    });
    expect(mintInvRes.status).toBe(201);
    const mintedInvite = (await mintInvRes.json()) as { inviteCode: string };

    // Unauthenticated invite preview returns flat safe metadata only
    const previewOkRes = await fetch(`${baseUrl}/api/leagues/invites/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: mintedInvite.inviteCode }),
    });
    expect(previewOkRes.status).toBe(200);
    const previewOk = (await previewOkRes.json()) as Record<string, unknown>;
    expect(previewOk).toMatchObject({
      valid: true,
      status: "VALID",
      leagueName: "Slice 3 League",
      commissionerName: "Alice",
      memberCount: 1,
      maxMembers: 12,
      seasonStartDate: "2026-12-21",
      timezone: "America/New_York",
      totalWeeks: 16,
      regularSeasonWeeks: 13,
    });
    expect(previewOk.leagueId).toBeUndefined();
    expect(previewOk.memberUids).toBeUndefined();
    expect(previewOk.memberProfiles).toBeUndefined();

    const previewBadRes = await fetch(`${baseUrl}/api/leagues/invites/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: "ff_inv_invalid_test" }),
    });
    expect(previewBadRes.status).toBe(200);
    await expect(previewBadRes.json()).resolves.toMatchObject({
      valid: false,
      status: "INVITE_INVALID",
    });

    // Unverified Carol cannot create a non-demo league, while demo sandbox creation remains allowed
    const blockedCreateRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Unverified League",
        timezone: "America/New_York",
        seasonStartDate: "2026-12-21",
        totalWeeks: 16,
        regularSeasonWeeks: 13,
      }),
    });
    expect(blockedCreateRes.status).toBe(403);
    await expect(blockedCreateRes.json()).resolves.toMatchObject({
      code: "SYNC_VERIFICATION_REQUIRED",
    });

    const demoCreateRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Demo Preview League",
        timezone: "America/New_York",
        seasonStartDate: "2026-12-21",
        totalWeeks: 16,
        regularSeasonWeeks: 13,
        isDemo: true,
      }),
    });
    expect(demoCreateRes.status).toBe(201);
    const demoCreated = (await demoCreateRes.json()) as { league: { isDemo: boolean } };
    expect(demoCreated.league.isDemo).toBe(true);

    // Demo league seeding uses simulator provenance and must NOT self-verify the caller
    const stillBlockedCreateRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Still Unverified League",
        timezone: "America/New_York",
        seasonStartDate: "2026-12-21",
        totalWeeks: 16,
        regularSeasonWeeks: 13,
      }),
    });
    expect(stillBlockedCreateRes.status).toBe(403);
    await expect(stillBlockedCreateRes.json()).resolves.toMatchObject({
      code: "SYNC_VERIFICATION_REQUIRED",
    });

    // Bob minting a token with 0 watch samples reports token_only_no_data and is STILL blocked from joining
    const bobMintRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ label: "Bob Pixel Watch" }),
    });
    expect(bobMintRes.status).toBe(201);
    const bobTok = (await bobMintRes.json()) as { token: string };

    const bobStatusBefore = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-bob" },
    });
    expect(bobStatusBefore.status).toBe(200);
    await expect(bobStatusBefore.json()).resolves.toMatchObject({
      status: "token_only_no_data",
      verified: false,
      activeDeviceLabel: "Bob Pixel Watch",
      latestPull: null,
    });

    const blockedJoinRes = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: mintedInvite.inviteCode, displayName: "Bob" }),
    });
    expect(blockedJoinRes.status).toBe(403);
    await expect(blockedJoinRes.json()).resolves.toMatchObject({
      code: "SYNC_VERIFICATION_REQUIRED",
    });

    // Real health_connect watch ingest verifies Bob
    const bobIngestRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${bobTok.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        source: "health_connect",
        localDate: "2026-12-17",
        steps: 9100,
        sleepMinutes: 440,
        zone2Minutes: 30,
        activeMinutes: 45,
      }),
    });
    expect(bobIngestRes.status).toBe(200);

    // Bob joins, renames his team, and Commissioner locks schedule
    const joinRes = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: mintedInvite.inviteCode, displayName: "Bob" }),
    });
    expect(joinRes.status).toBe(200);

    const renameRes = await fetch(`${baseUrl}/api/leagues/${created.league.leagueId}/members/me`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Bob Striders" }),
    });
    expect(renameRes.status).toBe(200);
    await expect(renameRes.json()).resolves.toMatchObject({
      profile: { uid: "u-bob", displayName: "Bob Striders" },
    });

    const lockRes = await fetch(`${baseUrl}/api/leagues/${created.league.leagueId}/lock-schedule`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(lockRes.status).toBe(200);
    const lockedBody = (await lockRes.json()) as { league: { scheduleLockedAt?: string } };
    expect(typeof lockedBody.league.scheduleLockedAt).toBe("string");

    // Retired endpoints return 410 WEBHOOK_RETIRED
    for (const path of ["/api/ingest/test", "/api/ingest/health-auto-export"]) {
      const retiredRes = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${bobTok.token}`, "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(retiredRes.status).toBe(410);
      await expect(retiredRes.json()).resolves.toMatchObject({ code: "WEBHOOK_RETIRED" });
    }

    // /api/me/metrics returns Bob's verified watch snapshot
    const myMetricsRes = await fetch(
      `${baseUrl}/api/me/metrics?timeZone=America%2FNew_York&weekStart=2026-12-14`,
      { headers: { authorization: "Bearer tok-bob" } },
    );
    expect(myMetricsRes.status).toBe(200);
    const myMetrics = (await myMetricsRes.json()) as {
      window: { localDates: string[] };
      snapshots: { localDate: string; provenance: string }[];
      workouts: { externalId: string; provenance: string }[];
    };
    expect(myMetrics.window.localDates).toHaveLength(7);
    expect(myMetrics.snapshots.some((s) => s.localDate === "2026-12-17")).toBe(true);
    expect(myMetrics.snapshots.some((s) => s.provenance === "watch")).toBe(true);
  });
});
