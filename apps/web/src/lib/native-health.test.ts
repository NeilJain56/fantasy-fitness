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
  // Like Capacitor without the app's native plugin: every method rejects as unimplemented.
  registerPlugin: () =>
    new Proxy(
      {},
      {
        get: () => () =>
          Promise.reject(Object.assign(new Error("not implemented"), { code: "UNIMPLEMENTED" })),
      },
    ),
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
  markManual,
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
  getSelectedWatchBrand,
  getStoredSyncToken,
  getSyncDeviceId,
  openExternalUrl,
  resolveNativePublicAppOrigin,
  resolveSafeExternalUrl,
  saveStoredSyncToken,
  setLastNativeSyncAt,
  setNativeWatchConnected,
  setSelectedWatchBrand,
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
    expect(DEFAULT_PUBLIC_APP_ORIGIN).toBe("https://app.playscrimmage.com");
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

  it("a staging native build that only sets VITE_API_BASE_URL shares staging invite links", () => {
    expect(resolveNativePublicAppOrigin(undefined, "https://app.fantasyfitness.club")).toBe(
      "https://app.fantasyfitness.club",
    );
    expect(
      resolveNativePublicAppOrigin("https://app.example.test", "https://app.fantasyfitness.club"),
    ).toBe("https://app.example.test");
    expect(resolveNativePublicAppOrigin("http://insecure.test", undefined)).toBe(
      DEFAULT_PUBLIC_APP_ORIGIN,
    );
    expect(resolveNativePublicAppOrigin(undefined, undefined)).toBe(
      "https://app.playscrimmage.com",
    );
  });

  it("isolates token, lastSyncAt, and watchConnected by UID and separates token-only clear from full clear", async () => {
    await saveStoredSyncToken("ff_sync_alice", "u-alice");
    await setLastNativeSyncAt("2026-04-20T12:00:00.000Z", "u-alice");
    await setNativeWatchConnected(true, "u-alice");
    await setSelectedWatchBrand("whoop", "u-alice");

    expect(await getStoredSyncToken("u-alice")).toBe("ff_sync_alice");
    expect(await getStoredSyncToken("u-bob")).toBeNull();
    expect(await getLastNativeSyncAt("u-alice")).toBe("2026-04-20T12:00:00.000Z");
    expect(await getLastNativeSyncAt("u-bob")).toBeNull();
    expect(await getNativeWatchConnected("u-alice")).toBe(true);
    expect(await getNativeWatchConnected("u-bob")).toBe(false);
    expect(await getSelectedWatchBrand("u-alice")).toBe("whoop");
    expect(await getSelectedWatchBrand("u-bob")).toBeNull();

    // Token-only clear (used during 401 rotation) must keep lastSyncAt, watchConnected, and watchBrand intact
    await clearStoredSyncToken();
    expect(await getStoredSyncToken("u-alice")).toBeNull();
    expect(await getLastNativeSyncAt("u-alice")).toBe("2026-04-20T12:00:00.000Z");
    expect(await getNativeWatchConnected("u-alice")).toBe(true);
    expect(await getSelectedWatchBrand("u-alice")).toBe("whoop");

    // Full clear (disconnect / sign-out / purge) wipes all 8 keys
    await clearAllNativeWatchPrefs();
    expect(await getLastNativeSyncAt("u-alice")).toBeNull();
    expect(await getNativeWatchConnected("u-alice")).toBe(false);
    expect(await getSelectedWatchBrand("u-alice")).toBeNull();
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

    const getDeviceId = async () => "install-abc-123";
    const bobToken = await ensureNativeSyncToken(async () => "bob-jwt", "android", {
      userId: "u-bob",
      deps: { fetchFn: fetchMock, getDeviceId },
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
          deviceId: "install-abc-123",
        }),
      }),
    );

    const rotated = await ensureNativeSyncToken(async () => "bob-jwt", "android", {
      userId: "u-bob",
      forceRotate: true,
      deps: { fetchFn: fetchMock, getDeviceId },
    });
    expect(rotated).toBe("ff_sync_bob_rotated");
    expect(await getStoredSyncToken("u-bob")).toBe("ff_sync_bob_rotated");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps a stable per-install device id in Preferences", async () => {
    const first = await getSyncDeviceId();
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(await getSyncDeviceId()).toBe(first);
  });

  it("shares one token request across concurrent syncs and reuses a token another sync already rotated", async () => {
    let mints = 0;
    const fetchMock = vi.fn<typeof fetch>(async () => {
      mints += 1;
      await new Promise((r) => setTimeout(r, 5));
      return new Response(JSON.stringify({ token: `ff_sync_new_${mints}` }), { status: 201 });
    });
    const deps = { fetchFn: fetchMock, getDeviceId: async () => "install-abc-123" };

    // Two syncs start at once with nothing stored: only one token is minted and both get it.
    const [a, b] = await Promise.all([
      ensureNativeSyncToken(async () => "jwt", "ios", { userId: "u-1", deps }),
      ensureNativeSyncToken(async () => "jwt", "ios", { userId: "u-1", deps }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toBe("ff_sync_new_1");
    expect(b).toBe("ff_sync_new_1");

    // Both get a 401 for that token: the first rotates, the second reuses the rotated token.
    const rotate = () =>
      ensureNativeSyncToken(async () => "jwt", "ios", {
        userId: "u-1",
        forceRotate: true,
        rejectedToken: "ff_sync_new_1",
        deps,
      });
    const [c, d] = await Promise.all([rotate(), rotate()]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(c).toBe("ff_sync_new_2");
    expect(d).toBe("ff_sync_new_2");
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

  it("requests the same five scored read scopes on both platforms and enforces iOS denied checks on steps and workouts", async () => {
    for (const platform of ["ios", "android"] as const) {
      expect([...getNativeReadScopes(platform)].sort()).toEqual(
        ["heartRate", "restingHeartRate", "sleep", "steps", "workouts"].sort(),
      );
    }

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

    const iosAllCoreDeniedReq = vi.fn(async () => ({
      readAuthorized: [] as HealthDataType[],
      readDenied: [
        "steps",
        "sleep",
        "workouts",
        "heartRate",
        "restingHeartRate",
      ] as HealthDataType[],
      writeAuthorized: [] as HealthDataType[],
      writeDenied: [] as HealthDataType[],
    }));
    const iosDeniedPerm = await requestNativeHealthPermissions({
      isNative: () => true,
      getPlatform: () => "ios",
      healthPlugin: {
        ...baseHealthPlugin,
        requestAuthorization: iosAllCoreDeniedReq,
        queryAggregated: vi.fn(),
        readSamples: vi.fn(),
        queryWorkouts: vi.fn(),
      },
    });
    expect(iosDeniedPerm.granted).toBe(false);
    expect(iosAllCoreDeniedReq).toHaveBeenCalledWith({ read: getNativeReadScopes("ios") });

    // WHOOP-safe: steps denied, but sleep/workouts/heartRate authorized -> granted: true
    const whoopAndroidPerm = await requestNativeHealthPermissions({
      isNative: () => true,
      getPlatform: () => "android",
      healthPlugin: {
        ...baseHealthPlugin,
        requestAuthorization: vi.fn(async () => ({
          readAuthorized: ["sleep", "workouts", "heartRate"] as HealthDataType[],
          readDenied: ["steps"] as HealthDataType[],
          writeAuthorized: [] as HealthDataType[],
          writeDenied: [] as HealthDataType[],
        })),
        queryAggregated: vi.fn(),
        readSamples: vi.fn(),
        queryWorkouts: vi.fn(),
      },
    });
    expect(whoopAndroidPerm.granted).toBe(true);

    const whoopIosPerm = await requestNativeHealthPermissions({
      isNative: () => true,
      getPlatform: () => "ios",
      healthPlugin: {
        ...baseHealthPlugin,
        requestAuthorization: vi.fn(async () => ({
          readAuthorized: [] as HealthDataType[],
          readDenied: ["steps"] as HealthDataType[],
          writeAuthorized: [] as HealthDataType[],
          writeDenied: [] as HealthDataType[],
        })),
        queryAggregated: vi.fn(),
        readSamples: vi.fn(),
        queryWorkouts: vi.fn(),
      },
    });
    expect(whoopIosPerm.granted).toBe(true);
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

  it("enforces the 15-minute same-day throttle, its boundary, future throttle, force bypass, and never marks no_data connected", async () => {
    expect(NATIVE_SYNC_THROTTLE_MS).toBe(15 * 60 * 1000);
    const now = new Date("2026-04-20T12:00:00.000Z");
    const queryAggregated = vi.fn().mockResolvedValue({ samples: [] });
    const setLastSyncAt = vi.fn().mockResolvedValue(undefined);
    const setWatchConnected = vi.fn().mockResolvedValue(undefined);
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
      setLastSyncAt,
      setWatchConnected,
      ensureToken: vi.fn().mockResolvedValue("ff_sync_tok"),
      fetchFn: vi.fn<typeof fetch>(),
      now: () => now,
    });

    // Same local calendar day, < 15 min ago -> throttled
    const earlierSameDay = "2026-04-20T11:50:00.000Z";
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        deps: makeDeps(earlierSameDay),
      }),
    ).toMatchObject({ skipped: true, skipReason: "throttled" });

    // Future timestamp -> throttled
    const futureIso = new Date(now.getTime() + 60_000).toISOString();
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        deps: makeDeps(futureIso),
      }),
    ).toMatchObject({ skipped: true, skipReason: "throttled" });

    // Previous local calendar day -> pulls
    const previousLocalDay = "2026-04-19T23:55:00.000Z";
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        deps: makeDeps(previousLocalDay),
      }),
    ).toMatchObject({ skipped: true, skipReason: "no_data", syncedAt: null });

    // Exactly 15 min ago -> pulls
    const exactBoundary = new Date(now.getTime() - NATIVE_SYNC_THROTTLE_MS).toISOString();
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        deps: makeDeps(exactBoundary),
      }),
    ).toMatchObject({ skipped: true, skipReason: "no_data", syncedAt: null });

    // Invalid timestamp -> pulls
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        deps: makeDeps("not-a-timestamp"),
      }),
    ).toMatchObject({ skipped: true, skipReason: "no_data", syncedAt: null });

    // force: true bypasses same-day throttle
    expect(
      await syncNativeWatchHealth({
        getFirebaseIdToken: async () => "jwt",
        timeZone: "UTC",
        force: true,
        deps: makeDeps(earlierSameDay),
      }),
    ).toMatchObject({ skipped: true, skipReason: "no_data", syncedAt: null });

    expect(queryAggregated).toHaveBeenCalledTimes(4);
    // 0-sample no_data pulls must NEVER mark watchConnected or lastSyncAt
    expect(setLastSyncAt).not.toHaveBeenCalled();
    expect(setWatchConnected).not.toHaveBeenCalled();
  });

  it("reads steps from the native reader with reset-hour days and falls back to hourly plugin totals", async () => {
    const now = new Date("2026-04-20T18:00:00.000Z"); // 11:00 PDT
    const okResponse = () =>
      new Response(JSON.stringify({ snapshotsUpserted: 1, workoutsUpserted: 0 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const makeDeps = (
      readDailySteps: NonNullable<
        NonNullable<Parameters<typeof syncNativeWatchHealth>[0]["deps"]>["readDailySteps"]
      >,
      queryAggregated: NonNullable<
        NonNullable<Parameters<typeof syncNativeWatchHealth>[0]["deps"]>["healthPlugin"]
      >["queryAggregated"],
      fetchFn: typeof fetch,
    ) => ({
      isNative: () => true,
      getPlatform: () => "ios" as const,
      healthPlugin: {
        ...baseHealthPlugin,
        queryAggregated,
        readSamples: vi.fn().mockResolvedValue({ samples: [] }),
        queryWorkouts: vi.fn().mockResolvedValue({ workouts: [] }),
      },
      getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
      getLastSyncAt: async () => null,
      setLastSyncAt: vi.fn().mockResolvedValue(undefined),
      setWatchConnected: vi.fn().mockResolvedValue(undefined),
      ensureToken: vi.fn().mockResolvedValue("ff_sync_ios"),
      fetchFn,
      now: () => now,
      readDailySteps,
    });

    // Native reader present: its reset-hour day bucket is used and the plugin is not asked for steps.
    const nativeQuery = vi.fn().mockResolvedValue({ samples: [] });
    const readDailySteps = vi
      .fn()
      .mockResolvedValue([
        { startDate: "2026-04-19T11:00:00.000Z", endDate: "2026-04-20T11:00:00.000Z", count: 8123 },
      ]);
    const fetchNative = vi.fn<typeof fetch>().mockResolvedValue(okResponse());
    await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "jwt",
      timeZone: "America/Los_Angeles",
      dayResetHour: 4,
      force: true,
      deps: makeDeps(readDailySteps, nativeQuery, fetchNative),
    });
    expect(readDailySteps).toHaveBeenCalledWith({
      startDate: "2026-04-14T11:00:00.000Z",
      endDate: now.toISOString(),
      timeZone: "America/Los_Angeles",
    });
    expect(nativeQuery).not.toHaveBeenCalled();
    const body = JSON.parse(String(fetchNative.mock.calls[0]?.[1]?.body));
    expect(JSON.stringify(body)).toContain('"2026-04-19"');
    expect(JSON.stringify(body)).toContain("8123");

    // Older native build without the reader: hourly plugin buckets keep reset-hour attribution.
    const fallbackQuery = vi.fn().mockResolvedValue({ samples: [] });
    await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "jwt",
      timeZone: "America/Los_Angeles",
      dayResetHour: 4,
      force: true,
      deps: makeDeps(async () => null, fallbackQuery, vi.fn<typeof fetch>()),
    });
    expect(fallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ dataType: "steps", bucket: "hour", aggregation: "sum" }),
    );
  });

  it("marks samples inside a hand-entered window of the same kind", () => {
    const windows = [
      {
        kind: "sleep" as const,
        startDate: "2026-04-20T01:00:00.000Z",
        endDate: "2026-04-20T09:00:00.000Z",
      },
      {
        kind: "workout" as const,
        startDate: "2026-04-20T12:00:00.000Z",
        endDate: "2026-04-20T12:30:00.000Z",
      },
    ];
    const sleep = markManual(
      [
        { startDate: "2026-04-20T02:00:00.000Z", endDate: "2026-04-20T03:00:00.000Z" }, // inside
        { startDate: "2026-04-21T02:00:00.000Z", endDate: "2026-04-21T03:00:00.000Z" }, // other night
        { startDate: "2026-04-20T12:00:00.000Z", endDate: "2026-04-20T12:30:00.000Z" }, // workout window, wrong kind
      ],
      windows,
      "sleep",
    );
    expect(sleep.map((x) => x.wasUserEntered === true)).toEqual([true, false, false]);
    const workouts = markManual(
      [{ startDate: "2026-04-20T12:00:00.400Z", endDate: "2026-04-20T12:30:00.000Z" }],
      windows,
      "workout",
    );
    expect(workouts[0]?.wasUserEntered).toBe(true);
    expect(markManual([{ startDate: "a", endDate: "b" }], null, "sleep")).toEqual([
      { startDate: "a", endDate: "b" },
    ]);
  });

  it("does not score a sleep session that the native layer reports as typed in by hand", async () => {
    const night = {
      dataType: "sleep" as const,
      startDate: "2026-04-19T06:00:00.000Z",
      endDate: "2026-04-19T13:00:00.000Z",
      value: 420,
      unit: "minute" as const,
      sleepState: "asleep" as const,
    };
    const run = async (manual: boolean) => {
      const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ snapshotsUpserted: 1, workoutsUpserted: 0 }), {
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
          getPlatform: () => "ios",
          healthPlugin: {
            ...baseHealthPlugin,
            queryAggregated: vi.fn().mockResolvedValue({ samples: [] }),
            readSamples: async (opts) =>
              opts.dataType === "sleep" ? { samples: [night] } : { samples: [] },
            queryWorkouts: vi.fn().mockResolvedValue({ workouts: [] }),
          },
          getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
          getLastSyncAt: async () => null,
          setLastSyncAt: vi.fn().mockResolvedValue(undefined),
          setWatchConnected: vi.fn().mockResolvedValue(undefined),
          ensureToken: vi.fn().mockResolvedValue("ff_sync_ios"),
          fetchFn,
          now: () => new Date("2026-04-20T12:00:00.000Z"),
          readDailySteps: async () => [],
          readManualEntries: async () =>
            manual ? [{ kind: "sleep", startDate: night.startDate, endDate: night.endDate }] : [],
        },
      });
      return fetchFn;
    };
    expect(await run(false)).toHaveBeenCalled();
    expect(await run(true)).not.toHaveBeenCalled();
  });

  it("reports a native step read failure as a steps read error", async () => {
    const res = await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "jwt",
      timeZone: "UTC",
      force: true,
      deps: {
        isNative: () => true,
        getPlatform: () => "android",
        healthPlugin: {
          ...baseHealthPlugin,
          queryAggregated: vi.fn(),
          readSamples: vi.fn().mockResolvedValue({ samples: [] }),
          queryWorkouts: vi.fn().mockResolvedValue({ workouts: [] }),
        },
        getApiBaseUrl: () => DEFAULT_PUBLIC_APP_ORIGIN,
        getLastSyncAt: async () => null,
        setLastSyncAt: vi.fn().mockResolvedValue(undefined),
        setWatchConnected: vi.fn().mockResolvedValue(undefined),
        ensureToken: vi.fn().mockResolvedValue("ff_sync_android"),
        fetchFn: vi.fn<typeof fetch>(),
        now: () => new Date("2026-04-20T12:00:00.000Z"),
        readDailySteps: vi.fn().mockRejectedValue(new Error("Health Connect is unavailable")),
      },
    }).catch((err: unknown) => err);
    expect(String(res)).toContain("Unable to read watch health data");
  });

  it("aligns rolling window to dayResetHour in timeZone, queries 7 descending HR buckets, and never reads exercise minutes or VO2 Max", async () => {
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
      iosReadSamples.mock.calls.some((call) =>
        ["exerciseTime", "vo2Max"].includes((call[0] as { dataType: string }).dataType),
      ),
    ).toBe(false);
    // Exercise ring minutes alone never make a synced day
    expect(fetchMock).not.toHaveBeenCalled();

    // Android never reads them either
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
        ensureToken: vi.fn().mockResolvedValue("ff_sync_android"),
        fetchFn: vi.fn<typeof fetch>(),
        now: () => now,
      },
    });
    expect(
      readSamples.mock.calls.some((call) =>
        ["exerciseTime", "vo2Max"].includes((call[0] as { dataType: string }).dataType),
      ),
    ).toBe(false);
  });

  it("filters HKWasUserEntered='1'/'yes' and undefined-stage sleep while keeping automatic negative controls", async () => {
    const configureBackgroundSync = vi.fn().mockResolvedValue(undefined);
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
        ensureToken: vi.fn().mockResolvedValue("ff_sync_tok"),
        fetchFn: fetchMock,
        now: () => now,
        configureBackgroundSync,
      },
    });

    // A successful sync hands the native background sync its token and day settings
    expect(configureBackgroundSync).toHaveBeenCalledWith({
      apiBaseUrl: DEFAULT_PUBLIC_APP_ORIGIN,
      token: "ff_sync_tok",
      timeZone: "UTC",
      dayResetHour: 0,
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
    expect(ensureToken).toHaveBeenNthCalledWith(
      2,
      expect.any(Function),
      true,
      "u-1",
      "ff_sync_expired",
    );
    // 401 rotation kept watchConnected true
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

describe("syncNativeWatchHealth read report", () => {
  it("reports per-type counts, writing apps, and read failures instead of swallowing them", async () => {
    const now = new Date("2026-12-21T18:00:00.000Z");
    const result = await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "firebase",
      timeZone: "UTC",
      force: true,
      deps: {
        isNative: () => true,
        getPlatform: () => "ios",
        healthPlugin: {
          isAvailable: async () => ({ available: true }),
          requestAuthorization: async () => ({
            readAuthorized: [],
            readDenied: [],
            writeAuthorized: [],
            writeDenied: [],
          }),
          openHealthConnectSettings: async () => undefined,
          queryAggregated: async () => ({
            samples: [
              {
                startDate: "2026-12-20T00:00:00.000Z",
                endDate: "2026-12-21T00:00:00.000Z",
                value: 9000,
                values: { sum: 9000 },
                unit: "count",
              },
            ],
          }),
          readSamples: async (opts: { dataType: HealthDataType }) => {
            if (opts.dataType === "sleep") throw new Error("Authorization not determined");
            if (opts.dataType === "restingHeartRate") {
              return {
                samples: [
                  {
                    dataType: "restingHeartRate",
                    value: 52,
                    unit: "bpm",
                    startDate: "2026-12-20T00:00:00.000Z",
                    endDate: "2026-12-20T23:59:00.000Z",
                    sourceName: "Connect",
                  },
                ],
              };
            }
            return { samples: [] };
          },
          queryWorkouts: async () => ({
            workouts: [
              {
                workoutType: "running",
                duration: 2700,
                startDate: "2026-12-20T15:30:00.000Z",
                endDate: "2026-12-20T16:15:00.000Z",
                sourceName: "Connect",
                platformId: "W-1",
              },
            ],
          }),
        } as never,
        getApiBaseUrl: () => "https://api.test",
        fetchFn: (async () =>
          new Response(JSON.stringify({ snapshotsUpserted: 1, workoutsUpserted: 1 }), {
            status: 200,
          })) as typeof fetch,
        getLastSyncAt: async () => null,
        setLastSyncAt: async () => undefined,
        setWatchConnected: async () => undefined,
        ensureToken: async () => "sync-token",
        now: () => now,
      },
    });

    const byType = new Map(result.readReport?.map((e) => [e.type, e]));
    expect(byType.get("steps")).toMatchObject({ count: 1, sources: [] });
    expect(byType.get("workouts")).toMatchObject({ count: 1, sources: ["Connect"] });
    expect(byType.get("restingHeartRate")).toMatchObject({ count: 1, sources: ["Connect"] });
    expect(byType.get("sleep")).toMatchObject({ count: 0, error: "Authorization not determined" });
    expect(byType.get("heartRate")).toMatchObject({ count: 0 });
    expect(byType.get("heartRate")?.error).toBeUndefined();
    // Exercise minutes and VO2 Max are not scored, so they are neither requested nor read
    expect([...byType.keys()].sort()).toEqual(
      ["heartRate", "restingHeartRate", "sleep", "steps", "workouts"].sort(),
    );
  });

  it("names who wrote steps, dates each type's newest record, and returns every synced day", async () => {
    // Mirrors a real Garmin-on-iPhone read: steps only from the phone, Garmin sleep and a workout, no heart rate.
    const now = new Date("2026-12-21T18:00:00.000Z");
    const result = await syncNativeWatchHealth({
      getFirebaseIdToken: async () => "firebase",
      timeZone: "UTC",
      force: true,
      deps: {
        isNative: () => true,
        getPlatform: () => "ios",
        healthPlugin: {
          isAvailable: async () => ({ available: true }),
          requestAuthorization: async () => ({
            readAuthorized: [],
            readDenied: [],
            writeAuthorized: [],
            writeDenied: [],
          }),
          openHealthConnectSettings: async () => undefined,
          queryAggregated: async () => ({
            samples: [
              {
                startDate: "2026-12-19T00:00:00.000Z",
                endDate: "2026-12-20T00:00:00.000Z",
                value: 6032,
                values: { sum: 6032 },
                unit: "count",
              },
              {
                startDate: "2026-12-20T00:00:00.000Z",
                endDate: "2026-12-21T00:00:00.000Z",
                value: 731,
                values: { sum: 731 },
                unit: "count",
              },
            ],
          }),
          readSamples: async (opts: { dataType: HealthDataType }) => {
            if (opts.dataType === "steps") {
              return {
                samples: [
                  {
                    dataType: "steps",
                    value: 120,
                    unit: "count",
                    startDate: "2026-12-20T18:00:00.000Z",
                    endDate: "2026-12-20T18:10:00.000Z",
                    sourceName: "Neils Iphone",
                  },
                  {
                    dataType: "steps",
                    value: 80,
                    unit: "count",
                    startDate: "2026-12-19T09:00:00.000Z",
                    endDate: "2026-12-19T09:10:00.000Z",
                    sourceName: "Neils Iphone",
                  },
                ],
              };
            }
            if (opts.dataType === "sleep") {
              return {
                samples: [
                  {
                    dataType: "sleep",
                    value: 480,
                    unit: "minute",
                    startDate: "2026-12-17T23:00:00.000Z",
                    endDate: "2026-12-18T07:00:00.000Z",
                    sleepState: "light",
                    sourceName: "Connect",
                  },
                ],
              };
            }
            return { samples: [] };
          },
          queryWorkouts: async () => ({
            workouts: [
              {
                workoutType: "walking",
                duration: 1204,
                startDate: "2026-12-19T00:28:33.000Z",
                endDate: "2026-12-19T00:48:37.000Z",
                sourceName: "Connect",
                platformId: "W-2",
              },
            ],
          }),
        } as never,
        getApiBaseUrl: () => "https://api.test",
        fetchFn: (async () =>
          new Response(JSON.stringify({ snapshotsUpserted: 3, workoutsUpserted: 1 }), {
            status: 200,
          })) as typeof fetch,
        getLastSyncAt: async () => null,
        setLastSyncAt: async () => undefined,
        setWatchConnected: async () => undefined,
        ensureToken: async () => "sync-token",
        now: () => now,
      },
    });

    const byType = new Map(result.readReport?.map((e) => [e.type, e]));
    expect(byType.get("steps")).toMatchObject({
      count: 2,
      sources: ["Neils Iphone"],
      latestAt: "2026-12-20T18:00:00.000Z",
    });
    expect(byType.get("sleep")).toMatchObject({
      count: 1,
      sources: ["Connect"],
      latestAt: "2026-12-17T23:00:00.000Z",
    });
    expect(byType.get("heartRate")).toMatchObject({ count: 0, sources: [] });
    expect(byType.get("heartRate")?.latestAt).toBeUndefined();

    const days = new Map(result.days?.map((d) => [d.localDate, d]));
    expect(days.get("2026-12-18")?.sleepMinutes).toBe(480);
    expect(days.get("2026-12-19")).toMatchObject({ steps: 6032, workoutCount: 1 });
    expect(days.get("2026-12-20")).toMatchObject({ steps: 731, sleepMinutes: 0, zone2Minutes: 0 });
  });
});
