import type { AddressInfo } from "node:net";
import { buildWorkoutKey } from "@fantasy-fitness/connectors";
import { buildSeasonWeeks } from "@fantasy-fitness/scoring-engine";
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
    if (idToken === "tok-throw") {
      throw new Error("Simulated JWT library verification error");
    }
    return TEST_USERS[idToken] ?? null;
  },
};

describe("Ingestion & Personal Sync Token HTTP API", () => {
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

  async function startTestServer(nowIso = "2026-04-08T14:00:00.000Z") {
    const store = new InMemoryAppStore();
    let currentNow = new Date(nowIso);
    const server = createAppServer({
      store,
      authVerifier: fakeAuthVerifier,
      now: () => currentNow,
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
        currentNow = new Date(iso);
      },
    };
  }

  it("enforces token lifecycle: mint once, redact hash, least-privilege scope, block cross-user revoke, handle malformed URI, revoke cleanly", async () => {
    const { baseUrl } = await startTestServer();

    const unauthRes = await fetch(`${baseUrl}/api/tokens/ingest`, { method: "POST" });
    expect(unauthRes.status).toBe(401);

    const throwingJwtRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      headers: { authorization: "Bearer tok-throw" },
    });
    expect(throwingJwtRes.status).toBe(401);

    const createRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: {
        authorization: "Bearer tok-alice",
        "content-type": "application/json",
      },
      body: JSON.stringify({ label: "My Ultra 2 Watch" }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      tokenId: string;
      token: string;
      label: string;
    };
    expect(created.token).toMatch(/^ff_sync_/);
    expect(created.label).toBe("My Ultra 2 Watch");

    const listRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { tokens: Record<string, unknown>[] };
    expect(listed.tokens).toHaveLength(1);
    expect(listed.tokens[0]?.token).toBeUndefined();
    expect(listed.tokens[0]?.tokenHash).toBeUndefined();

    // Least-privilege: personal sync token blocked from token CRUD & /api/me/metrics & non-shortcut source
    for (const [method, path, body] of [
      ["POST", "/api/tokens/ingest", undefined],
      ["GET", "/api/tokens/ingest", undefined],
      ["DELETE", `/api/tokens/ingest/${created.tokenId}`, undefined],
      ["GET", "/api/me/metrics", undefined],
      [
        "POST",
        "/api/ingest/metrics",
        JSON.stringify({ source: "manual", localDate: "2026-04-06", steps: 8000 }),
      ],
    ] as const) {
      const forbiddenRes = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${created.token}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body } : {}),
      });
      expect(forbiddenRes.status).toBe(403);
    }

    // Malformed URI percent-encoding returns 400 (never 500)
    const malformedUri = await fetch(`${baseUrl}/api/tokens/ingest/%E0%A4%A`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(malformedUri.status).toBe(400);

    // Bob cannot revoke Alice's token
    const bobRevoke = await fetch(`${baseUrl}/api/tokens/ingest/${created.tokenId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-bob" },
    });
    expect(bobRevoke.status).toBe(404);

    // Alice revokes cleanly; immediately blocked with 401
    const aliceRevoke = await fetch(`${baseUrl}/api/tokens/ingest/${created.tokenId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(aliceRevoke.status).toBe(200);

    const afterRevoke = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${created.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ localDate: "2026-04-06", steps: 8000 }),
    });
    expect(afterRevoke.status).toBe(401);
  });

  it("keeps one sync token per app install: deviceId scopes label replacement and old installs age out at the limit", async () => {
    const { baseUrl } = await startTestServer();
    const mint = async (body: Record<string, unknown>) => {
      const res = await fetch(`${baseUrl}/api/tokens/ingest`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: res.status, data: (await res.json()) as Record<string, unknown> };
    };
    const useToken = async (token: unknown) =>
      (
        await fetch(`${baseUrl}/api/ingest/metrics`, {
          method: "POST",
          headers: { authorization: `Bearer ${String(token)}`, "content-type": "application/json" },
          body: JSON.stringify({ source: "apple_healthkit", localDate: "2026-04-08", steps: 10 }),
        })
      ).status;
    const label = "iOS HealthKit Watch Sync";

    for (const deviceId of ["short", "has spaces in it", "x".repeat(65), 42]) {
      expect((await mint({ label, replaceExistingWithLabel: true, deviceId })).status).toBe(400);
    }

    const phone = await mint({
      label,
      replaceExistingWithLabel: true,
      deviceId: "phone-install-1",
    });
    const ipad = await mint({ label, replaceExistingWithLabel: true, deviceId: "ipad-install-1" });
    expect(phone.status).toBe(201);
    expect(ipad.status).toBe(201);
    expect(ipad.data.rotatedTokenIds).toBeUndefined();
    // The iPad minting its token must not break the phone's background sync.
    expect(await useToken(phone.data.token)).toBe(200);

    const phoneAgain = await mint({
      label,
      replaceExistingWithLabel: true,
      deviceId: "phone-install-1",
    });
    expect(phoneAgain.data.rotatedTokenIds).toEqual([phone.data.tokenId]);
    expect(await useToken(phone.data.token)).toBe(401);
    expect(await useToken(phoneAgain.data.token)).toBe(200);
    expect(await useToken(ipad.data.token)).toBe(200);

    // Older builds send no deviceId: they replace only their own (deviceId-less) tokens and never
    // revoke a newer install's token.
    const legacy = await mint({ label, replaceExistingWithLabel: true });
    expect(legacy.status).toBe(201);
    const legacyAgain = await mint({ label, replaceExistingWithLabel: true });
    expect(legacyAgain.data.rotatedTokenIds).toEqual([legacy.data.tokenId]);
    expect(await useToken(legacy.data.token)).toBe(401);
    expect(await useToken(legacyAgain.data.token)).toBe(200);
    expect(await useToken(phoneAgain.data.token)).toBe(200);
    expect(await useToken(ipad.data.token)).toBe(200);

    // Reinstalls create new deviceIds; at the limit the least recently used app token is retired.
    for (let i = 0; i < 7; i++) {
      expect((await mint({ label: `Shortcut ${i}` })).status).toBe(201);
    }
    const reinstall = await mint({
      label,
      replaceExistingWithLabel: true,
      deviceId: "phone-install-2",
    });
    expect(reinstall.status).toBe(201);
    expect(reinstall.data.rotatedTokenIds).toHaveLength(1);
    expect(await useToken(reinstall.data.token)).toBe(200);
  });

  it("supports idempotent upsert updates, watch > historical manual precedence, and lastUsedAt updates", async () => {
    const { store, baseUrl } = await startTestServer("2026-04-08T14:00:00.000Z");

    const tokenRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    const { token } = (await tokenRes.json()) as { token: string };

    // 1. Seed a historical manual entry for 2026-04-06 (20k steps -> 13 pts)
    await store.upsertDailySnapshot({
      idempotencyKey: "u-alice|manual|2026-04-06",
      userId: "u-alice",
      source: "manual",
      localDate: "2026-04-06",
      steps: 20000,
      sleepMinutes: 450,
      zone2Minutes: 20,
      activeMinutes: 40,
      workoutCount: 0,
      provenance: "manual",
    });

    // 2. Apple HealthKit watch syncs 8k steps (8 pts) + short 10-min workout (no bonus yet)
    const sync1 = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_healthkit",
        localDate: "2026-04-06",
        steps: 8000,
        sleepMinutes: 450,
        zone2Minutes: 30,
        activeMinutes: 40,
        workoutCount: 0,
        workouts: [
          {
            externalId: "hk-morning-run",
            type: "run",
            startedAt: "2026-04-06T12:00:00.000Z",
            durationSec: 600,
          },
        ],
      }),
    });
    expect(sync1.status).toBe(200);

    // 3. Re-sync same keys with UPDATED steps (10k) and UPDATED workout duration (1800s -> unlocks +3 workout bonus)
    const sync2 = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_healthkit",
        localDate: "2026-04-06",
        steps: 10000,
        sleepMinutes: 450,
        zone2Minutes: 30,
        activeMinutes: 40,
        workoutCount: 1,
        workouts: [
          {
            externalId: "hk-morning-run",
            type: "run",
            startedAt: "2026-04-06T12:00:00.000Z",
            durationSec: 1800,
          },
        ],
      }),
    });
    expect(sync2.status).toBe(200);

    const tokensAfterUseRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const tokensAfterUse = (await tokensAfterUseRes.json()) as {
      tokens: { lastUsedAt: string | null }[];
    };
    expect(tokensAfterUse.tokens[0]?.lastUsedAt).toBe("2026-04-08T14:00:00.000Z");

    const metricsRes = await fetch(`${baseUrl}/api/me/metrics?weekStart=2026-04-06&timeZone=UTC`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(metricsRes.status).toBe(200);
    const metrics = (await metricsRes.json()) as {
      snapshots: unknown[];
      workouts: unknown[];
      breakdown: { categories: Record<string, number>; ownTotalPoints: number };
    };
    expect(metrics.snapshots).toHaveLength(2); // 1 historical manual + 1 upserted watch row
    expect(metrics.workouts).toHaveLength(1);
    expect(metrics.breakdown.categories.steps).toBe(10);
    // Active minutes come from the recorded 30-minute workout (7.5) plus its +3 bonus; the snapshot's
    // daily 40 active / 30 Zone 2 minutes are not scored on watch days.
    expect(metrics.breakdown.categories.activeMinutes).toBe(10.5);
    expect(metrics.breakdown.categories.zone2Minutes).toBe(0);
    expect(metrics.breakdown.ownTotalPoints).toBe(25.5);
  });

  it("enforces watch-only ingestion: rejects manual/omitted/clearManualWorkoutDates with 403 MANUAL_LOGGING_DISABLED, non-watch token sources with 403 FORBIDDEN_SOURCE, and retired webhooks with 410 WEBHOOK_RETIRED", async () => {
    const { baseUrl } = await startTestServer("2026-04-08T14:00:00.000Z");

    const tokRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "iPhone 16 Pro" }),
    });
    const { token: syncToken } = (await tokRes.json()) as { token: string };

    // User JWT: manual source, omitted source, and clearManualWorkoutDates -> 403 MANUAL_LOGGING_DISABLED
    for (const payload of [
      { source: "manual", localDate: "2026-04-06", steps: 9000 },
      { localDate: "2026-04-06", steps: 9000 },
      { clearManualWorkoutDates: ["2026-04-06"] },
      { source: "simulator", clearManualWorkoutDates: ["2026-04-06"] },
    ]) {
      const res = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(403);
      await expect(res.json()).resolves.toMatchObject({ code: "MANUAL_LOGGING_DISABLED" });
    }

    // User JWT: wearable-only sources -> 403 FORBIDDEN_SOURCE
    for (const spoofedSource of [
      "apple_healthkit",
      "health_connect",
      "apple_shortcut",
      "health_auto_export",
      "fitbit",
      "strava",
      "oauth",
    ]) {
      const spoofAttempt = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ source: spoofedSource, localDate: "2026-04-06", steps: 9000 }),
      });
      expect(spoofAttempt.status).toBe(403);
      await expect(spoofAttempt.json()).resolves.toMatchObject({ code: "FORBIDDEN_SOURCE" });
    }

    // Device token: omitted source, apple_shortcut, health_auto_export, manual -> 403 FORBIDDEN_SOURCE
    for (const payload of [
      { localDate: "2026-04-06", steps: 9000 },
      { source: "apple_shortcut", localDate: "2026-04-06", steps: 9000 },
      { source: "health_auto_export", localDate: "2026-04-06", steps: 9000 },
      { source: "manual", localDate: "2026-04-06", steps: 9000 },
      { source: "simulator", localDate: "2026-04-06", steps: 9000 },
    ]) {
      const res = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: `Bearer ${syncToken}`, "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(403);
      await expect(res.json()).resolves.toMatchObject({ code: "FORBIDDEN_SOURCE" });
    }

    // Retired endpoints return 410 WEBHOOK_RETIRED for both token and user JWT
    for (const path of ["/api/ingest/health-auto-export", "/api/ingest/test"]) {
      for (const authHeader of [`Bearer ${syncToken}`, "Bearer tok-alice"]) {
        const res = await fetch(`${baseUrl}${path}`, {
          method: "POST",
          headers: { authorization: authHeader, "content-type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(res.status).toBe(410);
        await expect(res.json()).resolves.toMatchObject({ code: "WEBHOOK_RETIRED" });
      }
    }
  });

  it("keeps automated watch sync open during correction window and locks after statCorrectionEndsAtUtc (FINALIZED_WEEK_LOCKED)", async () => {
    const { store, baseUrl, setNow } = await startTestServer("2026-04-08T14:00:00.000Z");
    const weeks = buildSeasonWeeks({
      seasonStartDate: "2026-04-06",
      totalWeeks: 1,
      timeZone: "UTC",
      statCorrectionHours: 24,
    });
    store.setUserWeekWindows("u-alice", weeks);

    const tokRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    const { token: syncToken } = (await tokRes.json()) as { token: string };

    // During CORRECTING window (2026-04-13T12:00Z < 2026-04-14T00:00Z): watch sync succeeds!
    setNow("2026-04-13T12:00:00.000Z");
    const correctingAutomatedWorkout = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${syncToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_healthkit",
        workouts: [
          {
            externalId: "hk-late-sun",
            type: "run",
            startedAt: "2026-04-12T20:00:00.000Z",
            durationSec: 1500,
          },
        ],
      }),
    });
    expect(correctingAutomatedWorkout.status).toBe(200);

    // After statCorrectionEndsAtUtc (FINAL window) -> watch sync rejected with 409 FINALIZED_WEEK_LOCKED
    setNow("2026-04-14T00:01:00.000Z");
    const lockedAutomated = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${syncToken}`, "content-type": "application/json" },
      body: JSON.stringify({ source: "apple_healthkit", localDate: "2026-04-06", steps: 12000 }),
    });
    expect(lockedAutomated.status).toBe(409);
    await expect(lockedAutomated.json()).resolves.toMatchObject({ code: "FINALIZED_WEEK_LOCKED" });
  });

  it("rejects bad JSON, empty/non-object payloads, non-string/unsupported sources, forged scores, future dates/workouts, streaming 413, and bad metrics query params", async () => {
    const { baseUrl } = await startTestServer("2026-04-08T14:00:00.000Z");

    const tokRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    const { token: syncToken } = (await tokRes.json()) as { token: string };

    // Empty, malformed, array, null bodies -> 400
    for (const [rawBody, expectedCode] of [
      ["", "INVALID_JSON"],
      ["{broken", "INVALID_JSON"],
      ["[]", "INVALID_PAYLOAD"],
      ["null", "INVALID_PAYLOAD"],
    ] as const) {
      const badJsonRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: rawBody,
      });
      expect(badJsonRes.status).toBe(400);
      await expect(badJsonRes.json()).resolves.toMatchObject({ code: expectedCode });
    }

    // Non-string source & unsupported source -> 400
    const numSource = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ source: 123, localDate: "2026-04-06", steps: 9000 }),
    });
    expect(numSource.status).toBe(400);

    const unsupportedSource = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ source: "unknown_wearable", localDate: "2026-04-06", steps: 9000 }),
    });
    expect(unsupportedSource.status).toBe(400);

    // Forged score field under watch sync token -> 400 FORGED_SCORE_FIELD
    const forgedRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${syncToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_healthkit",
        localDate: "2026-04-06",
        steps: 9000,
        fantasyPoints: 999,
      }),
    });
    expect(forgedRes.status).toBe(400);
    await expect(forgedRes.json()).resolves.toMatchObject({ code: "FORGED_SCORE_FIELD" });

    // Content-Length 413 check + chunked ReadableStream (no Content-Length) streaming 413 check
    const hugeRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-06", note: "x".repeat(132 * 1024) }),
    });
    expect(hugeRes.status).toBe(413);

    const encoder = new TextEncoder();
    const streamPayload = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"localDate":"2026-04-06","pad":"'));
        const chunk = encoder.encode("a".repeat(32 * 1024));
        for (let i = 0; i < 5; i++) {
          controller.enqueue(chunk);
        }
        controller.enqueue(encoder.encode('"}'));
        controller.close();
      },
    });
    const stream413Res = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: streamPayload,
      duplex: "half",
    } as RequestInit);
    expect(stream413Res.status).toBe(413);
    await expect(stream413Res.json()).resolves.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });

    // Future date snapshot & future workout timestamp -> 400 FUTURE_DATE_NOT_ALLOWED
    const futureSnap = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${syncToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_healthkit",
        localDate: "2026-04-12",
        steps: 5000,
      }),
    });
    expect(futureSnap.status).toBe(400);
    await expect(futureSnap.json()).resolves.toMatchObject({ code: "FUTURE_DATE_NOT_ALLOWED" });

    const futureWorkout = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${syncToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_healthkit",
        workouts: [
          {
            externalId: "w-fut",
            type: "run",
            startedAt: "2026-04-12T12:00:00Z",
            durationSec: 1200,
          },
        ],
      }),
    });
    expect(futureWorkout.status).toBe(400);
    await expect(futureWorkout.json()).resolves.toMatchObject({ code: "FUTURE_DATE_NOT_ALLOWED" });

    // Invalid query params on GET /api/me/metrics -> 400
    const badTz = await fetch(`${baseUrl}/api/me/metrics?timeZone=Invalid/Zone`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(badTz.status).toBe(400);

    const badWeek = await fetch(`${baseUrl}/api/me/metrics?weekStart=2026-02-30`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(badWeek.status).toBe(400);
  });

  it("always isolates simulator ingest from scoring in GET /api/me/metrics", async () => {
    const { baseUrl } = await startTestServer("2026-04-08T14:00:00.000Z");

    const simIngest = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "simulator",
        localDate: "2026-04-06",
        steps: 12000,
        sleepMinutes: 460,
        zone2Minutes: 40,
        activeMinutes: 45,
      }),
    });
    expect(simIngest.status).toBe(200);
    await expect(simIngest.json()).resolves.toMatchObject({ provenance: "simulator" });

    const realMetrics = await fetch(`${baseUrl}/api/me/metrics?weekStart=2026-04-06&timeZone=UTC`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const realJson = (await realMetrics.json()) as {
      snapshots: unknown[];
      breakdown: { ownTotalPoints: number };
    };
    expect(realJson.snapshots).toHaveLength(0);
    expect(realJson.breakdown.ownTotalPoints).toBe(0);
  });

  it("blocks cross-week workout externalId overwrites across finalized windows and purges all user collections safely on DELETE /api/me/data", async () => {
    const { store, baseUrl, setNow } = await startTestServer("2026-04-12T14:00:00.000Z");

    const weeks = buildSeasonWeeks({
      seasonStartDate: "2026-04-06",
      totalWeeks: 2,
      timeZone: "UTC",
      statCorrectionHours: 24,
    });
    store.setUserWeekWindows("u-alice", weeks);

    const tok1Res = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "Watch Active" }),
    });
    const { token: activeToken } = (await tok1Res.json()) as { token: string };
    const tok2Res = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "Watch Old" }),
    });
    const { tokenId: revokedTokenId } = (await tok2Res.json()) as { tokenId: string };
    await fetch(`${baseUrl}/api/tokens/ingest/${revokedTokenId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });

    // Store two real apple_healthkit watch snapshots and one workout
    const autoIngestRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${activeToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_healthkit",
        days: [
          { localDate: "2026-04-07", steps: 9800, sleepMinutes: 440 },
          { localDate: "2026-04-09", steps: 10200, sleepMinutes: 455 },
        ],
        workouts: [
          {
            externalId: "hk-w1-run",
            type: "run",
            startedAt: "2026-04-08T12:00:00.000Z",
            durationSec: 1800,
          },
        ],
      }),
    });
    expect(autoIngestRes.status).toBe(200);

    // Simulator snapshot on a newer date (2026-04-13) is ignored by real watch counters
    const simIngestRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "simulator",
        localDate: "2026-04-13",
        steps: 15000,
      }),
    });
    expect(simIngestRes.status).toBe(200);

    store.seedLegacyRecord("oauthConnections", "u-alice_strava", {
      userId: "u-alice",
      provider: "strava",
    });
    store.seedLegacyRecord("oauthConnections", "u-alice_fitbit", {
      userId: "u-alice",
      provider: "fitbit",
    });
    store.seedLegacyRecord("oauthStateNonces", "alice-nonce-12345678", { userId: "u-alice" });

    // Seed full Bob footprint across ALL 5 collections so peer isolation is strictly verified
    const bobTokRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ label: "Bob Watch" }),
    });
    const { token: bobToken } = (await bobTokRes.json()) as { token: string };
    await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${bobToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_healthkit",
        localDate: "2026-04-07",
        steps: 7700,
        workouts: [
          {
            externalId: "bob-w1",
            type: "run",
            startedAt: "2026-04-07T12:00:00.000Z",
            durationSec: 1800,
          },
        ],
      }),
    });
    store.seedLegacyRecord("oauthConnections", "u-bob_strava", {
      userId: "u-bob",
      provider: "strava",
    });
    store.seedLegacyRecord("oauthStateNonces", "bob-nonce-12345678", { userId: "u-bob" });

    // In FINAL window (2026-04-14T00:05Z), moving Week 1 hk-w1-run into Week 2 is blocked (409 FINALIZED_WEEK_LOCKED)
    setNow("2026-04-14T00:05:00.000Z");
    const watchCrossWeekShift = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${activeToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_healthkit",
        workouts: [
          {
            externalId: "hk-w1-run",
            type: "run",
            startedAt: "2026-04-13T12:00:00.000Z",
            durationSec: 1800,
          },
        ],
      }),
    });
    expect(watchCrossWeekShift.status).toBe(409);
    await expect(watchCrossWeekShift.json()).resolves.toMatchObject({
      code: "FINALIZED_WEEK_LOCKED",
    });

    // ff_sync_ token cannot delete user account data; missing confirm returns 400
    expect(
      (
        await fetch(`${baseUrl}/api/me/data`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${activeToken}`, "content-type": "application/json" },
          body: JSON.stringify({ confirm: "DELETE_MY_DATA" }),
        })
      ).status,
    ).toBe(403);

    const missingConfirm = await fetch(`${baseUrl}/api/me/data`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ confirm: "nope" }),
    });
    expect(missingConfirm.status).toBe(400);
    await expect(missingConfirm.json()).resolves.toMatchObject({ code: "CONFIRMATION_REQUIRED" });

    // Purge Alice across ALL 5 collections; verify activeToken returns 401 and Bob is 100% untouched!
    const purgeRes = await fetch(`${baseUrl}/api/me/data`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ confirm: "DELETE_MY_DATA" }),
    });
    expect(purgeRes.status).toBe(200);
    await expect(purgeRes.json()).resolves.toMatchObject({
      ok: true,
      deleted: {
        snapshotsDeleted: 3,
        workoutsDeleted: 1,
        tokensDeleted: 2,
        legacyOAuthRecordsDeleted: 3,
      },
    });
    expect(await store.listUserSnapshots("u-alice")).toHaveLength(0);
    expect(await store.listUserWorkouts("u-alice")).toHaveLength(0);
    expect(await store.listIngestTokens("u-alice")).toHaveLength(0);
    expect(
      store.listLegacyRecords("oauthConnections").filter((r) => r.userId === "u-alice"),
    ).toHaveLength(0);
    expect(
      (
        await fetch(`${baseUrl}/api/ingest/metrics`, {
          method: "POST",
          headers: { authorization: `Bearer ${activeToken}`, "content-type": "application/json" },
          body: JSON.stringify({ source: "apple_healthkit", localDate: "2026-04-13", steps: 100 }),
        })
      ).status,
    ).toBe(401);

    // Bob remains intact across every collection
    expect(await store.listUserSnapshots("u-bob")).toHaveLength(1);
    expect(await store.listUserWorkouts("u-bob")).toHaveLength(1);
    expect(await store.listIngestTokens("u-bob")).toHaveLength(1);
    expect(
      store.listLegacyRecords("oauthConnections").filter((r) => r.userId === "u-bob"),
    ).toHaveLength(1);
    expect(store.listLegacyRecords("oauthStateNonces")).toEqual([{ userId: "u-bob" }]);
  });

  it("enforces wearable-only 403 for native sources under JWT, ingests watch provenance under ff_sync_, skips finalized locked dates on rolling sync, and caps/rotates tokens at 10", async () => {
    const store = new InMemoryAppStore();
    store.setUserWeekWindows(
      "u-alice",
      buildSeasonWeeks({
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        timeZone: "UTC",
        statCorrectionHours: 24,
      }),
    );
    const server = createAppServer({
      store,
      authVerifier: fakeAuthVerifier,
      now: () => new Date("2026-04-20T12:00:00.000Z"), // Week 3; Week 1 (2026-04-06..12) is finalized!
    });
    servers.push(server);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Expected TCP address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Firebase JWT attempting to spoof apple_healthkit or health_connect MUST get 403 FORBIDDEN_SOURCE
    for (const source of ["apple_healthkit", "health_connect"]) {
      const spoofRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ source, localDate: "2026-04-20", steps: 10000 }),
      });
      expect(spoofRes.status).toBe(403);
      await expect(spoofRes.json()).resolves.toMatchObject({ code: "FORBIDDEN_SOURCE" });
    }

    // Create 10 active sync tokens; 11th without rotation returns 409 TOKEN_LIMIT_REACHED
    let firstLabelToken = "";
    let firstLabelTokenId = "";
    for (let i = 1; i <= 10; i++) {
      const label = i === 1 ? "iPhone HealthKit" : `Device ${i}`;
      const res = await fetch(`${baseUrl}/api/tokens/ingest`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ label }),
      });
      expect(res.status).toBe(201);
      const data = (await res.json()) as { tokenId: string; token: string };
      if (i === 1) {
        firstLabelTokenId = data.tokenId;
        firstLabelToken = data.token;
      }
    }

    // Bob creates a token with the same label — Alice rotating MUST NOT revoke Bob's token
    const bobTokRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ label: "iPhone HealthKit" }),
    });
    expect(bobTokRes.status).toBe(201);
    const bobTok = ((await bobTokRes.json()) as { token: string }).token;

    const badRotationFlag = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "iPhone HealthKit", replaceExistingWithLabel: "yes" }),
    });
    expect(badRotationFlag.status).toBe(400);

    const eleventh = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "Device 11", replaceExistingWithLabel: true }),
    });
    expect(eleventh.status).toBe(409);
    await expect(eleventh.json()).resolves.toMatchObject({ code: "TOKEN_LIMIT_REACHED" });

    // Rotation with replaceExistingWithLabel succeeds even at 10 active tokens and revokes the old matching label
    const rotated = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "iPhone HealthKit", replaceExistingWithLabel: true }),
    });
    expect(rotated.status).toBe(201);
    const rotatedData = (await rotated.json()) as {
      token: string;
      rotatedTokenIds?: string[];
    };
    expect(rotatedData.rotatedTokenIds).toEqual([firstLabelTokenId]);
    const syncToken = rotatedData.token;
    expect(syncToken).not.toBe(firstLabelToken);

    // Old rotated token MUST be revoked (401), active count remains 10, and Bob's same-label token stays valid (200)
    const oldTokenUse = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${firstLabelToken}`, "content-type": "application/json" },
      body: JSON.stringify({ source: "apple_healthkit", localDate: "2026-04-20", steps: 100 }),
    });
    expect(oldTokenUse.status).toBe(401);
    const listTokensRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const listTokensData = (await listTokensRes.json()) as {
      tokens: Array<{ tokenId: string; revokedAt: string | null }>;
    };
    expect(listTokensData.tokens.filter((t) => t.revokedAt === null)).toHaveLength(10);
    expect(listTokensData.tokens.find((t) => t.tokenId === firstLabelTokenId)?.revokedAt).not.toBe(
      null,
    );
    const bobTokenUse = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${bobTok}`, "content-type": "application/json" },
      body: JSON.stringify({ source: "apple_healthkit", localDate: "2026-04-20", steps: 100 }),
    });
    expect(bobTokenUse.status).toBe(200);

    // Seed an existing workout in finalized Week 1 (2026-04-06) using store directly
    await store.upsertWorkout({
      idempotencyKey: buildWorkoutKey("u-alice", "apple_healthkit", "wk-locked-move"),
      externalId: "wk-locked-move",
      userId: "u-alice",
      source: "apple_healthkit",
      type: "run",
      startedAt: "2026-04-06T12:00:00.000Z",
      durationSec: 1800,
      provenance: "watch",
    });

    // Automated ingest_token rolling sync spans finalized Week 1 (2026-04-06) AND live Week 3 (2026-04-20)
    // Plus tries to relocate "wk-locked-move" from locked Week 1 into live Week 3 -> MUST skip locked items, save live items!
    const rollingRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${syncToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        source: "apple_healthkit",
        days: [
          { localDate: "2026-04-06", steps: 15000 }, // locked Week 1 -> skip
          { localDate: "2026-04-20", steps: 10500, sleepMinutes: 450, activeMinutes: 40 }, // live -> upsert
        ],
        workouts: [
          {
            externalId: "wk-locked-move",
            type: "run",
            startedAt: "2026-04-20T09:00:00.000Z", // tries to move existing locked Week 1 workout -> skip!
            durationSec: 1800,
          },
          {
            externalId: "wk-live-1",
            type: "run",
            startedAt: "2026-04-20T10:00:00.000Z", // live -> upsert
            durationSec: 2100,
          },
        ],
      }),
    });
    expect(rollingRes.status).toBe(200);
    await expect(rollingRes.json()).resolves.toMatchObject({
      ok: true,
      source: "apple_healthkit",
      provenance: "watch",
      snapshotsUpserted: 1,
      workoutsUpserted: 1,
      skippedLockedCount: 2,
    });

    // Verify persisted store state excluded locked 2026-04-06 and saved 2026-04-20 + wk-live-1 with watch provenance
    const persistedSnapshots = await store.listUserSnapshots("u-alice");
    expect(persistedSnapshots.some((s) => s.localDate === "2026-04-06")).toBe(false);
    expect(
      persistedSnapshots.find(
        (s) => s.localDate === "2026-04-20" && s.source === "apple_healthkit",
      ),
    ).toMatchObject({ steps: 10500, provenance: "watch" });

    // Also verify health_connect accepts watch provenance under ingest_token
    const hcRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${syncToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        source: "health_connect",
        localDate: "2026-04-20",
        steps: 9800,
      }),
    });
    expect(hcRes.status).toBe(200);
    await expect(hcRes.json()).resolves.toMatchObject({
      ok: true,
      source: "health_connect",
      provenance: "watch",
      snapshotsUpserted: 1,
    });

    // Manual/JWT write returns 403 MANUAL_LOGGING_DISABLED even across locked Week 1 + live Week 3
    const manualLockedRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        days: [
          { localDate: "2026-04-06", steps: 10000 },
          { localDate: "2026-04-20", steps: 10000 },
        ],
      }),
    });
    expect(manualLockedRes.status).toBe(403);
    await expect(manualLockedRes.json()).resolves.toMatchObject({
      code: "MANUAL_LOGGING_DISABLED",
    });

    // Verify existing locked workout stayed untouched in Week 1 and live workout was saved
    const storedWorkouts = await store.listUserWorkouts("u-alice");
    const lockedWk = storedWorkouts.find((w) => w.externalId === "wk-locked-move");
    expect(lockedWk?.startedAt).toBe("2026-04-06T12:00:00.000Z");
    expect(storedWorkouts.some((w) => w.externalId === "wk-live-1")).toBe(true);
  });

  it("reports GET /api/me/sync-status across not_connected, simulator, token_only_no_data, WHOOP 0-step day, workout-only pull, and purge", async () => {
    const { store, baseUrl } = await startTestServer("2026-04-21T12:00:00.000Z");

    // 1. Fresh user -> not_connected with checkedAt from server clock
    const initialRes = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(initialRes.status).toBe(200);
    await expect(initialRes.json()).resolves.toEqual({
      checkedAt: "2026-04-21T12:00:00.000Z",
      status: "not_connected",
      verified: false,
      activeSource: null,
      activeDeviceLabel: null,
      lastDeviceSyncAt: null,
      watchSnapshotCount: 0,
      watchWorkoutCount: 0,
      latestPull: null,
      methods: [],
      connectedProviders: [],
      verifiedTokenCount: 0,
      realSnapshotCount: 0,
      latestSnapshotDate: null,
      latestProvenance: null,
      verifiedAt: null,
    });

    // 2. Simulator-only snapshot does NOT verify a user
    const simRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "simulator",
        localDate: "2026-04-21",
        steps: 9000,
      }),
    });
    expect(simRes.status).toBe(200);
    const afterSim = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    await expect(afterSim.json()).resolves.toMatchObject({
      status: "not_connected",
      verified: false,
      realSnapshotCount: 0,
      latestPull: null,
    });

    // 3. Legacy manual snapshot & OAuth connection do NOT verify under watch-only policy
    await store.upsertDailySnapshot({
      idempotencyKey: "u-alice|manual|2026-04-20",
      userId: "u-alice",
      source: "manual",
      localDate: "2026-04-20",
      steps: 8500,
      sleepMinutes: 420,
      zone2Minutes: 20,
      activeMinutes: 30,
      workoutCount: 0,
      provenance: "manual",
    });
    store.seedLegacyRecord("oauthConnections", "u-alice_strava", {
      userId: "u-alice",
      provider: "strava",
    });
    const afterLegacy = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    await expect(afterLegacy.json()).resolves.toMatchObject({
      status: "not_connected",
      verified: false,
      connectedProviders: [],
      realSnapshotCount: 0,
      latestPull: null,
    });

    // 4. Token minted with 0 watch samples reports token_only_no_data (verified: false)
    const aliceMint = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "Alice iPhone (WHOOP)" }),
    });
    const { token: aliceToken } = (await aliceMint.json()) as { token: string };
    const afterMintOnly = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    await expect(afterMintOnly.json()).resolves.toMatchObject({
      status: "token_only_no_data",
      verified: false,
      activeDeviceLabel: "Alice iPhone (WHOOP)",
      latestPull: null,
    });

    // 5. WHOOP 0-step day (steps: 0, sleepMinutes: 460, restingHr: 51, activeMinutes: 45, workoutCount: 1) verifies cleanly!
    const whoopRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${aliceToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_healthkit",
        localDate: "2026-04-21",
        steps: 0,
        sleepMinutes: 460,
        zone2Minutes: 22,
        activeMinutes: 45,
        workoutCount: 1,
        restingHr: 51,
      }),
    });
    expect(whoopRes.status).toBe(200);
    const afterWhoop = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    await expect(afterWhoop.json()).resolves.toMatchObject({
      checkedAt: "2026-04-21T12:00:00.000Z",
      status: "verified",
      verified: true,
      activeSource: "apple_healthkit",
      activeDeviceLabel: "Alice iPhone (WHOOP)",
      lastDeviceSyncAt: "2026-04-21T12:00:00.000Z",
      watchSnapshotCount: 1,
      watchWorkoutCount: 0,
      latestPull: {
        localDate: "2026-04-21",
        source: "apple_healthkit",
        steps: 0,
        sleepMinutes: 460,
        zone2Minutes: 22,
        activeMinutes: 45,
        workoutCount: 1,
        restingHr: 51,
        vo2Max: null,
      },
      methods: ["watch_token", "snapshot"],
      connectedProviders: [],
      verifiedTokenCount: 1,
      realSnapshotCount: 1,
      latestSnapshotDate: "2026-04-21",
      latestProvenance: "watch",
      verifiedAt: "2026-04-21T12:00:00.000Z",
    });

    // 6. Workout-only pull (0 snapshots, 2 health_connect workouts on same UTC day) verifies with synthesized latestPull
    const bobMint = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ label: "Bob Pixel Watch" }),
    });
    const { token: bobToken, tokenId: bobTokenId } = (await bobMint.json()) as {
      token: string;
      tokenId: string;
    };
    const bobWorkoutOnly = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${bobToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        source: "health_connect",
        workouts: [
          {
            externalId: "hc-old-0",
            type: "run",
            startedAt: "2026-04-19T07:00:00.000Z",
            durationSec: 2400,
          },
          {
            externalId: "hc-run-1",
            type: "run",
            startedAt: "2026-04-21T07:00:00.000Z",
            durationSec: 1800,
          },
          {
            externalId: "hc-walk-2",
            type: "walk",
            startedAt: "2026-04-21T11:00:00.000Z",
            durationSec: 930,
          },
        ],
      }),
    });
    expect(bobWorkoutOnly.status).toBe(200);
    const bobStatus = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-bob" },
    });
    await expect(bobStatus.json()).resolves.toMatchObject({
      status: "verified",
      verified: true,
      activeSource: "health_connect",
      watchSnapshotCount: 0,
      watchWorkoutCount: 3,
      latestPull: {
        localDate: "2026-04-21",
        source: "health_connect",
        steps: 0,
        sleepMinutes: 0,
        zone2Minutes: 0,
        activeMinutes: 46, // Math.round((1800 + 930) / 60), excluding older 2026-04-19 workout
        workoutCount: 2,
        restingHr: null,
        vo2Max: null,
      },
      latestProvenance: "watch",
    });

    // Revoking a token that already pulled watch data keeps verified=true while dropping verifiedTokenCount to 0
    const bobRevoke = await fetch(`${baseUrl}/api/tokens/ingest/${bobTokenId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-bob" },
    });
    expect(bobRevoke.status).toBe(200);
    const bobAfterRevoke = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-bob" },
    });
    await expect(bobAfterRevoke.json()).resolves.toMatchObject({
      status: "verified",
      verified: true,
      verifiedTokenCount: 0,
      watchWorkoutCount: 3,
    });

    // 7. Purging all user data resets verified back to not_connected / false
    const purgeRes = await fetch(`${baseUrl}/api/me/data`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ confirm: "DELETE_MY_DATA" }),
    });
    expect(purgeRes.status).toBe(200);
    const afterPurge = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    await expect(afterPurge.json()).resolves.toMatchObject({
      status: "not_connected",
      verified: false,
      methods: [],
      realSnapshotCount: 0,
      watchSnapshotCount: 0,
      watchWorkoutCount: 0,
      latestPull: null,
    });
  });
});
