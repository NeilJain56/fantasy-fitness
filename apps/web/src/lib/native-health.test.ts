import type { HealthDataType } from "@capgo/capacitor-health";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockState = {
  isNative: false,
  platform: "web" as "ios" | "android" | "web",
  prefs: new Map<string, string>(),
  browserOpen: vi.fn<(opts: { url: string }) => Promise<void>>(async () => undefined),
};

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => mockState.platform,
    isNativePlatform: () => mockState.isNative,
  },
}));

vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: mockState.prefs.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => {
      mockState.prefs.set(key, value);
    },
    remove: async ({ key }: { key: string }) => {
      mockState.prefs.delete(key);
    },
  },
}));

vi.mock("@capacitor/browser", () => ({
  Browser: {
    open: (opts: { url: string }) => mockState.browserOpen(opts),
  },
}));

import { isInAppWebView } from "./mvp-helpers.js";
import {
  getNativeReadScopes,
  NATIVE_SYNC_THROTTLE_MS,
  requestNativeHealthPermissions,
  syncNativeWatchHealth,
} from "./native-health.js";
import {
  clearAllNativeWatchPrefs,
  clearStoredSyncToken,
  DEFAULT_PUBLIC_APP_ORIGIN,
  ensureNativeSyncToken,
  getApiBaseUrl,
  getLastNativeSyncAt,
  getNativeDeviceSyncLabel,
  getNativeWatchConnected,
  getPublicAppOrigin,
  getStoredSyncToken,
  openExternalUrl,
  resolveSafeExternalUrl,
  saveStoredSyncToken,
  setLastNativeSyncAt,
  setNativeWatchConnected,
} from "./native-platform.js";

