import { describe, expect, it, vi } from "vitest";
import { getMyMetrics } from "./api.js";
import {
  buildAllyHypeMessage,
  buildJoinShareUrl,
  COMMON_TIMEZONES,
  describeSyncTrust,
  extractJoinCodeFromSearch,
  extractTabFromSearch,
  formatCalendarDate,
  formatCalendarRange,
  formatIrPassCount,
  formatLocalDateTime,
  formatLockCountdown,
  formatShortLocalDate,
  getDefaultSeasonStartMonday,
  getTimeZoneOptions,
  getTodayLocalDate,
  hoursMinutesToSleepMinutes,
  isDemoHostLocation,
  isInAppWebView,
  resolvePersonalLedgerRows,
  runWithFreshToken,
  shouldAutoEnterLeague,
  sleepMinutesToHoursMinutes,
} from "./mvp-helpers.js";

describe("MVP web helpers", () => {
  it("keeps Monday today and advances Tue-Sun to upcoming Monday in league timezone", () => {
    expect(getDefaultSeasonStartMonday("UTC", new Date("2026-04-06T15:00:00.000Z"))).toBe(
      "2026-04-06",
    );
    expect(getDefaultSeasonStartMonday("UTC", new Date("2026-04-08T15:00:00.000Z"))).toBe(
      "2026-04-13",
    );
    expect(getDefaultSeasonStartMonday("UTC", new Date("2026-04-12T15:00:00.000Z"))).toBe(
      "2026-04-13",
    );

    expect(
      getDefaultSeasonStartMonday("America/Los_Angeles", new Date("2026-04-13T06:00:00.000Z")),
    ).toBe("2026-04-13");
    expect(getTodayLocalDate("America/Los_Angeles", new Date("2026-04-13T06:00:00.000Z"))).toBe(
      "2026-04-12",
    );
  });

  it("formats Ally Flex lock countdowns cleanly before and after lock boundary", () => {
    const lockIso = "2026-04-13T07:00:00.000Z";
    expect(formatLockCountdown(lockIso, new Date("2026-04-11T05:00:00.000Z"))).toMatchObject({
      locked: false,
      label: "Locks in 2d 2h",
      shortLabel: "2d 2h",
    });
    expect(formatLockCountdown(lockIso, new Date("2026-04-13T05:30:00.000Z"))).toMatchObject({
      locked: false,
      label: "Locks in 1h 30m",
      shortLabel: "1h 30m",
    });
    expect(formatLockCountdown(lockIso, new Date("2026-04-13T06:59:30.000Z"))).toMatchObject({
      locked: false,
      label: "Locks in <1m",
      shortLabel: "<1m",
    });
    expect(formatLockCountdown(lockIso, new Date("2026-04-13T07:00:00.000Z"))).toMatchObject({
      locked: true,
      msRemaining: 0,
      label: "Locked",
    });
  });

  it("converts sleep hours and minutes round-trip safely and clamps out-of-range inputs", () => {
    expect(hoursMinutesToSleepMinutes(7, 35)).toBe(455);
    expect(sleepMinutesToHoursMinutes(455)).toEqual({ hours: 7, minutes: 35 });
    expect(hoursMinutesToSleepMinutes(24, 30)).toBe(1440);
    expect(hoursMinutesToSleepMinutes(-2, -10)).toBe(0);
    expect(sleepMinutesToHoursMinutes(1600)).toEqual({ hours: 24, minutes: 0 });
  });

  it("parses and builds shareable ?join= URLs, hype messages, calendar dates, and timezone lists", () => {
    expect(extractJoinCodeFromSearch("?foo=bar&join=%20ff_inv_abc123%20")).toBe("ff_inv_abc123");
    expect(extractJoinCodeFromSearch("?join=")).toBeNull();
    expect(buildJoinShareUrl("https://fantasy-fitness.cloud.run/", "ff_inv_abc+1")).toBe(
      "https://fantasy-fitness.cloud.run/?join=ff_inv_abc%2B1",
    );

    const hype = buildAllyHypeMessage({
      targetName: "Maya Lin",
      metricLabel: "Sleep Recovery",
      leagueName: "Sunday Striders",
      weekNumber: 3,
    });
    expect(hype).toContain("Maya Lin");
    expect(hype).toContain("Sleep Recovery");
    expect(hype).toContain("Week 3");

    expect(COMMON_TIMEZONES.some((tz) => tz.value === "America/Phoenix")).toBe(true);
    expect(getTimeZoneOptions("America/Phoenix")).toHaveLength(COMMON_TIMEZONES.length);
    const customOpts = getTimeZoneOptions("Pacific/Auckland");
    expect(customOpts[0]?.value).toBe("Pacific/Auckland");
    expect(formatLocalDateTime("2026-04-13T12:00:00.000Z", "UTC")).toContain("Apr");
    expect(formatShortLocalDate("2026-04-13T12:00:00.000Z", "UTC")).toContain("Apr");
    expect(formatCalendarDate("2026-12-17")).toBe("Thu, Dec 17");
    expect(formatCalendarRange("2026-12-14", "2026-12-20")).toBe("Dec 14 – Dec 20");
    expect(formatIrPassCount(1)).toBe("1 pass");
    expect(formatIrPassCount(0)).toBe("0 passes");
    expect(formatIrPassCount(2)).toBe("2 passes");
  });

  it("detects embedded in-app WebViews and classifies non-biometric SyncTrust tiers", () => {
    expect(
      isInAppWebView(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/22B83 Instagram 350.0.0",
      ),
    ).toBe(true);
    expect(
      isInAppWebView(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/130.0.0.0",
      ),
    ).toBe(true);
    expect(
      isInAppWebView(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1 Version/18.0",
      ),
    ).toBe(false);

    expect(
      describeSyncTrust({
        tier: "verified_oauth",
        oauthDays: 3,
        watchDays: 2,
        manualDays: 0,
        patchedDays: 0,
        simulatorDays: 0,
        scoredDays: 5,
      }),
    ).toMatchObject({
      label: "VERIFIED WATCH",
      stampClass: "stamp stamp-turf",
      detail: "5d verified watch sync",
    });
    expect(
      describeSyncTrust({
        tier: "hybrid",
        oauthDays: 1,
        watchDays: 2,
        patchedDays: 2,
        manualDays: 1,
        simulatorDays: 0,
        scoredDays: 6,
      }),
    ).toMatchObject({
      label: "HYBRID",
      stampClass: "stamp stamp-navy",
      detail: "3d watch · 2d patched · 1d manual",
    });
    expect(
      describeSyncTrust({
        tier: "manual_only",
        oauthDays: 0,
        watchDays: 0,
        patchedDays: 0,
        manualDays: 4,
        simulatorDays: 0,
        scoredDays: 4,
      }),
    ).toMatchObject({ label: "MANUAL", stampClass: "stamp stamp-correcting" });
    expect(describeSyncTrust(undefined, true)).toMatchObject({
      label: "LEAGUE BENCHMARK",
      stampClass: "stamp stamp-dark",
    });
  });

  it("deduplicates multi-source ledger snapshots by provenance and maps evening workouts in local timezone", () => {
    const resolved = resolvePersonalLedgerRows({
      timeZone: "America/Los_Angeles",
      snapshots: [
        { userId: "u1", localDate: "2026-12-17", steps: 4200, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-17", steps: 11200, provenance: "shortcut" },
        { userId: "u1", localDate: "2026-12-17", steps: 12100, provenance: "watch" },
        { userId: "u1", localDate: "2026-12-16", steps: 9100, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-15", steps: 8000, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-14", steps: 7500, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-13", steps: 7200, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-12", steps: 6900, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-11", steps: 6400, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-10", steps: 5000, provenance: "manual" },
      ],
      workouts: [{ startedAt: "2026-12-17T04:00:00.000Z", durationSec: 2700 }],
      maxDays: 7,
    });

    expect(resolved).toHaveLength(7);
    expect(resolved[0]?.snapshot.localDate).toBe("2026-12-17");
    expect(resolved[0]?.snapshot.provenance).toBe("watch");
    expect(resolved[0]?.snapshot.steps).toBe(12100);
    expect(resolved[0]?.workoutCount).toBe(0);
    expect(resolved[0]?.workoutMinutes).toBe(0);

    expect(resolved[1]?.snapshot.localDate).toBe("2026-12-16");
    expect(resolved[1]?.workoutCount).toBe(1);
    expect(resolved[1]?.workoutMinutes).toBe(45);
    expect(resolved[6]?.snapshot.localDate).toBe("2026-12-11");
  });

  it("maps GET /api/me/metrics timeZone query and window.localDates cleanly to from/to", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          window: {
            weekNumber: 1,
            localDates: ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-20"],
          },
          snapshots: [],
          workouts: [],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    try {
      const res = await getMyMetrics("tok-test", { timeZone: "America/Los_Angeles" });
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/me/metrics?timeZone=America%2FLos_Angeles",
        expect.objectContaining({
          headers: expect.objectContaining({ authorization: "Bearer tok-test" }),
        }),
      );
      expect(res.from).toBe("2026-12-14");
      expect(res.to).toBe("2026-12-20");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("auto-enters a league only for signed-in members landing on the bare app root", () => {
    const base = { pathname: "/", search: "", isDemoHost: false, leagueCount: 2 };
    expect(shouldAutoEnterLeague(base)).toBe(true);
    expect(shouldAutoEnterLeague({ ...base, leagueCount: 0 })).toBe(false);
    expect(shouldAutoEnterLeague({ ...base, isDemoHost: true })).toBe(false);
    expect(shouldAutoEnterLeague({ ...base, search: "?tab=leagues" })).toBe(false);
    expect(shouldAutoEnterLeague({ ...base, search: "?join=ff_inv_abc" })).toBe(false);
    expect(shouldAutoEnterLeague({ ...base, pathname: "/oauth/callback" })).toBe(false);
    expect(shouldAutoEnterLeague({ ...base, search: "?utm_source=site" })).toBe(true);
  });

  it("extracts allowlisted ?tab= values safely, coexists with ?join=, and rejects unknown/prototype keys", () => {
    expect(extractTabFromSearch("?tab=matchup")).toBe("matchup");
    expect(extractTabFromSearch("?tab=ally-sync")).toBe("ally-sync");
    expect(extractTabFromSearch("?tab=standings")).toBe("standings");
    expect(extractTabFromSearch("?tab=leagues")).toBe("leagues");

    expect(extractTabFromSearch("?tab=%20LEAGUES%20")).toBe("leagues");
    expect(extractTabFromSearch("?tab=Ally-Sync")).toBe("ally-sync");
    expect(extractTabFromSearch("?tab=  Standings  ")).toBe("standings");

    const tabFirst = "?tab=leagues&join=ff_inv_AbC-12_xYz";
    expect(extractTabFromSearch(tabFirst)).toBe("leagues");
    expect(extractJoinCodeFromSearch(tabFirst)).toBe("ff_inv_AbC-12_xYz");

    const joinFirst = "?join=ff_inv_AbC-12_xYz&tab=ally-sync";
    expect(extractTabFromSearch(joinFirst)).toBe("ally-sync");
    expect(extractJoinCodeFromSearch(joinFirst)).toBe("ff_inv_AbC-12_xYz");

    expect(extractTabFromSearch("")).toBeNull();
    expect(extractTabFromSearch("?")).toBeNull();
    expect(extractTabFromSearch("?tab=")).toBeNull();
    expect(extractTabFromSearch("?tab=%20%20")).toBeNull();
    expect(extractTabFromSearch("?join=ff_inv_abc")).toBeNull();
    expect(extractTabFromSearch("?tab=settings")).toBe("settings");
    expect(extractTabFromSearch("?tab=billing")).toBeNull();
    expect(extractTabFromSearch("?tab=sync")).toBeNull();
    expect(extractTabFromSearch("?tab=__proto__")).toBeNull();
    expect(extractTabFromSearch("?tab=constructor")).toBeNull();
    expect(extractTabFromSearch("?tab=prototype")).toBeNull();
    expect(extractTabFromSearch("?tab=toString")).toBeNull();
    expect(extractTabFromSearch("?tab=hasOwnProperty")).toBeNull();
    expect(extractTabFromSearch("?TAB=leagues")).toBeNull();
    expect(extractTabFromSearch("?tab=standings&tab=leagues")).toBe("standings");
    expect(extractTabFromSearch("?tab=invalid&tab=leagues")).toBeNull();
    expect(extractTabFromSearch("?tab=%E0%A4%A")).toBeNull();
  });

  it("detects dedicated demo host and local ?demo=1 mode safely", () => {
    expect(isDemoHostLocation("demo.fantasyfitness.club", "")).toBe(true);
    expect(isDemoHostLocation("try-fantasy-fitness.cloud.run", "")).toBe(true);
    expect(isDemoHostLocation("demo-fantasy-fitness.cloud.run", "")).toBe(true);
    expect(isDemoHostLocation("custom.example", "", "demo")).toBe(true);
    expect(isDemoHostLocation("app.fantasyfitness.club", "", "demo")).toBe(false);
    expect(isDemoHostLocation("fantasy-fitness.cloud.run", "", "demo")).toBe(false);
    expect(isDemoHostLocation("app.fantasyfitness.club", "?demo=1", "app")).toBe(false);
    expect(isDemoHostLocation("fantasy-fitness.cloud.run", "?demo=1", "app")).toBe(false);
    expect(isDemoHostLocation("localhost", "?demo=1")).toBe(true);
    expect(isDemoHostLocation("127.0.0.1", "?demo=1")).toBe(true);
    expect(isDemoHostLocation("localhost", "?demo=1", "app", { isNative: true })).toBe(false);
    expect(isDemoHostLocation("127.0.0.1", "")).toBe(false);
    expect(isDemoHostLocation("localhost", "?demo=true")).toBe(false);
  });

  it("runWithFreshToken retries once on 401, rethrows non-401 immediately, and stops on double 401", async () => {
    const getToken = vi.fn(async (forceRefresh?: boolean) => (forceRefresh ? "fresh" : "stale"));
    const isUnauth = (err: unknown) => err instanceof Error && err.message === "401";

    // Recovers once on 401
    let calls = 0;
    const recovered = await runWithFreshToken(
      getToken,
      async (tok) => {
        calls += 1;
        if (tok === "stale") throw new Error("401");
        return `ok:${tok}`;
      },
      isUnauth,
    );
    expect(recovered).toBe("ok:fresh");
    expect(calls).toBe(2);
    expect(getToken).toHaveBeenNthCalledWith(1);
    expect(getToken).toHaveBeenNthCalledWith(2, true);

    // Does not retry non-401
    getToken.mockClear();
    await expect(
      runWithFreshToken(
        getToken,
        async () => {
          throw new Error("500");
        },
        isUnauth,
      ),
    ).rejects.toThrow("500");
    expect(getToken).toHaveBeenCalledTimes(1);

    // Stops after 1 retry on consecutive 401s
    getToken.mockClear();
    await expect(
      runWithFreshToken(
        getToken,
        async () => {
          throw new Error("401");
        },
        isUnauth,
      ),
    ).rejects.toThrow("401");
    expect(getToken).toHaveBeenCalledTimes(2);
  });
});
