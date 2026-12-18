import type { AddressInfo } from "node:net";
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

  it("enforces finalized week locks only after statCorrectionEndsAtUtc (live & correcting still allowed; snapshot & workout-only blocked in final)", async () => {
    const { store, baseUrl, setNow } = await startTestServer("2026-04-08T14:00:00.000Z");
    const weeks = buildSeasonWeeks({
      seasonStartDate: "2026-04-06",
      totalWeeks: 1,
      timeZone: "UTC",
      statCorrectionHours: 24,
    });
    store.setUserWeekWindows("u-alice", weeks);

    // During LIVE window -> allowed
    const liveRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-06", steps: 9000 }),
    });
    expect(liveRes.status).toBe(200);

    // During CORRECTING window (2026-04-13T12:00Z < 2026-04-14T00:00Z) -> workout-only & snapshot allowed!
    setNow("2026-04-13T12:00:00.000Z");
    const correctingWorkout = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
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
    expect(correctingWorkout.status).toBe(200);

    // After statCorrectionEndsAtUtc (FINAL window) -> BOTH snapshot and workout-only rejected with 409!
    setNow("2026-04-14T00:01:00.000Z");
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

    // Non-string source & unsupported source -> 400; oauth -> 403; forged field -> 400
    const numSource = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ source: 123, localDate: "2026-04-06", steps: 9000 }),
    });
    expect(numSource.status).toBe(400);

    const unsupportedSource = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ source: "fitbit", localDate: "2026-04-06", steps: 9000 }),
    });
    expect(unsupportedSource.status).toBe(400);

    const oauthAttempt = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ source: "oauth", localDate: "2026-04-06", steps: 9000 }),
    });
    expect(oauthAttempt.status).toBe(403);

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

    const shortcutClear = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "apple_shortcut",
        localDate: "2026-04-06",
        steps: 8000,
        clearManualWorkoutDates: ["2026-04-06"],
      }),
    });
    expect(shortcutClear.status).toBe(400);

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
});
