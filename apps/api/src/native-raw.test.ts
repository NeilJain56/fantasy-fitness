import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthVerifier } from "./auth.js";
import { InMemoryAppStore } from "./memory-store.js";
import { parseNativeRawUpload } from "./native-raw.js";
import { createAppServer } from "./server.js";

const fakeAuthVerifier: AuthVerifier = {
  async verifyUserToken(idToken: string) {
    return idToken === "tok-alice" ? { uid: "u-alice", email: "alice@example.com" } : null;
  },
};

/** Heart rate every 60s from start for `minutes`, at `bpm`. */
function heartRate(startIso: string, minutes: number, bpm: number) {
  const startMs = Date.parse(startIso);
  return Array.from({ length: minutes + 1 }, (_, i) => ({
    startDate: new Date(startMs + i * 60_000).toISOString(),
    value: bpm,
    sourceName: "Connect",
  }));
}

describe("POST /api/ingest/native-raw (background sync)", () => {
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
    const server = createAppServer({
      store,
      authVerifier: fakeAuthVerifier,
      now: () => new Date(nowIso),
    });
    servers.push(server);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const tokenRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    const { token } = (await tokenRes.json()) as { token: string };
    return { store, baseUrl, token };
  }

  const upload = (overrides: Record<string, unknown> = {}) => ({
    source: "apple_healthkit",
    timeZone: "UTC",
    dayResetHour: 0,
    fromLocalDate: "2026-04-07",
    raw: {
      steps: [
        { startDate: "2026-04-07T00:00:00.000Z", endDate: "2026-04-08T00:00:00.000Z", count: 9000 },
        { startDate: "2026-04-08T00:00:00.000Z", endDate: "2026-04-08T14:00:00.000Z", count: 4200 },
      ],
      sleep: [
        // Night ending on 04-06 (before the window): must not overwrite that day
        {
          startDate: "2026-04-05T23:00:00.000Z",
          endDate: "2026-04-06T06:30:00.000Z",
          stage: "deep",
        },
        // Night ending on 04-07: complete because it was read from the evening before
        {
          startDate: "2026-04-06T23:00:00.000Z",
          endDate: "2026-04-07T06:30:00.000Z",
          stage: "light",
        },
      ],
      workouts: [
        {
          externalId: "HK-UUID-1",
          type: "running",
          startDate: "2026-04-07T12:00:00.000Z",
          endDate: "2026-04-07T12:40:00.000Z",
          durationSec: 2400,
          sourceName: "Connect",
        },
      ],
      heartRate: heartRate("2026-04-07T12:00:00.000Z", 40, 125),
      restingHr: [{ startDate: "2026-04-07T08:00:00.000Z", value: 54 }],
    },
    ...overrides,
  });

  it("normalizes raw samples on the server and stores only complete days in the window", async () => {
    const { store, baseUrl, token } = await startTestServer();
    await store.upsertDailySnapshot({
      idempotencyKey: "seed",
      userId: "u-alice",
      source: "apple_healthkit",
      localDate: "2026-04-06",
      steps: 11000,
      sleepMinutes: 480,
      zone2Minutes: 0,
      activeMinutes: 0,
      workoutCount: 0,
      provenance: "watch",
    });

    const res = await fetch(`${baseUrl}/api/ingest/native-raw`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(upload()),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, snapshotsUpserted: 2, workoutsUpserted: 1 });

    const snapshots = await store.listUserSnapshots("u-alice");
    const byDate = new Map(snapshots.map((s) => [s.localDate, s]));
    // Day before the window keeps its stored total
    expect(byDate.get("2026-04-06")).toMatchObject({ steps: 11000, sleepMinutes: 480 });
    expect(byDate.get("2026-04-07")).toMatchObject({
      steps: 9000,
      sleepMinutes: 450,
      activeMinutes: 40,
      zone2Minutes: 40,
      workoutCount: 1,
      restingHr: 54,
      provenance: "watch",
    });
    expect(byDate.get("2026-04-08")).toMatchObject({ steps: 4200 });

    const workouts = await store.listUserWorkouts("u-alice");
    expect(workouts).toHaveLength(1);
    expect(workouts[0]).toMatchObject({ externalId: "HK-UUID-1", zone2Minutes: 40 });
  });

  it("is idempotent with the foreground sync: the same workout ID updates one record", async () => {
    const { store, baseUrl, token } = await startTestServer();
    const post = (body: unknown) =>
      fetch(`${baseUrl}/api/ingest/native-raw`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post(upload())).status).toBe(200);
    expect((await post(upload())).status).toBe(200);
    expect(await store.listUserWorkouts("u-alice")).toHaveLength(1);
  });

  it("drops manual entries the same way the app does", async () => {
    const { store, baseUrl, token } = await startTestServer();
    const body = upload();
    (body.raw.steps as Array<Record<string, unknown>>).push({
      startDate: "2026-04-07T10:00:00.000Z",
      endDate: "2026-04-07T10:05:00.000Z",
      count: 50000,
      wasUserEntered: true,
    });
    const res = await fetch(`${baseUrl}/api/ingest/native-raw`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    const snapshots = await store.listUserSnapshots("u-alice");
    expect(snapshots.find((s) => s.localDate === "2026-04-07")?.steps).toBe(9000);
  });

  it("requires the device sync token, not a signed-in session", async () => {
    const { baseUrl } = await startTestServer();
    const res = await fetch(`${baseUrl}/api/ingest/native-raw`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify(upload()),
    });
    expect(res.status).toBe(403);
    const unauth = await fetch(`${baseUrl}/api/ingest/native-raw`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(upload()),
    });
    expect(unauth.status).toBe(401);
  });
});