describe("native platform helpers, UID-scoped prefs & webview bypass", () => {
  beforeEach(() => {
    mockState.isNative = false;
    mockState.platform = "web";
    mockState.prefs.clear();
    mockState.browserOpen.mockClear();
  });

  it("bypasses Android ; wv in-app browser warning when running inside Capacitor native shell", () => {
    const androidWvUa =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/123.0.0.0 Mobile Safari/537.36";
    expect(isInAppWebView(androidWvUa)).toBe(true);
    expect(isInAppWebView(androidWvUa, false)).toBe(true);
    expect(isInAppWebView(androidWvUa, true)).toBe(false);
  });

  it("handles API/public origins, safe external URLs, and Browser.open across web and native", async () => {
    expect(DEFAULT_PUBLIC_APP_ORIGIN).toBe("https://app.fantasyfitness.club");
    expect(getApiBaseUrl()).toBe("");
    expect(getPublicAppOrigin()).toBe(DEFAULT_PUBLIC_APP_ORIGIN);
    expect(getNativeDeviceSyncLabel("web")).toBe("Web Watch Sync");
    expect(getNativeDeviceSyncLabel("ios")).toBe("iOS HealthKit Watch Sync");
    expect(getNativeDeviceSyncLabel("android")).toBe("Android Health Connect Watch Sync");
    expect(resolveSafeExternalUrl("http://localhost:8080/oauth")).toBe(
      "http://localhost:8080/oauth",
    );
    expect(resolveSafeExternalUrl("https://user:pass@example.com/oauth")).toBeNull();
    expect(resolveSafeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(resolveSafeExternalUrl("capacitor://localhost")).toBeNull();

    mockState.isNative = true;
    mockState.platform = "ios";
    expect(getApiBaseUrl()).toBe(DEFAULT_PUBLIC_APP_ORIGIN);
    expect(getPublicAppOrigin()).toBe(DEFAULT_PUBLIC_APP_ORIGIN);
    expect(resolveSafeExternalUrl("http://insecure.example.com/path")).toBeNull();
    expect(resolveSafeExternalUrl("https://user:secret@example.com/path")).toBeNull();
    expect(resolveSafeExternalUrl("https://www.strava.com/oauth/authorize?x=1")).toBe(
      "https://www.strava.com/oauth/authorize?x=1",
    );
    await openExternalUrl("https://www.strava.com/oauth/authorize?x=1");
    expect(mockState.browserOpen).toHaveBeenCalledWith({
      url: "https://www.strava.com/oauth/authorize?x=1",
    });
    await expect(openExternalUrl("http://insecure.example.com")).rejects.toThrow(
      "Blocked unsafe external URL.",
    );
  });

  it("isolates token, lastSyncAt, and watchConnected by UID and separates token-only clear from full clear", async () => {
    await saveStoredSyncToken("ff_sync_alice", "u-alice");
    await setLastNativeSyncAt("2026-04-20T12:00:00.000Z", "u-alice");
    await setNativeWatchConnected(true, "u-alice");

    expect(await getStoredSyncToken("u-alice")).toBe("ff_sync_alice");
    expect(await getStoredSyncToken("u-bob")).toBeNull();
    expect(await getLastNativeSyncAt("u-alice")).toBe("2026-04-20T12:00:00.000Z");
    expect(await getLastNativeSyncAt("u-bob")).toBeNull();
    expect(await getNativeWatchConnected("u-alice")).toBe(true);
    expect(await getNativeWatchConnected("u-bob")).toBe(false);

    // Token-only clear (used during 401 rotation) must keep lastSyncAt and watchConnected intact
    await clearStoredSyncToken();
    expect(await getStoredSyncToken("u-alice")).toBeNull();
    expect(await getLastNativeSyncAt("u-alice")).toBe("2026-04-20T12:00:00.000Z");
    expect(await getNativeWatchConnected("u-alice")).toBe(true);

    // Full clear (disconnect / sign-out / purge) wipes all 6 keys
    await clearAllNativeWatchPrefs();
    expect(await getLastNativeSyncAt("u-alice")).toBeNull();
    expect(await getNativeWatchConnected("u-alice")).toBe(false);
    expect(mockState.prefs.size).toBe(0);
  });

  it("provisions and rotates native sync token using real Capacitor Preferences storage", async () => {
    mockState.isNative = true;
    mockState.platform = "android";
    await saveStoredSyncToken("ff_sync_alice", "u-alice");

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ token: "ff_sync_bob_new" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ token: "ff_sync_bob_rotated" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      );

    const bobToken = await ensureNativeSyncToken(async () => "bob-jwt", "android", {
      userId: "u-bob",
      deps: { fetchFn: fetchMock },
    });
    expect(bobToken).toBe("ff_sync_bob_new");
    expect(await getStoredSyncToken("u-bob")).toBe("ff_sync_bob_new");
    expect(await getStoredSyncToken("u-alice")).toBeNull();
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `${DEFAULT_PUBLIC_APP_ORIGIN}/api/tokens/ingest`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ authorization: "Bearer bob-jwt" }),
        body: JSON.stringify({
          label: "Android Health Connect Watch Sync",
          replaceExistingWithLabel: true,
        }),
      }),
    );

    const rotated = await ensureNativeSyncToken(async () => "bob-jwt", "android", {
      userId: "u-bob",
      forceRotate: true,
      deps: { fetchFn: fetchMock },
    });
    expect(rotated).toBe("ff_sync_bob_rotated");
    expect(await getStoredSyncToken("u-bob")).toBe("ff_sync_bob_rotated");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("syncNativeWatchHealth & platform permissions", () => {
  beforeEach(() => {
    mockState.isNative = true;
    mockState.platform = "android";
    mockState.prefs.clear();
  });

  const baseHealthPlugin = {
    isAvailable: async () => ({ available: true, platform: "android" as const }),
    requestAuthorization: vi.fn(async () => ({
      readAuthorized: ["steps" as HealthDataType],
      readDenied: [] as HealthDataType[],
      writeAuthorized: [] as HealthDataType[],
      writeDenied: [] as HealthDataType[],
    })),
    openHealthConnectSettings: async () => undefined,
  };

  it("splits read scopes by platform and enforces iOS denied checks on steps and workouts", async () => {
    expect(getNativeReadScopes("ios")).toContain("exerciseTime");
    expect(getNativeReadScopes("android")).not.toContain("exerciseTime");

    const androidReq = vi.fn(async () => ({
      readAuthorized: ["steps" as HealthDataType],
      readDenied: [] as HealthDataType[],
      writeAuthorized: [] as HealthDataType[],
      writeDenied: [] as HealthDataType[],
    }));
    const androidPerm = await requestNativeHealthPermissions({
      isNative: () => true,
      getPlatform: () => "android",
      healthPlugin: {
        ...baseHealthPlugin,
        requestAuthorization: androidReq,
        queryAggregated: vi.fn(),
        readSamples: vi.fn(),
        queryWorkouts: vi.fn(),
      },
    });
    expect(androidPerm.granted).toBe(true);
    expect(androidPerm.openSettingsAvailable).toBe(true);
    expect(androidReq).toHaveBeenCalledWith({ read: getNativeReadScopes("android") });

    const iosDeniedWorkoutsReq = vi.fn(async () => ({
      readAuthorized: [] as HealthDataType[],
      readDenied: ["workouts" as HealthDataType],
      writeAuthorized: [] as HealthDataType[],
      writeDenied: [] as HealthDataType[],
    }));
    const iosPerm = await requestNativeHealthPermissions({
      isNative: () => true,
      getPlatform: () => "ios",
      healthPlugin: {
        ...baseHealthPlugin,
        requestAuthorization: iosDeniedWorkoutsReq,
        queryAggregated: vi.fn(),
        readSamples: vi.fn(),
        queryWorkouts: vi.fn(),
      },
    });
    expect(iosPerm.granted).toBe(false);
    expect(iosDeniedWorkoutsReq).toHaveBeenCalledWith({ read: getNativeReadScopes("ios") });
  });

  it("returns skipReason=not_native on web without touching health plugin", async () => {
    const queryAggregated = vi.fn();
    const res = await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "jwt",
      timeZone: "UTC",
      deps: {
        isNative: () => false,
        getPlatform: () => "web",
        healthPlugin: {
          ...baseHealthPlugin,
          queryAggregated,
          readSamples: vi.fn(),
          queryWorkouts: vi.fn(),
        },
      },
    });
    expect(res).toMatchObject({ skipped: true, skipReason: "not_native", daysSynced: 0 });
    expect(queryAggregated).not.toHaveBeenCalled();
  });

  it("enforces exact 15m throttle boundary, future timestamp throttle, and invalid timestamp pass-through", async () => {
    const now = new Date("2026-04-20T12:00:00.000Z");
    const queryAggregated = vi.fn().mockResolvedValue({ samples: [] });
    const makeDeps = (lastSync: string | null) => ({
      isNative: () => true,
      getPlatform: () => "android" as const,
      healthPlugin: {
        ...baseHealthPlugin,
        queryAggregated,
        readSamples: vi.fn().mockResolvedValue({ samples: [] }),
        queryWorkouts: vi.fn().mockResolvedValue({ workouts: [] }),
      },
      getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
      getLastSyncAt: async () => lastSync,
      setLastSyncAt: vi.fn().mockResolvedValue(undefined),
      setWatchConnected: vi.fn().mockResolvedValue(undefined),
      clearSyncToken: vi.fn().mockResolvedValue(undefined),
      ensureToken: vi.fn().mockResolvedValue("ff_sync_tok"),
      fetchFn: vi.fn<typeof fetch>(),
      now: () => now,
    });

    // 14m59s ago -> throttled
    const justInside = new Date(now.getTime() - NATIVE_SYNC_THROTTLE_MS + 1000).toISOString();
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        deps: makeDeps(justInside),
      }),
    ).toMatchObject({ skipped: true, skipReason: "throttled" });

    // Future timestamp -> nowMs - lastMs < 0 < 15m -> throttled
    const futureIso = new Date(now.getTime() + 60_000).toISOString();
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        deps: makeDeps(futureIso),
      }),
    ).toMatchObject({ skipped: true, skipReason: "throttled" });

    // Exactly 15m00s ago -> runs
    const exactBoundary = new Date(now.getTime() - NATIVE_SYNC_THROTTLE_MS).toISOString();
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        deps: makeDeps(exactBoundary),
      }),
    ).toMatchObject({ skipped: true, skipReason: "no_data" });

    // Invalid timestamp -> runs
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        deps: makeDeps("not-a-timestamp"),
      }),
    ).toMatchObject({ skipped: true, skipReason: "no_data" });

    // force: true bypasses a recent lastSyncAt timestamp
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        force: true,
        deps: makeDeps(justInside),
      }),
    ).toMatchObject({ skipped: true, skipReason: "no_data" });
    expect(queryAggregated).toHaveBeenCalledTimes(3);
  });

  it("aligns rolling window to dayResetHour in timeZone, queries 7 descending HR buckets, and reads exerciseTime via readSamples on iOS only", async () => {
    const now = new Date("2026-04-20T18:00:00.000Z"); // 11:00 PDT in America/Los_Angeles
    const queryAggregated = vi.fn().mockResolvedValue({ samples: [] });
    const readSamples = vi.fn().mockResolvedValue({ samples: [] });
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ snapshotsUpserted: 1, workoutsUpserted: 0 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const iosReadSamples = vi.fn(async (opts: { dataType: string }) => {
      if (opts.dataType === "exerciseTime") {
        return {
          samples: [
            {
              dataType: "exerciseTime" as const,
              startDate: "2026-04-20T15:00:00.000Z",
              endDate: "2026-04-20T15:32:00.000Z",
              value: 32,
              unit: "minute" as const,
            },
          ],
        };
      }
      return { samples: [] };
    });

    await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "jwt",
      timeZone: "America/Los_Angeles",
      dayResetHour: 4,
      force: true,
      deps: {
        isNative: () => true,
        getPlatform: () => "ios",
        healthPlugin: {
          ...baseHealthPlugin,
          queryAggregated,
          readSamples: iosReadSamples,
          queryWorkouts: vi.fn().mockResolvedValue({ workouts: [] }),
        },
        getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
        getLastSyncAt: async () => null,
        setLastSyncAt: vi.fn().mockResolvedValue(undefined),
        setWatchConnected: vi.fn().mockResolvedValue(undefined),
        clearSyncToken: vi.fn().mockResolvedValue(undefined),
        ensureToken: vi.fn().mockResolvedValue("ff_sync_ios"),
        fetchFn: fetchMock,
        now: () => now,
      },
    });

    // 2026-04-20 minus 6 days = 2026-04-14 at 04:00 PDT = 2026-04-14T11:00:00.000Z
    expect(queryAggregated).toHaveBeenCalledTimes(1);
    expect(queryAggregated).toHaveBeenCalledWith(
      expect.objectContaining({
        dataType: "steps",
        startDate: "2026-04-14T11:00:00.000Z",
        endDate: now.toISOString(),
      }),
    );
    const hrCalls = iosReadSamples.mock.calls.filter(
      (call) => (call[0] as { dataType: string }).dataType === "heartRate",
    );
    expect(hrCalls).toHaveLength(7);
    for (const call of hrCalls) {
      expect(call[0]).toMatchObject({ dataType: "heartRate", ascending: false, limit: 5000 });
    }
    expect(
      iosReadSamples.mock.calls.some(
        (call) => (call[0] as { dataType: string }).dataType === "exerciseTime",
      ),
    ).toBe(true);
    const sentBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      days: Array<{ localDate: string; activeMinutes?: number }>;
    };
    expect(sentBody.days[0]).toMatchObject({ localDate: "2026-04-20", activeMinutes: 32 });

    // Android skips exerciseTime entirely
    await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "jwt",
      timeZone: "UTC",
      force: true,
      deps: {
        isNative: () => true,
        getPlatform: () => "android",
        healthPlugin: {
          ...baseHealthPlugin,
          queryAggregated: vi.fn().mockResolvedValue({ samples: [] }),
          readSamples,
          queryWorkouts: vi.fn().mockResolvedValue({ workouts: [] }),
        },
        getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
        getLastSyncAt: async () => null,
        setLastSyncAt: vi.fn().mockResolvedValue(undefined),
        setWatchConnected: vi.fn().mockResolvedValue(undefined),
        clearSyncToken: vi.fn().mockResolvedValue(undefined),
        ensureToken: vi.fn().mockResolvedValue("ff_sync_android"),
        fetchFn: vi.fn<typeof fetch>(),
        now: () => now,
      },
    });
    expect(
      readSamples.mock.calls.some(
        (call) => (call[0] as { dataType: string }).dataType === "exerciseTime",
      ),
    ).toBe(false);
  });

  it("filters HKWasUserEntered='1'/'yes' and undefined-stage sleep while keeping automatic negative controls", async () => {
    const now = new Date("2026-04-20T12:00:00.000Z");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ snapshotsUpserted: 2, workoutsUpserted: 2 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "jwt",
      timeZone: "UTC",
      force: true,
      deps: {
        isNative: () => true,
        getPlatform: () => "android",
        healthPlugin: {
          ...baseHealthPlugin,
          queryAggregated: async (opts) =>
            opts.dataType === "steps"
              ? {
                  samples: [
                    {
                      startDate: "2026-04-19T00:00:00.000Z",
                      endDate: "2026-04-19T23:59:59.000Z",
                      value: 50000,
                      values: { sum: 50000 },
                      unit: "count" as const,
                      recordingMethod: 3, // MANUAL_ENTRY -> dropped
                    },
                    {
                      startDate: "2026-04-19T00:00:00.000Z",
                      endDate: "2026-04-19T23:59:59.000Z",
                      value: 8100,
                      values: { sum: 8100 },
                      unit: "count" as const,
                      recordingMethod: 1, // actively recorded -> retained
                    },
                    {
                      startDate: "2026-04-20T00:00:00.000Z",
                      endDate: "2026-04-20T23:59:59.000Z",
                      value: 7400,
                      values: { sum: 7400 },
                      unit: "count" as const,
                      recordingMethod: 2, // automatically recorded -> retained
                    },
                  ],
                }
              : { samples: [] },
          readSamples: async (opts) =>
            opts.dataType === "sleep"
              ? {
                  samples: [
                    {
                      dataType: "sleep" as const,
                      startDate: "2026-04-20T01:00:00.000Z",
                      endDate: "2026-04-20T09:00:00.000Z",
                      value: 480,
                      unit: "minute" as const,
                      hasStageData: false,
                      // sleepState intentionally undefined -> dropped (OUT_OF_BED / UNKNOWN)
                    },
                  ],
                }
              : { samples: [] },
          queryWorkouts: async () => ({
            workouts: [
              {
                workoutType: "running",
                duration: 1800,
                startDate: "2026-04-20T08:00:00.000Z",
                endDate: "2026-04-20T08:30:00.000Z",
                metadata: { HKWasUserEntered: "1" }, // iOS Swift manual flag -> dropped
              },
              {
                workoutType: "cycling",
                duration: 1200,
                startDate: "2026-04-20T09:00:00.000Z",
                endDate: "2026-04-20T09:20:00.000Z",
                metadata: { wasUserEntered: "yes" }, // manual -> dropped
              },
              {
                workoutType: "running",
                duration: 1500,
                startDate: "2026-04-19T10:00:00.000Z",
                endDate: "2026-04-19T10:25:00.000Z",
                metadata: { wasUserEntered: "false" }, // negative control -> retained
              },
              {
                workoutType: "walking",
                duration: 900,
                startDate: "2026-04-20T10:00:00.000Z",
                endDate: "2026-04-20T10:15:00.000Z",
                metadata: { HKWasUserEntered: "0" }, // negative control -> retained
              },
            ],
          }),
        },
        getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
        getLastSyncAt: async () => null,
        setLastSyncAt: vi.fn().mockResolvedValue(undefined),
        setWatchConnected: vi.fn().mockResolvedValue(undefined),
        clearSyncToken: vi.fn().mockResolvedValue(undefined),
        ensureToken: vi.fn().mockResolvedValue("ff_sync_tok"),
        fetchFn: fetchMock,
        now: () => now,
      },
    });

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      days: Array<{ localDate: string; steps?: number; sleepMinutes?: number }>;
      workouts: Array<{ type: string; durationSec: number }>;
    };
    expect(body.days).toEqual([
      expect.objectContaining({ localDate: "2026-04-19", steps: 8100 }),
      expect.objectContaining({ localDate: "2026-04-20", steps: 7400 }),
    ]);
    expect(body.days.every((d) => d.sleepMinutes === 0)).toBe(true);
    expect(body.workouts).toHaveLength(2);
    expect(body.workouts.map((w) => w.type).sort()).toEqual(["running", "walking"]);
  });

  it("rotates once on 401 keeping watchConnected intact, asserts exact chunk 1 & 2 payloads, and handles finalized 409", async () => {
    const now = new Date("2026-04-21T12:00:00.000Z");
    await setNativeWatchConnected(true, "u-1");
    await saveStoredSyncToken("ff_sync_expired", "u-1");

    const stepSamples = Array.from({ length: 15 }, (_, i) => {
      const dateStr = `2026-04-${String(i + 7).padStart(2, "0")}`;
      return {
        startDate: `${dateStr}T00:00:00.000Z`,
        endDate: `${dateStr}T23:59:59.000Z`,
        value: 8000 + i,
        values: { sum: 8000 + i },
        unit: "count" as const,
      };
    });

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "INVALID_SYNC_TOKEN", error: "Expired" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "FINALIZED_WEEK_LOCKED", error: "Locked" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ snapshotsUpserted: 1, workoutsUpserted: 1 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );

    const ensureToken = vi
      .fn()
      .mockResolvedValueOnce("ff_sync_expired")
      .mockResolvedValueOnce("ff_sync_rotated");
    const setLastSyncAt = vi.fn().mockResolvedValue(undefined);
    const setWatchConnected = vi.fn().mockResolvedValue(undefined);

    const res = await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "firebase-jwt",
      userId: "u-1",
      timeZone: "UTC",
      force: true,
      deps: {
        isNative: () => true,
        getPlatform: () => "android",
        healthPlugin: {
          ...baseHealthPlugin,
          queryAggregated: async (opts) =>
            opts.dataType === "steps" ? { samples: stepSamples } : { samples: [] },
          readSamples: async () => ({ samples: [] }),
          queryWorkouts: async () => ({
            workouts: [
              {
                workoutType: "running",
                duration: 1800,
                startDate: "2026-04-21T08:00:00.000Z",
                endDate: "2026-04-21T08:30:00.000Z",
              },
            ],
          }),
        },
        getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
        getLastSyncAt: getLastNativeSyncAt,
        setLastSyncAt,
        setWatchConnected,
        clearSyncToken: clearStoredSyncToken,
        ensureToken,
        fetchFn: fetchMock,
        now: () => now,
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: "Bearer ff_sync_expired",
    });
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({
      authorization: "Bearer ff_sync_rotated",
    });
    expect(fetchMock.mock.calls[2]?.[1]?.headers).toMatchObject({
      authorization: "Bearer ff_sync_rotated",
    });
    expect(ensureToken).toHaveBeenNthCalledWith(1, expect.any(Function), false, "u-1");
    expect(ensureToken).toHaveBeenNthCalledWith(2, expect.any(Function), true, "u-1");
    // Token-only clear during 401 rotation kept watchConnected true
    expect(await getNativeWatchConnected("u-1")).toBe(true);

    const chunk1 = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as {
      days: Array<{ localDate: string }>;
      workouts?: unknown[];
    };
    const chunk2 = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as {
      days: Array<{ localDate: string }>;
      workouts: Array<{ type: string; durationSec: number }>;
    };
    expect(chunk1.days).toHaveLength(14);
    expect(chunk2.days).toEqual([expect.objectContaining({ localDate: "2026-04-21" })]);
    expect(chunk2.workouts).toHaveLength(1);
    expect(chunk2.workouts[0]).toMatchObject({ type: "running", durationSec: 1800 });

    expect(res).toMatchObject({
      skipped: false,
      daysSynced: 1,
      workoutsSynced: 1,
      skippedLockedCount: 14,
    });
    expect(setLastSyncAt).toHaveBeenCalledWith(now.toISOString(), "u-1");
    expect(setWatchConnected).toHaveBeenCalledWith(true, "u-1");
  });

  it("throws after 1 rotation on repeated 401 and throws on non-FINALIZED_WEEK_LOCKED 409", async () => {
    const now = new Date("2026-04-20T12:00:00.000Z");
    const stepSample = {
      startDate: "2026-04-20T00:00:00.000Z",
      endDate: "2026-04-20T23:59:59.000Z",
      value: 5000,
      values: { sum: 5000 },
      unit: "count" as const,
    };

    const repeated401Fetch = vi
      .fn<typeof fetch>()
      .mockImplementation(
        async () => new Response(JSON.stringify({ error: "No" }), { status: 401 }),
      );
    const setLastSyncAt = vi.fn().mockResolvedValue(undefined);
    const ensureToken = vi.fn().mockResolvedValueOnce("old").mockResolvedValueOnce("new");

    await expect(
      syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        force: true,
        deps: {
          isNative: () => true,
          getPlatform: () => "android",
          healthPlugin: {
            ...baseHealthPlugin,
            queryAggregated: async () => ({ samples: [stepSample] }),
            readSamples: async () => ({ samples: [] }),
            queryWorkouts: async () => ({ workouts: [] }),
          },
          getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
          getLastSyncAt: async () => null,
          setLastSyncAt,
          setWatchConnected: vi.fn().mockResolvedValue(undefined),
          clearSyncToken: vi.fn().mockResolvedValue(undefined),
          ensureToken,
          fetchFn: repeated401Fetch,
          now: () => now,
        },
      }),
    ).rejects.toThrow("No");
    expect(repeated401Fetch).toHaveBeenCalledTimes(2);
    expect(ensureToken).toHaveBeenCalledTimes(2);
    expect(setLastSyncAt).not.toHaveBeenCalled();

    const conflictFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "CONFLICT_OTHER", error: "Other conflict" }), {
        status: 409,
        headers: { "content-type": "application/json" },
      }),
    );
    await expect(
      syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        force: true,
        deps: {
          isNative: () => true,
          getPlatform: () => "android",
          healthPlugin: {
            ...baseHealthPlugin,
            queryAggregated: async () => ({ samples: [stepSample] }),
            readSamples: async () => ({ samples: [] }),
            queryWorkouts: async () => ({ workouts: [] }),
          },
          getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
          getLastSyncAt: async () => null,
          setLastSyncAt,
          setWatchConnected: vi.fn().mockResolvedValue(undefined),
          clearSyncToken: vi.fn().mockResolvedValue(undefined),
          ensureToken: vi.fn().mockResolvedValue("tok"),
          fetchFn: conflictFetch,
          now: () => now,
        },
      }),
    ).rejects.toThrow("Other conflict");
  });

  it("aborts cleanly when isStale flips true and refuses to persist prefs on partial read errors", async () => {
    const now = new Date("2026-04-20T12:00:00.000Z");
    let stale = false;
    const setLastSyncAt = vi.fn().mockResolvedValue(undefined);
    const setWatchConnected = vi.fn().mockResolvedValue(undefined);

    const cancelled = await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "jwt",
      timeZone: "UTC",
      force: true,
      isStale: () => stale,
      deps: {
        isNative: () => true,
        getPlatform: () => "android",
        healthPlugin: {
          ...baseHealthPlugin,
          queryAggregated: async () => {
            stale = true;
            return { samples: [] };
          },
          readSamples: async () => ({ samples: [] }),
          queryWorkouts: async () => ({ workouts: [] }),
        },
        getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
        getLastSyncAt: async () => null,
        setLastSyncAt,
        setWatchConnected,
        clearSyncToken: vi.fn().mockResolvedValue(undefined),
        ensureToken: vi.fn(),
        fetchFn: vi.fn<typeof fetch>(),
        now: () => now,
      },
    });
    expect(cancelled).toMatchObject({ skipped: true, skipReason: "cancelled" });
    expect(setLastSyncAt).not.toHaveBeenCalled();
    expect(setWatchConnected).not.toHaveBeenCalled();

    // 0 batches + read error -> throws
    await expect(
      syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        force: true,
        deps: {
          isNative: () => true,
          getPlatform: () => "android",
          healthPlugin: {
            ...baseHealthPlugin,
            queryAggregated: async () => {
              throw new Error("Health Connect crashed");
            },
            readSamples: async () => ({ samples: [] }),
            queryWorkouts: async () => ({ workouts: [] }),
          },
          getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
          getLastSyncAt: async () => null,
          setLastSyncAt,
          setWatchConnected,
          clearSyncToken: vi.fn().mockResolvedValue(undefined),
          ensureToken: vi.fn(),
          fetchFn: vi.fn<typeof fetch>(),
          now: () => now,
        },
      }),
    ).rejects.toThrow("Unable to read watch health data");

    // Partial read error with valid steps -> uploads steps but skips persisting lastSyncAt / watchConnected
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ snapshotsUpserted: 1, workoutsUpserted: 0 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const partial = await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "jwt",
      timeZone: "UTC",
      force: true,
      deps: {
        isNative: () => true,
        getPlatform: () => "android",
        healthPlugin: {
          ...baseHealthPlugin,
          queryAggregated: async () => ({
            samples: [
              {
                startDate: "2026-04-20T00:00:00.000Z",
                endDate: "2026-04-20T23:59:59.000Z",
                value: 6000,
                values: { sum: 6000 },
                unit: "count" as const,
              },
            ],
          }),
          readSamples: async (opts) => {
            if (opts.dataType === "sleep") throw new Error("Sleep read failed");
            return { samples: [] };
          },
          queryWorkouts: async () => ({ workouts: [] }),
        },
        getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
        getLastSyncAt: async () => null,
        setLastSyncAt,
        setWatchConnected,
        clearSyncToken: vi.fn().mockResolvedValue(undefined),
        ensureToken: vi.fn().mockResolvedValue("ff_sync_tok"),
        fetchFn: fetchMock,
        now: () => now,
      },
    });
    expect(partial).toMatchObject({ skipped: false, daysSynced: 1 });
    expect(setLastSyncAt).not.toHaveBeenCalled();
    expect(setWatchConnected).not.toHaveBeenCalled();
  });
});
