import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthVerifier } from "./auth.js";
import { InMemoryAppStore } from "./memory-store.js";
import { createAppServer } from "./server.js";

const TEST_USERS: Record<string, { uid: string; email: string }> = {
  "tok-alice": { uid: "u-alice", email: "alice@example.com" },
  "tok-bob": { uid: "u-bob", email: "bob@example.com" },
};

const fakeAuthVerifier: AuthVerifier = {
  async verifyUserToken(idToken: string) {
    return TEST_USERS[idToken] ?? null;
  },
};

const TEST_HEX_KEY = randomBytes(32).toString("hex");

describe("Retired Wearable OAuth API", () => {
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

  async function startOAuthServer(params?: { nowIso?: string; env?: NodeJS.ProcessEnv }) {
    const store = new InMemoryAppStore();
    const nowDate = new Date(params?.nowIso ?? "2026-04-08T14:00:00.000Z");
    const server = createAppServer({
      store,
      authVerifier: fakeAuthVerifier,
      now: () => nowDate,
      env: params?.env ?? {},
    });
    servers.push(server);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const addr = server.address() as AddressInfo;
    return {
      store,
      baseUrl: `http://127.0.0.1:${addr.port}`,
    };
  }

  it("reports oauth and shortcuts disabled in /api/config/public even when legacy env vars are present", async () => {
    const { baseUrl } = await startOAuthServer({
      env: {
        PUBLIC_APPLE_SHORTCUT_URL: "https://www.icloud.com/shortcuts/abc123DEF456",
        PUBLIC_BASE_URL: "https://app.fantasyfitness.club",
        OAUTH_TOKEN_ENCRYPTION_KEY: TEST_HEX_KEY,
        STRAVA_CLIENT_ID: "strava-cid",
        STRAVA_CLIENT_SECRET: "strava-csec",
        FITBIT_CLIENT_ID: "fitbit-cid",
        FITBIT_CLIENT_SECRET: "fitbit-csec",
      },
    });

    const cfgRes = await fetch(`${baseUrl}/api/config/public`);
    expect(cfgRes.status).toBe(200);
    await expect(cfgRes.json()).resolves.toMatchObject({
      features: {
        demoMode: true,
        appleWatchShortcuts: false,
        appleShortcutUrl: null,
        oauth: { strava: false, fitbit: false },
      },
    });
  });

  it("retires OAuth start, exchange, and sync with 410 OAUTH_PROVIDER_RETIRED while keeping GET connections and DELETE cleanup active", async () => {
    const { baseUrl, store } = await startOAuthServer({
      env: {
        PUBLIC_BASE_URL: "https://app.fantasyfitness.club",
        OAUTH_TOKEN_ENCRYPTION_KEY: TEST_HEX_KEY,
        STRAVA_CLIENT_ID: "strava-cid",
        STRAVA_CLIENT_SECRET: "strava-csec",
        FITBIT_CLIENT_ID: "fitbit-cid",
        FITBIT_CLIENT_SECRET: "fitbit-csec",
      },
    });

    for (const [path, body] of [
      ["/api/oauth/strava/start", undefined],
      ["/api/oauth/fitbit/start", undefined],
      ["/api/oauth/exchange", JSON.stringify({ code: "x", state: "y" })],
      ["/api/oauth/strava/exchange", JSON.stringify({ code: "x", state: "y" })],
      ["/api/oauth/fitbit/exchange", JSON.stringify({ code: "x", state: "y" })],
      ["/api/oauth/strava/sync", undefined],
      ["/api/oauth/fitbit/sync", undefined],
    ] as const) {
      const res = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: {
          authorization: "Bearer tok-alice",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body } : {}),
      });
      expect(res.status, path).toBe(410);
      await expect(res.json()).resolves.toMatchObject({ code: "OAUTH_PROVIDER_RETIRED" });
    }

    // Seed a legacy OAuth connection so cleanup can be verified
    await store.upsertOAuthConnection({
      connectionId: "u-alice_strava",
      userId: "u-alice",
      provider: "strava",
      externalAthleteId: "7701",
      accessTokenEnc: "enc-access",
      refreshTokenEnc: "enc-refresh",
      expiresAtUtc: "2026-04-08T20:00:00.000Z",
      scopes: ["activity:read_all"],
      connectedAt: "2026-04-08T14:00:00.000Z",
    });

    // GET /api/oauth/connections still works for cleanup inspection and reports available: false
    const listRes = await fetch(`${baseUrl}/api/oauth/connections`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(listRes.status).toBe(200);
    await expect(listRes.json()).resolves.toEqual({
      available: { strava: false, fitbit: false },
      connections: [
        {
          provider: "strava",
          connectedAt: "2026-04-08T14:00:00.000Z",
          lastSyncedAt: null,
          lastSyncStatus: null,
          scopes: ["activity:read_all"],
          externalAthleteId: "7701",
        },
      ],
    });

    // Sync tokens cannot list or delete OAuth connections
    const tokRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "iPhone 16 Pro" }),
    });
    const { token } = (await tokRes.json()) as { token: string };
    expect(
      (
        await fetch(`${baseUrl}/api/oauth/connections`, {
          headers: { authorization: `Bearer ${token}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/oauth/strava`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${token}` },
        })
      ).status,
    ).toBe(403);

    // Unsupported provider returns 400
    expect(
      (
        await fetch(`${baseUrl}/api/oauth/garmin`, {
          method: "DELETE",
          headers: { authorization: "Bearer tok-alice" },
        })
      ).status,
    ).toBe(400);

    // DELETE removes the legacy connection cleanly
    const delRes = await fetch(`${baseUrl}/api/oauth/strava`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(delRes.status).toBe(200);
    await expect(delRes.json()).resolves.toEqual({
      ok: true,
      provider: "strava",
      disconnected: true,
    });

    // Deleting again returns 404
    const delAgain = await fetch(`${baseUrl}/api/oauth/strava`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(delAgain.status).toBe(404);

    // Confirm list is now empty
    const listAfter = await fetch(`${baseUrl}/api/oauth/connections`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(listAfter.status).toBe(200);
    await expect(listAfter.json()).resolves.toEqual({
      available: { strava: false, fitbit: false },
      connections: [],
    });
  });
});
