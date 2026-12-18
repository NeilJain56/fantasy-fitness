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
        "x-forwarded-proto": "https, http",
      },
      body: JSON.stringify({ label: "My Ultra 2 Watch" }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      tokenId: string;
      token: string;
      label: string;
      shortcutGuide: { endpoint: string };
    };
    expect(created.token).toMatch(/^ff_sync_/);
    expect(created.label).toBe("My Ultra 2 Watch");
    expect(created.shortcutGuide.endpoint).toMatch(/^https:\/\//);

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

  it("supports idempotent upsert updates, shortcut > manual precedence, and lastUsedAt updates", async () => {
    const { baseUrl } = await startTestServer("2026-04-08T14:00:00.000Z");

    const tokenRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    const { token } = (await tokenRes.json()) as { token: string };

    // 1. User logs inflated manual entry for 2026-04-06 (20k steps -> 13 pts)
    await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        localDate: "2026-04-06",
        steps: 20000,
        sleepMinutes: 450,
        zone2Minutes: 20,
        activeMinutes: 40,
      }),
    });

    // 2. Shortcut syncs 8k steps (8 pts) + short 10-min workout (no bonus yet)
    const sync1 = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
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
    expect(metrics.snapshots).toHaveLength(2); // 1 manual + 1 upserted shortcut row
    expect(metrics.workouts).toHaveLength(1);
    expect(metrics.breakdown.categories.steps).toBe(10);
    expect(metrics.breakdown.categories.activeMinutes).toBe(13);
    expect(metrics.breakdown.ownTotalPoints).toBe(32.5);
  });

  it("locks manual edits at Sunday night (MANUAL_WINDOW_CLOSED) while keeping automated wearable sync open until statCorrectionEndsAtUtc (FINALIZED_WEEK_LOCKED)", async () => {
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

    // During LIVE window -> manual allowed
    const liveRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-06", steps: 9000 }),
    });
    expect(liveRes.status).toBe(200);

    // During CORRECTING window (2026-04-13T12:00Z < 2026-04-14T00:00Z):
    // manual edits/workouts are blocked with 409 MANUAL_WINDOW_CLOSED, while ff_sync_ shortcut succeeds!
    setNow("2026-04-13T12:00:00.000Z");
    const correctingManualWorkout = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        workouts: [
          {
            externalId: "manual-late-sun",
            type: "run",
            startedAt: "2026-04-12T20:00:00.000Z",
            durationSec: 1500,
          },
        ],
      }),
    });
    expect(correctingManualWorkout.status).toBe(409);
    await expect(correctingManualWorkout.json()).resolves.toMatchObject({
      code: "MANUAL_WINDOW_CLOSED",
    });

    const correctingAutomatedWorkout = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${syncToken}`, "content-type": "application/json" },
      body: JSON.stringify({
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

    // After statCorrectionEndsAtUtc (FINAL window) -> BOTH manual and automated rejected with 409 FINALIZED_WEEK_LOCKED!
    setNow("2026-04-14T00:01:00.000Z");
    const lockedAutomated = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${syncToken}`, "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-06", steps: 12000 }),
    });
    expect(lockedAutomated.status).toBe(409);
    await expect(lockedAutomated.json()).resolves.toMatchObject({ code: "FINALIZED_WEEK_LOCKED" });
    const lockedSnapshot = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-06", steps: 12000 }),
    });
    expect(lockedSnapshot.status).toBe(409);
    await expect(lockedSnapshot.json()).resolves.toMatchObject({ code: "FINALIZED_WEEK_LOCKED" });

    const lockedWorkoutOnly = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        workouts: [
          {
            externalId: "hk-backdated",
            type: "run",
            startedAt: "2026-04-08T15:00:00.000Z",
            durationSec: 1500,
          },
        ],
      }),
    });
    expect(lockedWorkoutOnly.status).toBe(409);
    await expect(lockedWorkoutOnly.json()).resolves.toMatchObject({
      code: "FINALIZED_WEEK_LOCKED",
    });
  });

  it("rejects bad JSON, empty/non-object payloads, non-string/unsupported sources, forged scores, future dates/workouts, streaming 413, and bad metrics query params", async () => {
    const { baseUrl } = await startTestServer("2026-04-08T14:00:00.000Z");

    // Empty, malformed, array, null, and {} bodies -> 400
    for (const [rawBody, expectedCode] of [
      ["", "INVALID_JSON"],
      ["{broken", "INVALID_JSON"],
      ["[]", "INVALID_PAYLOAD"],
      ["null", "INVALID_PAYLOAD"],
      ["{}", "INVALID_PAYLOAD"],
    ] as const) {
      const badJsonRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: rawBody,
      });
      expect(badJsonRes.status).toBe(400);
      await expect(badJsonRes.json()).resolves.toMatchObject({ code: expectedCode });
    }

    // Non-string source & unsupported source -> 400; browser wearable spoof / oauth -> 403; forged field -> 400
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

    for (const spoofedSource of [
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

    const browserHaeAttempt = await fetch(`${baseUrl}/api/ingest/health-auto-export`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ data: { metrics: [] } }),
    });
    expect(browserHaeAttempt.status).toBe(403);

    const forgedRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-06", steps: 9000, fantasyPoints: 999 }),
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
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-12", steps: 5000 }),
    });
    expect(futureSnap.status).toBe(400);
    await expect(futureSnap.json()).resolves.toMatchObject({ code: "FUTURE_DATE_NOT_ALLOWED" });

    const futureWorkout = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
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

  it("isolates simulator ingest from non-demo scoring in GET /api/me/metrics", async () => {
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

    const realMetrics = await fetch(
      `${baseUrl}/api/me/metrics?weekStart=2026-04-06&timeZone=UTC&isDemo=false`,
      { headers: { authorization: "Bearer tok-alice" } },
    );
    const realJson = (await realMetrics.json()) as {
      snapshots: unknown[];
      breakdown: { ownTotalPoints: number };
    };
    expect(realJson.snapshots).toHaveLength(0);
    expect(realJson.breakdown.ownTotalPoints).toBe(0);

    const demoMetrics = await fetch(
      `${baseUrl}/api/me/metrics?weekStart=2026-04-06&timeZone=UTC&isDemo=true`,
      { headers: { authorization: "Bearer tok-alice" } },
    );
    const demoJson = (await demoMetrics.json()) as {
      snapshots: unknown[];
      breakdown: { ownTotalPoints: number };
    };
    expect(demoJson.snapshots).toHaveLength(1);
    expect(demoJson.breakdown.ownTotalPoints).toBeGreaterThan(0);
  });

  it("supports Health Auto Export ingest (512 KiB limit vs 128 KiB metrics cap), shortcut > manual provenance over CSV imports, test-sync check, and finalized clearManualWorkoutDates", async () => {
    const { store, baseUrl, setNow } = await startTestServer("2026-04-08T14:00:00.000Z");

    const tokenRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(tokenRes.status).toBe(201);
    const tokenData = (await tokenRes.json()) as {
      tokenId: string;
      token: string;
      healthAutoExportGuide: { endpoint: string };
    };
    expect(tokenData.healthAutoExportGuide.endpoint).toMatch(/\/api\/ingest\/health-auto-export$/);

    // 1. POST /api/ingest/test updates lastUsedAt immediately while writing ZERO fake metrics
    const testPing = await fetch(`${baseUrl}/api/ingest/test`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokenData.token}` },
    });
    expect(testPing.status).toBe(200);
    await expect(testPing.json()).resolves.toMatchObject({
      ok: true,
      authKind: "ingest_token",
      userId: "u-alice",
      tokenId: tokenData.tokenId,
      verifiedAt: "2026-04-08T14:00:00.000Z",
    });

    const tokensAfterTestRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const tokensAfterTest = (await tokensAfterTestRes.json()) as {
      tokens: { lastUsedAt: string | null }[];
    };
    expect(tokensAfterTest.tokens[0]?.lastUsedAt).toBe("2026-04-08T14:00:00.000Z");
    expect(await store.listUserSnapshots("u-alice")).toHaveLength(0);
    expect(await store.listUserWorkouts("u-alice")).toHaveLength(0);

    // 2. Health Auto Export v2 JSON over 128 KiB succeeds within 512 KiB limit and rejects non-HAE/bad payloads
    const badHaeSource = await fetch(`${baseUrl}/api/ingest/health-auto-export`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokenData.token}`, "content-type": "application/json" },
      body: JSON.stringify({ source: "manual", data: { metrics: [] } }),
    });
    expect(badHaeSource.status).toBe(403);

    const userBadHaeSource = await fetch(`${baseUrl}/api/ingest/health-auto-export`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ source: "manual", data: { metrics: [] } }),
    });
    expect(userBadHaeSource.status).toBe(400);

    const invalidHaePayload = await fetch(`${baseUrl}/api/ingest/health-auto-export`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokenData.token}`, "content-type": "application/json" },
      body: JSON.stringify({ data: { metrics: [] } }),
    });
    expect(invalidHaePayload.status).toBe(400);

    const fillerSamples = Array.from({ length: 1200 }, (_, i) => ({
      date: "2026-04-06 08:00:00 +0000",
      qty: i === 0 ? 10500 : 0,
      source: "x".repeat(90),
    }));
    const haePayload = {
      data: {
        metrics: [
          { name: "step_count", units: "count", data: fillerSamples },
          {
            name: "sleep_analysis",
            units: "hr",
            data: [{ date: "2026-04-06 07:00:00 +0000", totalSleep: 7.5 }],
          },
        ],
        workouts: [
          {
            name: "Trail Run",
            start: "2026-04-06 12:00:00 +0000",
            duration: 1800,
          },
        ],
      },
    };
    expect(JSON.stringify(haePayload).length).toBeGreaterThan(130 * 1024);

    const haeRes = await fetch(`${baseUrl}/api/ingest/health-auto-export`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokenData.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(haePayload),
    });
    expect(haeRes.status).toBe(200);
    await expect(haeRes.json()).resolves.toMatchObject({
      ok: true,
      source: "health_auto_export",
      provenance: "shortcut",
      snapshotsUpserted: 1,
      workoutsUpserted: 1,
    });

    // Health Auto Export payload > 512 KiB returns 413
    const hugeHae = await fetch(`${baseUrl}/api/ingest/health-auto-export`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokenData.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ data: { metrics: [], pad: "x".repeat(520 * 1024) } }),
    });
    expect(hugeHae.status).toBe(413);

    // Subsequent inflated manual CSV/log for 2026-04-06 cannot overwrite Health Auto Export shortcut steps!
    const manualRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        localDate: "2026-04-06",
        steps: 30000,
        workouts: [
          {
            externalId: "manual-2026-04-06",
            type: "Manual Activity",
            startedAt: "2026-04-06T12:00:00.000Z",
            durationSec: 1800,
          },
        ],
      }),
    });
    expect(manualRes.status).toBe(200);

    // Mismatched manual-YYYY-MM-DD externalId pointing to a later date than startedAt is rejected (400)
    const mismatchedExternalId = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        workouts: [
          {
            externalId: "manual-2026-04-20",
            type: "Manual Activity",
            startedAt: "2026-04-06T12:00:00.000Z",
            durationSec: 1800,
          },
        ],
      }),
    });
    expect(mismatchedExternalId.status).toBe(400);

    // Personal sync token & non-manual sources are blocked from clearManualWorkoutDates; clear-only checks bad/forged payloads
    const tokenClear = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokenData.token}`, "content-type": "application/json" },
      body: JSON.stringify({ clearManualWorkoutDates: ["2026-04-06"] }),
    });
    expect(tokenClear.status).toBe(403);

    const shortcutClearAttempt = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_shortcut",
        localDate: "2026-04-06",
        steps: 8000,
        clearManualWorkoutDates: ["2026-04-06"],
      }),
    });
    expect(shortcutClearAttempt.status).toBe(403);

    const simulatorClear = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "simulator",
        localDate: "2026-04-06",
        steps: 8000,
        clearManualWorkoutDates: ["2026-04-06"],
      }),
    });
    expect(simulatorClear.status).toBe(400);

    const clearForged = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ clearManualWorkoutDates: ["2026-04-07"], fantasyPoints: 500 }),
    });
    expect(clearForged.status).toBe(400);

    const badClearDate = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ clearManualWorkoutDates: ["2026-02-30"] }),
    });
    expect(badClearDate.status).toBe(400);

    // Also add standalone manual day 2026-04-07 with manual workout, then clear via clear-only payload
    await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        localDate: "2026-04-07",
        steps: 6000,
        workouts: [
          {
            externalId: "manual-2026-04-07",
            type: "Manual Activity",
            startedAt: "2026-04-07T12:00:00.000Z",
            durationSec: 2400,
          },
        ],
      }),
    });

    const clearOnlyRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        clearManualWorkoutDates: ["2026-04-07"],
      }),
    });
    expect(clearOnlyRes.status).toBe(200);
    await expect(clearOnlyRes.json()).resolves.toMatchObject({ workoutsDeleted: 1 });

    const metricsAfterClear = await fetch(
      `${baseUrl}/api/me/metrics?weekStart=2026-04-06&timeZone=UTC`,
      { headers: { authorization: "Bearer tok-alice" } },
    );
    const metricsJson = (await metricsAfterClear.json()) as {
      workouts: { externalId: string }[];
      breakdown: { categories: { steps: number } };
    };
    expect(metricsJson.breakdown.categories.steps).toBe(16.25);
    expect(metricsJson.workouts.some((w) => w.externalId === "manual-2026-04-07")).toBe(false);

    // Finalized week lock rejects clearManualWorkoutDates AND preserves manual-2026-04-06 intact
    store.setUserWeekWindows(
      "u-alice",
      buildSeasonWeeks({
        seasonStartDate: "2026-04-06",
        totalWeeks: 1,
        timeZone: "UTC",
        statCorrectionHours: 24,
      }),
    );
    // Seed a workout scored in finalized Week 1 whose externalId looks like a future Week 2 date
    const { buildWorkoutKey } = await import("@fantasy-fitness/connectors");
    const legacyMismatchKey = buildWorkoutKey("u-alice", "manual", "manual-2026-04-15");
    await store.upsertWorkout({
      idempotencyKey: legacyMismatchKey,
      userId: "u-alice",
      source: "manual",
      externalId: "manual-2026-04-15",
      type: "Manual Activity",
      startedAt: "2026-04-08T12:00:00.000Z",
      durationSec: 1800,
      provenance: "manual",
    });

    setNow("2026-04-14T01:00:00.000Z");
    const lockedClear = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        clearManualWorkoutDates: ["2026-04-06"],
      }),
    });
    expect(lockedClear.status).toBe(409);
    await expect(lockedClear.json()).resolves.toMatchObject({ code: "FINALIZED_WEEK_LOCKED" });
    expect(
      (await store.listUserWorkouts("u-alice")).some((w) => w.externalId === "manual-2026-04-06"),
    ).toBe(true);

    // Clearing the spoofed externalId manual-2026-04-15 is ALSO blocked (409) because stored startedAt is in finalized Week 1!
    const lockedStoredTimestampClear = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        clearManualWorkoutDates: ["2026-04-15"],
      }),
    });
    expect(lockedStoredTimestampClear.status).toBe(409);
    await expect(lockedStoredTimestampClear.json()).resolves.toMatchObject({
      code: "FINALIZED_WEEK_LOCKED",
    });
    expect(
      (await store.listUserWorkouts("u-alice")).some((w) => w.externalId === "manual-2026-04-15"),
    ).toBe(true);

    // Revoking token causes POST /api/ingest/test to return 401
    await fetch(`${baseUrl}/api/tokens/ingest/${tokenData.tokenId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });
    const revokedPing = await fetch(`${baseUrl}/api/ingest/test`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokenData.token}` },
    });
    expect(revokedPing.status).toBe(401);
  });

  it("blocks cross-week workout externalId overwrites across closed/finalized windows, returns connected diagnostics on /api/ingest/test, and purges all user collections safely on DELETE /api/me/data", async () => {
    const { store, baseUrl, setNow } = await startTestServer("2026-04-12T14:00:00.000Z");

    const weeks = buildSeasonWeeks({
      seasonStartDate: "2026-04-06",
      totalWeeks: 2,
      timeZone: "UTC",
      statCorrectionHours: 24,
    });
    store.setUserWeekWindows("u-alice", weeks);

    // Mint 2 sync tokens and revoke the second one -> activeSyncTokens must count ONLY 1!
    const tok1Res = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "Watch Active" }),
    });
    const { token: activeToken } = (await tok1Res.json()) as { token: string };

    const tok2Res = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "Watch Revoked" }),
    });
    const { tokenId: revokedTokenId } = (await tok2Res.json()) as { tokenId: string };
    await fetch(`${baseUrl}/api/tokens/ingest/${revokedTokenId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });

    // Store two real shortcut snapshots, manual snapshot/workout on 2026-04-12, and OAuth connections
    const autoIngestRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${activeToken}`, "content-type": "application/json" },
      body: JSON.stringify({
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

    const manualIngestRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        localDate: "2026-04-12",
        steps: 8000,
        workouts: [
          {
            externalId: "manual-2026-04-12",
            type: "lift",
            startedAt: "2026-04-12T12:00:00.000Z",
            durationSec: 2100,
          },
        ],
      }),
    });
    expect(manualIngestRes.status).toBe(200);

    // Simulator snapshot on a newer date (2026-04-13) is ignored by real diagnostics counters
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

    await store.upsertOAuthConnection({
      connectionId: "u-alice_strava",
      userId: "u-alice",
      provider: "strava",
      externalAthleteId: "ath-a",
      accessTokenEnc: "v1:enc",
      refreshTokenEnc: "v1:ref",
      expiresAtUtc: "2026-04-15T00:00:00.000Z",
      scopes: ["activity:read_all"],
      connectedAt: "2026-04-08T00:00:00.000Z",
    });
    await store.upsertOAuthConnection({
      connectionId: "u-alice_fitbit",
      userId: "u-alice",
      provider: "fitbit",
      externalAthleteId: "fb-a",
      accessTokenEnc: "v1:enc",
      refreshTokenEnc: "v1:ref",
      expiresAtUtc: "2026-04-15T00:00:00.000Z",
      scopes: ["activity"],
      connectedAt: "2026-04-08T00:00:00.000Z",
    });
    await store.createOAuthStateNonce({
      nonce: "alice-nonce-12345678",
      userId: "u-alice",
      provider: "strava",
      redirectUri: "https://fantasy-fitness.cloud.run/oauth/callback",
      createdAt: "2026-04-08T00:00:00.000Z",
      expiresAt: "2026-04-08T00:10:00.000Z",
    });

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
    await store.upsertOAuthConnection({
      connectionId: "u-bob_strava",
      userId: "u-bob",
      provider: "strava",
      externalAthleteId: "ath-b",
      accessTokenEnc: "v1:enc",
      refreshTokenEnc: "v1:ref",
      expiresAtUtc: "2026-04-15T00:00:00.000Z",
      scopes: ["activity:read_all"],
      connectedAt: "2026-04-08T00:00:00.000Z",
    });
    await store.createOAuthStateNonce({
      nonce: "bob-nonce-12345678",
      userId: "u-bob",
      provider: "strava",
      redirectUri: "https://fantasy-fitness.cloud.run/oauth/callback",
      createdAt: "2026-04-08T00:00:00.000Z",
      expiresAt: "2026-04-08T00:10:00.000Z",
    });

    // Diagnostics return max real snapshot date, activeSyncTokens: 1 (excluding revoked), sorted providers
    const diagRes = await fetch(`${baseUrl}/api/ingest/test`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(diagRes.status).toBe(200);
    await expect(diagRes.json()).resolves.toMatchObject({
      ok: true,
      authKind: "user",
      userId: "u-alice",
      latestSnapshotDate: "2026-04-12",
      recentSnapshotsCount: 3,
      activeSyncTokens: 1,
      connectedProviders: ["fitbit", "strava"],
    });

    // Cross-week workout overwrite exploit check:
    // 1) In CORRECTING window (2026-04-13T12:00Z), moving manual-2026-04-12 into Week 2 (2026-04-13T12:00Z) is blocked (409 MANUAL_WINDOW_CLOSED)!
    setNow("2026-04-13T12:00:00.000Z");
    const manualCrossWeekShift = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        workouts: [
          {
            externalId: "manual-2026-04-12",
            type: "lift",
            startedAt: "2026-04-13T12:00:00.000Z",
            durationSec: 2100,
          },
        ],
      }),
    });
    expect(manualCrossWeekShift.status).toBe(409);
    await expect(manualCrossWeekShift.json()).resolves.toMatchObject({
      code: "MANUAL_WINDOW_CLOSED",
    });

    // 2) In FINAL window (2026-04-14T00:05Z), moving Week 1 hk-w1-run into Week 2 is blocked (409 FINALIZED_WEEK_LOCKED)!
    setNow("2026-04-14T00:05:00.000Z");
    const shortcutCrossWeekShift = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${activeToken}`, "content-type": "application/json" },
      body: JSON.stringify({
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
    expect(shortcutCrossWeekShift.status).toBe(409);
    await expect(shortcutCrossWeekShift.json()).resolves.toMatchObject({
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
        snapshotsDeleted: 4,
        workoutsDeleted: 2,
        tokensDeleted: 2,
        oauthConnectionsDeleted: 2,
        oauthNoncesDeleted: 1,
      },
    });
    expect(await store.listUserSnapshots("u-alice")).toHaveLength(0);
    expect(await store.listUserWorkouts("u-alice")).toHaveLength(0);
    expect(await store.listIngestTokens("u-alice")).toHaveLength(0);
    expect(await store.listOAuthConnections("u-alice")).toHaveLength(0);
    expect(
      (
        await fetch(`${baseUrl}/api/ingest/test`, {
          method: "POST",
          headers: { authorization: `Bearer ${activeToken}` },
        })
      ).status,
    ).toBe(401);

    // Bob remains intact across every collection
    expect(await store.listUserSnapshots("u-bob")).toHaveLength(1);
    expect(await store.listUserWorkouts("u-bob")).toHaveLength(1);
    expect(await store.listIngestTokens("u-bob")).toHaveLength(1);
    expect(await store.listOAuthConnections("u-bob")).toHaveLength(1);
    expect(
      await store.consumeOAuthStateNonce(
        "bob-nonce-12345678",
        "u-bob",
        "strava",
        "2026-04-08T00:05:00.000Z",
      ),
    ).toBe("ok");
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
    const oldTokenTest = await fetch(`${baseUrl}/api/ingest/test`, {
      method: "POST",
      headers: { authorization: `Bearer ${firstLabelToken}` },
    });
    expect(oldTokenTest.status).toBe(401);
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
    const bobTokenTest = await fetch(`${baseUrl}/api/ingest/test`, {
      method: "POST",
      headers: { authorization: `Bearer ${bobTok}` },
    });
    expect(bobTokenTest.status).toBe(200);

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

    // Manual/JWT write touching locked Week 1 + live Week 3 MUST still fail strictly with 409 FINALIZED_WEEK_LOCKED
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
    expect(manualLockedRes.status).toBe(409);
    await expect(manualLockedRes.json()).resolves.toMatchObject({
      code: "FINALIZED_WEEK_LOCKED",
    });

    // Verify existing locked workout stayed untouched in Week 1 and live workout was saved
    const storedWorkouts = await store.listUserWorkouts("u-alice");
    const lockedWk = storedWorkouts.find((w) => w.externalId === "wk-locked-move");
    expect(lockedWk?.startedAt).toBe("2026-04-06T12:00:00.000Z");
    expect(storedWorkouts.some((w) => w.externalId === "wk-live-1")).toBe(true);
  });

  it("reports GET /api/me/sync-status across unverified, simulator, snapshot, watch_token, and purge", async () => {
    const { baseUrl } = await startTestServer("2026-04-21T12:00:00.000Z");

    // 1. Fresh user -> unverified
    const initialRes = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(initialRes.status).toBe(200);
    await expect(initialRes.json()).resolves.toMatchObject({
      verified: false,
      methods: [],
      connectedProviders: [],
      verifiedTokenCount: 0,
      realSnapshotCount: 0,
      latestSnapshotDate: null,
      latestProvenance: null,
      verifiedAt: null,
    });

    // 2. Simulator-only snapshot does NOT verify a user for real leagues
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
      verified: false,
      realSnapshotCount: 0,
    });

    // 3. Real manual snapshot verifies user with method "snapshot"
    const manualRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "manual",
        localDate: "2026-04-21",
        steps: 8500,
      }),
    });
    expect(manualRes.status).toBe(200);
    const afterManual = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    await expect(afterManual.json()).resolves.toMatchObject({
      verified: true,
      methods: ["snapshot"],
      realSnapshotCount: 1,
      latestSnapshotDate: "2026-04-21",
      latestProvenance: "manual",
    });

    // 4. Minting without testing stays unverified; testing unlocks watch_token; revoking resets to false
    const mintRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ label: "Bob Watch" }),
    });
    const minted = (await mintRes.json()) as { token: string; tokenId: string };
    const bobUnused = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-bob" },
    });
    await expect(bobUnused.json()).resolves.toMatchObject({
      verified: false,
      verifiedTokenCount: 0,
    });

    const testRes = await fetch(`${baseUrl}/api/ingest/test`, {
      method: "POST",
      headers: { authorization: `Bearer ${minted.token}` },
    });
    expect(testRes.status).toBe(200);

    const bobStatus = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-bob" },
    });
    await expect(bobStatus.json()).resolves.toMatchObject({
      verified: true,
      methods: ["watch_token"],
      verifiedTokenCount: 1,
    });

    const revokeRes = await fetch(`${baseUrl}/api/tokens/ingest/${minted.tokenId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-bob" },
    });
    expect(revokeRes.status).toBe(200);
    const bobRevoked = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-bob" },
    });
    await expect(bobRevoked.json()).resolves.toMatchObject({
      verified: false,
      methods: [],
      verifiedTokenCount: 0,
    });

    // 5. Purging all user data resets verified back to false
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
      verified: false,
      methods: [],
      realSnapshotCount: 0,
    });
  });
});
