import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { DEFAULT_SCORING_RULESET } from "@fantasy-fitness/scoring-engine";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthVerifier } from "./auth.js";
import { InMemoryAppStore } from "./memory-store.js";
import {
  decryptSecret,
  encryptSecret,
  generatePkcePair,
  parseEncryptionKey,
  signOAuthState,
  verifyOAuthState,
} from "./oauth-crypto.js";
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

// Flip index -3 rather than the last char so base64url trailing padding bits cannot absorb the mutation.
function flipCipherChar(input: string): string {
  const idx = Math.max(0, input.length - 3);
  const ch = input[idx] ?? "A";
  const replacement = ch === "A" ? "B" : "A";
  return `${input.slice(0, idx)}${replacement}${input.slice(idx + 1)}`;
}

describe("OAuth Crypto & Wearable OAuth API", () => {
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

  async function startOAuthServer(params?: {
    nowIso?: string;
    env?: NodeJS.ProcessEnv;
    oauthFetch?: typeof fetch;
  }) {
    const store = new InMemoryAppStore();
    let nowDate = new Date(params?.nowIso ?? "2026-04-08T14:00:00.000Z");
    const server = createAppServer({
      store,
      authVerifier: fakeAuthVerifier,
      now: () => nowDate,
      oauthFetch: params?.oauthFetch,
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
      setNow: (iso: string) => {
        nowDate = new Date(iso);
      },
    };
  }

  it("encrypts/decrypts AES-256-GCM secrets deterministically, rejects malformed base64 keys, and verifies PKCE & signed state", () => {
    expect(parseEncryptionKey("not a valid base64 key with @@@ padding!!!")).toBeNull();
    const b64Key = randomBytes(32).toString("base64");
    expect(parseEncryptionKey(b64Key)?.length).toBe(32);

    const key = parseEncryptionKey(TEST_HEX_KEY);
    expect(key).not.toBeNull();
    if (!key) return;

    const wrongKey = randomBytes(32);
    const enc = encryptSecret("strava-secret-token-xyz", key);
    expect(enc.startsWith("v1:")).toBe(true);
    expect(enc).not.toContain("strava-secret-token-xyz");
    expect(decryptSecret(enc, key)).toBe("strava-secret-token-xyz");
    expect(() => decryptSecret(enc, wrongKey)).toThrow();

    // Deterministic ciphertext flip & auth-tag flip both fail GCM authentication
    expect(() => decryptSecret(flipCipherChar(enc), key)).toThrow();
    const parts = enc.slice(3).split(".");
    expect(() =>
      decryptSecret(`v1:${parts[0]}.${flipCipherChar(parts[1] ?? "")}.${parts[2]}`, key),
    ).toThrow();

    const pkce = generatePkcePair();
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(40);
    const expectedChallenge = createHash("sha256").update(pkce.codeVerifier).digest("base64url");
    expect(pkce.codeChallenge).toBe(expectedChallenge);

    const signed = signOAuthState(
      {
        nonce: "0123456789abcdef0123456789abcdef",
        uid: "u-alice",
        provider: "strava",
        codeVerifier: pkce.codeVerifier,
        redirectUri: "https://fantasy-fitness.cloud.run/oauth/callback",
        expMs: 1_800_000_000_000,
      },
      key,
    );
    expect(verifyOAuthState(signed, key, 1_799_999_000_000)?.uid).toBe("u-alice");
    expect(verifyOAuthState(flipCipherChar(signed), key, 1_799_999_000_000)).toBeNull();
    expect(verifyOAuthState(signed, key, 1_800_000_000_000)).toBeNull();
    expect(verifyOAuthState(signed, wrongKey, 1_799_999_000_000)).toBeNull();
  });

  it("degrades gracefully with 503 OAUTH_NOT_CONFIGURED across unconfigured env or K_SERVICE without PUBLIC_BASE_URL", async () => {
    const { baseUrl } = await startOAuthServer({
      env: {
        PUBLIC_APPLE_SHORTCUT_URL: "https://www.icloud.com/shortcuts/abc123DEF456",
      },
    });

    const cfgRes = await fetch(`${baseUrl}/api/config/public`);
    expect(cfgRes.status).toBe(200);
    await expect(cfgRes.json()).resolves.toMatchObject({
      features: {
        demoMode: true,
        appleWatchShortcuts: true,
        appleShortcutUrl: "https://www.icloud.com/shortcuts/abc123DEF456",
        oauth: { strava: false, fitbit: false },
      },
    });

    for (const [method, path, body] of [
      ["POST", "/api/oauth/strava/start", undefined],
      ["POST", "/api/oauth/exchange", JSON.stringify({ code: "x", state: "y" })],
      ["POST", "/api/oauth/strava/sync", undefined],
    ] as const) {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: "Bearer tok-alice",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body } : {}),
      });
      expect(res.status).toBe(503);
      await expect(res.json()).resolves.toMatchObject({ code: "OAUTH_NOT_CONFIGURED" });
    }

    // K_SERVICE without PUBLIC_BASE_URL reports oauth false in /api/config/public and returns 503 on start
    const cloudNoBase = await startOAuthServer({
      env: {
        K_SERVICE: "fantasy-fitness",
        OAUTH_TOKEN_ENCRYPTION_KEY: TEST_HEX_KEY,
        STRAVA_CLIENT_ID: "cid",
        STRAVA_CLIENT_SECRET: "csec",
      },
    });
    await expect(
      (await fetch(`${cloudNoBase.baseUrl}/api/config/public`)).json(),
    ).resolves.toMatchObject({
      features: { oauth: { strava: false, fitbit: false } },
    });
    const noBaseStart = await fetch(`${cloudNoBase.baseUrl}/api/oauth/strava/start`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(noBaseStart.status).toBe(503);

    // Rejects invalid non-iCloud PUBLIC_APPLE_SHORTCUT_URL silently as null
    const badEnv = await startOAuthServer({
      env: { PUBLIC_APPLE_SHORTCUT_URL: "https://evil.example/shortcuts/123" },
    });
    const badCfg = (await (await fetch(`${badEnv.baseUrl}/api/config/public`)).json()) as {
      features: { appleShortcutUrl: string | null };
    };
    expect(badCfg.features.appleShortcutUrl).toBeNull();
  });

  it("executes Strava & Fitbit OAuth flows with PKCE, rotated refresh persistence on sync errors, locked-week & cross-week workout overwrite skips, and strict negative guards", async () => {
    let failNextStravaActivities = false;
    let simulateUpstream401 = false;
    let returnShiftedFinalWorkout = false;
    const seenStravaTokenBodies: URLSearchParams[] = [];
    const seenFitbitTokenHeaders: string[] = [];
    const seenStravaAuthHeaders: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url === "https://www.strava.com/oauth/token") {
        const params = new URLSearchParams(String(init?.body ?? ""));
        seenStravaTokenBodies.push(params);
        if (params.get("grant_type") === "refresh_token") {
          return new Response(
            JSON.stringify({
              access_token: "strava-access-refreshed",
              refresh_token: "strava-refresh-2",
              expires_at: Math.floor(Date.parse("2026-04-15T12:00:00Z") / 1000),
              athlete: { id: 7701 },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            access_token: "strava-access-1",
            refresh_token: "strava-refresh-1",
            expires_at: Math.floor(Date.parse("2026-04-08T14:04:00Z") / 1000),
            athlete: { id: 7701 },
          }),
          { status: 200 },
        );
      }

      if (url.startsWith("https://www.strava.com/api/v3/athlete/activities")) {
        const authHdr = (init?.headers as Record<string, string> | undefined)?.authorization ?? "";
        seenStravaAuthHeaders.push(authHdr);
        if (simulateUpstream401) {
          return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
        }
        if (failNextStravaActivities) {
          return new Response("upstream temporary error", { status: 503 });
        }
        if (returnShiftedFinalWorkout) {
          return new Response(
            JSON.stringify([
              {
                // Existing finalized workout 88000 moved into Week 2 MUST still be skipped!
                id: 88000,
                sport_type: "Run",
                start_date: "2026-04-08T12:00:00Z",
                moving_time: 1800,
              },
            ]),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify([
            {
              id: 88001,
              sport_type: "Run",
              start_date: "2026-04-08T10:00:00Z",
              moving_time: 2400,
              average_heartrate: 150,
              kilojoules: 410,
              zone2_minutes: 32,
            },
            {
              // Finalized week workout skipped instead of failing the sync batch
              id: 88000,
              sport_type: "Run",
              start_date: "2026-03-31T10:00:00Z",
              moving_time: 1800,
            },
          ]),
          { status: 200 },
        );
      }

      if (url === "https://api.fitbit.com/oauth2/token") {
        const authHdr = (init?.headers as Record<string, string> | undefined)?.authorization ?? "";
        seenFitbitTokenHeaders.push(authHdr);
        const body = new URLSearchParams(String(init?.body ?? ""));
        expect(body.get("code_verifier")).toBeTruthy();
        expect(body.get("redirect_uri")).toBe("https://fantasy-fitness.cloud.run/oauth/callback");
        return new Response(
          JSON.stringify({
            access_token: "fitbit-access-1",
            refresh_token: "fitbit-refresh-1",
            expires_in: 28800,
            user_id: "FB-USER-9",
          }),
          { status: 200 },
        );
      }

      if (url.startsWith("https://api.fitbit.com/1/user/-/activities/steps/")) {
        return new Response(
          JSON.stringify({
            "activities-steps": [
              { dateTime: "2026-04-08", value: "10850" },
              { dateTime: "2026-03-31", value: "9000" },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://api.fitbit.com/1/user/-/activities/minutesVeryActive/")) {
        return new Response(
          JSON.stringify({
            "activities-minutesVeryActive": [{ dateTime: "2026-04-08", value: "30" }],
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://api.fitbit.com/1/user/-/activities/minutesFairlyActive/")) {
        return new Response(
          JSON.stringify({
            "activities-minutesFairlyActive": [{ dateTime: "2026-04-08", value: "20" }],
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://api.fitbit.com/1/user/-/activities/heart/")) {
        return new Response(
          JSON.stringify({
            "activities-heart": [
              {
                dateTime: "2026-04-08",
                value: {
                  restingHeartRate: 51,
                  heartRateZones: [{ name: "Fat Burn", minutes: 35 }],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://api.fitbit.com/1.2/user/-/sleep/")) {
        return new Response(
          JSON.stringify({
            sleep: [{ dateOfSleep: "2026-04-08", minutesAsleep: 460 }],
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://api.fitbit.com/1/user/-/cardioscore/")) {
        return new Response(
          JSON.stringify({
            cardioScore: [{ dateTime: "2026-04-08", value: { vo2Max: "48-52" } }],
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://api.fitbit.com/1/user/-/activities/list.json")) {
        return new Response(
          JSON.stringify({
            activities: [
              {
                logId: 441122,
                activityName: "Fitbit Tempo Run",
                startTime: "2026-04-08T11:30:00Z",
                duration: 2100_000,
                calories: 390,
                averageHeartRate: 152,
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    const encryptionKey = parseEncryptionKey(TEST_HEX_KEY);
    if (!encryptionKey) throw new Error("Missing key");

    const { store, baseUrl, setNow } = await startOAuthServer({
      nowIso: "2026-04-08T14:00:00.000Z",
      env: {
        OAUTH_TOKEN_ENCRYPTION_KEY: TEST_HEX_KEY,
        STRAVA_CLIENT_ID: "strava-cid",
        STRAVA_CLIENT_SECRET: "strava-sec",
        FITBIT_CLIENT_ID: "fitbit-cid",
        FITBIT_CLIENT_SECRET: "fitbit-sec",
        PUBLIC_BASE_URL: "https://fantasy-fitness.cloud.run",
      },
      oauthFetch: mockFetch,
    });

    // Lock Week of 2026-03-30..2026-04-05 for u-alice so 2026-03-31 metrics are finalized
    await store.createLeagueWithRuleset(
      {
        leagueId: "lg-oauth",
        name: "OAuth Test League",
        commissionerUid: "u-alice",
        memberUids: ["u-alice"],
        memberProfiles: { "u-alice": { uid: "u-alice", displayName: "Alice" } },
        isDemo: false,
        timezone: "UTC",
        seasonStartDate: "2026-03-30",
        totalWeeks: 4,
        regularSeasonWeeks: 4,
        statCorrectionHours: 24,
        activeRulesetVersion: 1,
        useLeagueMedian: true,
        irPassesPerSeason: 1,
        irUsageByUser: {},
        scheduleSeed: 1,
        createdAt: "2026-03-29T00:00:00.000Z",
        updatedAt: "2026-03-29T00:00:00.000Z",
      },
      {
        rulesetId: "lg-oauth_v1",
        leagueId: "lg-oauth",
        version: 1,
        effectiveFromWeek: 1,
        memberUids: ["u-alice"],
        ruleset: DEFAULT_SCORING_RULESET,
        createdByUid: "u-alice",
        createdAt: "2026-03-29T00:00:00.000Z",
      },
    );

    // 1. Personal ff_sync_ token cannot touch OAuth management routes; unconnected sync/delete -> 404
    const tokenMint = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    const { token: syncToken } = (await tokenMint.json()) as { token: string };
    expect(
      (
        await fetch(`${baseUrl}/api/oauth/connections`, {
          headers: { authorization: `Bearer ${syncToken}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/oauth/strava/sync`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice" },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/oauth/strava`, {
          method: "DELETE",
          headers: { authorization: "Bearer tok-alice" },
        })
      ).status,
    ).toBe(404);

    // 2. Start Strava OAuth -> verify authorizeUrl PKCE S256 & strict PUBLIC_BASE_URL redirect
    const startRes = await fetch(`${baseUrl}/api/oauth/strava/start`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(startRes.status).toBe(200);
    const { authorizeUrl } = (await startRes.json()) as { authorizeUrl: string };
    const parsedAuth = new URL(authorizeUrl);
    expect(parsedAuth.searchParams.get("redirect_uri")).toBe(
      "https://fantasy-fitness.cloud.run/oauth/callback",
    );
    expect(parsedAuth.searchParams.get("code_challenge_method")).toBe("S256");
    const state = parsedAuth.searchParams.get("state") ?? "";
    const stateDecoded = verifyOAuthState(state, encryptionKey, Date.parse("2026-04-08T14:00:00Z"));
    expect(stateDecoded).not.toBeNull();
    expect(parsedAuth.searchParams.get("code_challenge")).toBe(
      createHash("sha256")
        .update(stateDecoded?.codeVerifier ?? "")
        .digest("base64url"),
    );

    // Invalid state / provider mismatch on exchange -> 400 INVALID_OAUTH_STATE
    expect(
      (
        await fetch(`${baseUrl}/api/oauth/exchange`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ code: "code-strava", state: flipCipherChar(state) }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/oauth/fitbit/exchange`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ code: "code-strava", state }),
        })
      ).status,
    ).toBe(400);

    // 3. Cross-user CSRF attack: Bob submits Alice's state -> 403 OAUTH_USER_MISMATCH
    const csrfRes = await fetch(`${baseUrl}/api/oauth/exchange`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ code: "code-strava", state }),
    });
    expect(csrfRes.status).toBe(403);
    await expect(csrfRes.json()).resolves.toMatchObject({ code: "OAUTH_USER_MISMATCH" });

    // 4. Legitimate Alice exchange verifies PKCE code_verifier, stores encrypted tokens, skips 2026-03-31 workout
    const exchangeRes = await fetch(`${baseUrl}/api/oauth/exchange`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ code: "code-strava", state, timeZone: "UTC" }),
    });
    expect(exchangeRes.status).toBe(200);
    await expect(exchangeRes.json()).resolves.toMatchObject({
      ok: true,
      connection: { provider: "strava", externalAthleteId: "7701" },
      workoutsUpserted: 1,
      skippedLockedCount: 1,
    });
    expect(seenStravaTokenBodies[0]?.get("code_verifier")).toBe(stateDecoded?.codeVerifier);
    expect(seenStravaTokenBodies[0]?.get("redirect_uri")).toBe(
      "https://fantasy-fitness.cloud.run/oauth/callback",
    );
    expect(seenStravaAuthHeaders[0]).toBe("Bearer strava-access-1");

    // Verify 2026-03-31 workout is actually absent from store and Week 2 workout 88001 is stored
    const storedAfterExchange = await store.listUserWorkouts("u-alice");
    expect(storedAfterExchange.map((w) => w.externalId)).toEqual(["88001"]);

    // Stored record contains ciphertext only (never raw token); GET /api/oauth/connections never leaks ciphertext
    const rawConnBeforeRefresh = await store.getOAuthConnection("u-alice", "strava");
    expect(rawConnBeforeRefresh?.accessTokenEnc.startsWith("v1:")).toBe(true);
    expect(rawConnBeforeRefresh?.accessTokenEnc).not.toContain("strava-access-1");

    const listRes = await fetch(`${baseUrl}/api/oauth/connections`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const listJson = (await listRes.json()) as {
      available: { strava: boolean; fitbit: boolean };
      connections: Record<string, unknown>[];
    };
    expect(listJson.available).toEqual({ strava: true, fitbit: true });
    expect(listJson.connections[0]?.accessTokenEnc).toBeUndefined();
    expect(listJson.connections[0]?.refreshTokenEnc).toBeUndefined();

    // 5. Replaying exact same OAuth state rejected with 409 OAUTH_STATE_REPLAY
    const replayRes = await fetch(`${baseUrl}/api/oauth/exchange`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ code: "code-strava", state }),
    });
    expect(replayRes.status).toBe(409);
    await expect(replayRes.json()).resolves.toMatchObject({ code: "OAUTH_STATE_REPLAY" });

    // 6. Refresh + subsequent 502/503 activity fetch failure MUST STILL persist rotated refreshTokenEnc!
    setNow("2026-04-08T14:01:00.000Z"); // expires_at is 14:04 (< 5m margin)
    failNextStravaActivities = true;
    const failedSyncAfterRefresh = await fetch(`${baseUrl}/api/oauth/strava/sync?timeZone=UTC`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(failedSyncAfterRefresh.status).toBe(502);
    expect(seenStravaTokenBodies[1]?.get("grant_type")).toBe("refresh_token");
    expect(seenStravaTokenBodies[1]?.get("refresh_token")).toBe("strava-refresh-1");

    const rotatedConn = await store.getOAuthConnection("u-alice", "strava");
    expect(rotatedConn).not.toBeNull();
    if (!rotatedConn) return;
    expect(decryptSecret(rotatedConn.refreshTokenEnc, encryptionKey)).toBe("strava-refresh-2");
    expect(decryptSecret(rotatedConn.accessTokenEnc, encryptionKey)).toBe(
      "strava-access-refreshed",
    );
    expect(rotatedConn.expiresAtUtc).toBe("2026-04-15T12:00:00.000Z");

    // Subsequent sync outside refresh margin uses stored refreshed access token without another refresh
    failNextStravaActivities = false;
    const tokenCountBeforeNonRefreshSync = seenStravaTokenBodies.length;
    const okNonRefreshSync = await fetch(`${baseUrl}/api/oauth/strava/sync?timeZone=UTC`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(okNonRefreshSync.status).toBe(200);
    expect(seenStravaTokenBodies.length).toBe(tokenCountBeforeNonRefreshSync);
    expect(seenStravaAuthHeaders.at(-1)).toBe("Bearer strava-access-refreshed");

    // Upstream 401 returns 502 OAUTH_UPSTREAM_UNAUTHORIZED
    simulateUpstream401 = true;
    const res401 = await fetch(`${baseUrl}/api/oauth/strava/sync`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(res401.status).toBe(502);
    await expect(res401.json()).resolves.toMatchObject({ code: "OAUTH_UPSTREAM_UNAUTHORIZED" });
    simulateUpstream401 = false;

    // Cross-week overwrite check: if finalized workout 88000 already exists in finalized Week 1, sync moving it to Week 2 skips it!
    const { buildWorkoutKey } = await import("@fantasy-fitness/connectors");
    const lockedWorkoutKey = buildWorkoutKey("u-alice", "strava", "88000");
    await store.upsertWorkout({
      idempotencyKey: lockedWorkoutKey,
      userId: "u-alice",
      source: "strava",
      externalId: "88000",
      type: "Run",
      startedAt: "2026-03-31T10:00:00.000Z",
      durationSec: 1800,
      provenance: "oauth",
    });
    returnShiftedFinalWorkout = true;
    const shiftAttempt = await fetch(`${baseUrl}/api/oauth/strava/sync?timeZone=UTC`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(shiftAttempt.status).toBe(200);
    await expect(shiftAttempt.json()).resolves.toMatchObject({
      workoutsUpserted: 0,
      skippedLockedCount: 1,
    });
    const stillLockedWorkout = (await store.listWorkoutsByKeys([lockedWorkoutKey], "u-alice"))[0];
    expect(stillLockedWorkout?.startedAt).toBe("2026-03-31T10:00:00.000Z");

    // 7. Fitbit start -> exchange -> explicit /sync verifies Basic auth, Fitbit activities & finalized date non-persistence
    const fitbitStart = (await (
      await fetch(`${baseUrl}/api/oauth/fitbit/start`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { authorizeUrl: string };
    const fitbitState = new URL(fitbitStart.authorizeUrl).searchParams.get("state") ?? "";
    const fitbitEx = await fetch(`${baseUrl}/api/oauth/fitbit/exchange`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ code: "code-fitbit", state: fitbitState }),
    });
    expect(fitbitEx.status).toBe(200);
    await expect(fitbitEx.json()).resolves.toMatchObject({
      ok: true,
      snapshotsUpserted: 1,
      workoutsUpserted: 1,
      skippedLockedCount: 1,
    });
    expect(seenFitbitTokenHeaders[0]).toBe(
      `Basic ${Buffer.from("fitbit-cid:fitbit-sec").toString("base64")}`,
    );

    const fitbitSyncRes = await fetch(`${baseUrl}/api/oauth/fitbit/sync?timeZone=UTC`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(fitbitSyncRes.status).toBe(200);
    await expect(fitbitSyncRes.json()).resolves.toMatchObject({
      ok: true,
      provider: "fitbit",
      snapshotsUpserted: 1,
      workoutsUpserted: 1,
    });

    const userSnaps = await store.listUserSnapshots("u-alice");
    expect(userSnaps.some((s) => s.localDate === "2026-03-31")).toBe(false);
    expect(
      userSnaps.find((s) => s.source === "fitbit" && s.localDate === "2026-04-08"),
    ).toMatchObject({
      steps: 10850,
      sleepMinutes: 460,
      activeMinutes: 50,
      zone2Minutes: 35,
      restingHr: 51,
      vo2Max: 50,
      provenance: "oauth",
    });

    // 8. Disconnect removes connection cleanly
    const delRes = await fetch(`${baseUrl}/api/oauth/strava`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(delRes.status).toBe(200);
    expect(await store.getOAuthConnection("u-alice", "strava")).toBeNull();
  });
});
