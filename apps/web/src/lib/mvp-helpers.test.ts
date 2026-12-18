import { describe, expect, it, vi } from "vitest";
import { getMyMetrics } from "./api.js";
import {
  buildAllyHypeMessage,
  buildJoinShareUrl,
  COMMON_TIMEZONES,
  extractJoinCodeFromSearch,
  formatLocalDateTime,
  formatLockCountdown,
  getDefaultSeasonStartMonday,
  getTimeZoneOptions,
  getTodayLocalDate,
  hoursMinutesToSleepMinutes,
  resolvePersonalLedgerRows,
  sleepMinutesToHoursMinutes,
} from "./mvp-helpers.js";

describe("MVP web helpers", () => {
  it("keeps Monday today and advances Tue-Sun to upcoming Monday in league timezone", () => {
    // 2026-04-06 is Monday; 2026-04-08 is Wednesday; 2026-04-12 is Sunday
    expect(getDefaultSeasonStartMonday("UTC", new Date("2026-04-06T15:00:00.000Z"))).toBe(
      "2026-04-06",
    );
    expect(getDefaultSeasonStartMonday("UTC", new Date("2026-04-08T15:00:00.000Z"))).toBe(
      "2026-04-13",
    );
    expect(getDefaultSeasonStartMonday("UTC", new Date("2026-04-12T15:00:00.000Z"))).toBe(
      "2026-04-13",
    );

    // Respects local timezone boundary (Sunday 11 PM PT is Monday UTC)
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

  it("parses and builds shareable ?join= URLs, hype messages, and timezone lists", () => {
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
    expect(hype).toContain("WEEK 3");

    expect(getTimeZoneOptions("America/Los_Angeles")).toHaveLength(COMMON_TIMEZONES.length);
    const customOpts = getTimeZoneOptions("America/Phoenix");
    expect(customOpts[0]?.value).toBe("America/Phoenix");
    expect(formatLocalDateTime("2026-04-13T12:00:00.000Z", "UTC")).toContain("Apr");
  });

  it("deduplicates multi-source ledger snapshots by provenance and maps evening workouts in local timezone", () => {
    const resolved = resolvePersonalLedgerRows({
      timeZone: "America/Los_Angeles",
      snapshots: [
        { userId: "u1", localDate: "2026-12-17", steps: 4200, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-17", steps: 11200, provenance: "shortcut" },
        { userId: "u1", localDate: "2026-12-16", steps: 9100, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-15", steps: 8000, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-14", steps: 7500, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-13", steps: 7200, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-12", steps: 6900, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-11", steps: 6400, provenance: "manual" },
        { userId: "u1", localDate: "2026-12-10", steps: 5000, provenance: "manual" },
      ],
      workouts: [
        // 2026-12-17 04:00:00Z is Dec 16 at 8 PM PST in America/Los_Angeles
        { startedAt: "2026-12-17T04:00:00.000Z", durationSec: 2700 },
      ],
      maxDays: 7,
    });

    expect(resolved).toHaveLength(7);
    expect(resolved[0]?.snapshot.localDate).toBe("2026-12-17");
    expect(resolved[0]?.snapshot.provenance).toBe("shortcut");
    expect(resolved[0]?.snapshot.steps).toBe(11200);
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
});