describe("parseNativeRawUpload", () => {
  const base = {
    source: "health_connect",
    timeZone: "America/New_York",
    dayResetHour: 0,
    fromLocalDate: "2026-04-07",
    raw: {},
  };

  it("rejects bad sources, timezones, reset hours and windows", () => {
    const code = (body: unknown) => {
      try {
        parseNativeRawUpload(body, "2026-04-08");
        return "ok";
      } catch (err) {
        return (err as { code?: string }).code;
      }
    };
    expect(code(base)).toBe("ok");
    expect(code({ ...base, source: "manual" })).toBe("FORBIDDEN_SOURCE");
    expect(code({ ...base, timeZone: "Mars/Base" })).toBe("INVALID_TIMEZONE");
    expect(code({ ...base, dayResetHour: 13 })).toBe("INVALID_PAYLOAD");
    expect(code({ ...base, fromLocalDate: "2026-04-01" })).toBe("INVALID_DATE");
    expect(code({ ...base, fromLocalDate: "2026-04-09" })).toBe("INVALID_DATE");
    expect(code({ ...base, raw: [] })).toBe("INVALID_PAYLOAD");
    expect(code({ ...base, raw: { heartRate: "lots" } })).toBe("INVALID_PAYLOAD");
    expect(code({ ...base, raw: { workouts: Array.from({ length: 201 }, () => ({})) } })).toBe(
      "INVALID_PAYLOAD",
    );
  });

  it("copies only known, well-typed fields", () => {
    const parsed = parseNativeRawUpload(
      {
        ...base,
        raw: {
          workouts: [
            {
              type: { evil: true },
              startDate: "2026-04-07T12:00:00.000Z",
              endDate: "2026-04-07T12:30:00.000Z",
              durationSec: "1800",
              __proto__: { polluted: true },
              extra: "ignored",
            },
            { type: "running" },
          ],
          heartRate: [{ startDate: "2026-04-07T12:00:00.000Z", value: Number.NaN }],
        },
      },
      "2026-04-08",
    );
    expect(parsed.raw.workouts).toEqual([
      { type: "other", startDate: "2026-04-07T12:00:00.000Z", endDate: "2026-04-07T12:30:00.000Z" },
    ]);
    expect(parsed.raw.heartRate).toEqual([]);
  });
});
