import { describe, expect, it } from "vitest";
import {
  addCalendarDays,
  buildSeasonWeeks,
  getLocalDateInTimeZone,
  getMatchupWindowStatus,
  getMondayOnOrBefore,
  isLocalDateInWeek,
  isTimestampInWeek,
  isValidLocalDate,
  isValidTimeZone,
  localDateTimeToUtcIso,
} from "./index.js";

describe("calendar validation & date helpers", () => {
  it("validates real calendar dates and rejects invalid leap/month dates", () => {
    expect(isValidLocalDate("2026-03-08")).toBe(true);
    expect(isValidLocalDate("2024-02-29")).toBe(true);
    expect(isValidLocalDate("2026-02-29")).toBe(false);
    expect(isValidLocalDate("2026-13-01")).toBe(false);
    expect(isValidLocalDate("2026-3-8")).toBe(false);
    expect(isValidLocalDate("2026-04-31")).toBe(false);
  });

  it("validates IANA timezones", () => {
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("America/Los_Angeles")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone("Mars/Olympus_Mons")).toBe(false);
  });

  it("anchors any mid-week start date to its ISO Monday (directly and via buildSeasonWeeks)", () => {
    expect(getMondayOnOrBefore("2026-03-04")).toBe("2026-03-02");
    expect(getMondayOnOrBefore("2026-03-08")).toBe("2026-03-02");
    expect(getMondayOnOrBefore("2026-03-02")).toBe("2026-03-02");

    const weeks = buildSeasonWeeks({
      seasonStartDate: "2026-03-04",
      totalWeeks: 1,
      timeZone: "UTC",
    });
    expect(weeks[0]?.startLocalDate).toBe("2026-03-02");
    expect(weeks[0]?.endLocalDate).toBe("2026-03-08");
  });

  it("adds calendar days safely across month and leap boundaries", () => {
    expect(addCalendarDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addCalendarDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addCalendarDays("2026-01-01", -1)).toBe("2025-12-31");
  });
});

describe("DST-safe IANA timezone season weeks", () => {
  it("computes 167h spring-forward week and exact late-Sunday vs early-Monday boundaries", () => {
    const weeks = buildSeasonWeeks({
      seasonStartDate: "2026-03-02",
      totalWeeks: 2,
      timeZone: "America/New_York",
      statCorrectionHours: 36,
    });

    const week1 = weeks[0];
    const week2 = weeks[1];
    expect(week1).toBeDefined();
    expect(week2).toBeDefined();
    if (!week1 || !week2) return;

    expect(week1.startLocalDate).toBe("2026-03-02");
    expect(week1.endLocalDate).toBe("2026-03-08");
    expect(week1.localDates).toEqual([
      "2026-03-02",
      "2026-03-03",
      "2026-03-04",
      "2026-03-05",
      "2026-03-06",
      "2026-03-07",
      "2026-03-08",
    ]);
    expect(week1.windowStartUtc).toBe("2026-03-02T05:00:00.000Z");
    expect(week1.windowEndUtc).toBe("2026-03-09T04:00:00.000Z");
    expect(week1.durationHours).toBe(167);
    expect(week1.allyPickLockUtc).toBe("2026-03-02T05:00:00.000Z");
    expect(week1.statCorrectionEndsAtUtc).toBe("2026-03-10T16:00:00.000Z");

    expect(isTimestampInWeek("2026-03-09T03:59:59.000Z", week1)).toBe(true);
    expect(isTimestampInWeek("2026-03-09T03:59:59.000Z", week2)).toBe(false);
    expect(getLocalDateInTimeZone("2026-03-09T03:59:59.000Z", "America/New_York")).toBe(
      "2026-03-08",
    );

    expect(isTimestampInWeek("2026-03-09T04:00:00.000Z", week1)).toBe(false);
    expect(isTimestampInWeek("2026-03-09T04:00:00.000Z", week2)).toBe(true);
    expect(getLocalDateInTimeZone("2026-03-09T04:00:00.000Z", "America/New_York")).toBe(
      "2026-03-09",
    );
  });

  it("computes 169h fall-back week accurately in America/New_York", () => {
    const weeks = buildSeasonWeeks({
      seasonStartDate: "2026-10-26",
      totalWeeks: 1,
      timeZone: "America/New_York",
    });

    const week1 = weeks[0];
    expect(week1).toBeDefined();
    if (!week1) return;

    expect(week1.windowStartUtc).toBe("2026-10-26T04:00:00.000Z");
    expect(week1.windowEndUtc).toBe("2026-11-02T05:00:00.000Z");
    expect(week1.durationHours).toBe(169);
    expect(isLocalDateInWeek("2026-11-01", week1)).toBe(true);
    expect(isLocalDateInWeek("2026-11-02", week1)).toBe(false);
  });

  it("settles post-gap on midnight spring-forward DST zones like America/Havana", () => {
    const utcIso = localDateTimeToUtcIso("2026-03-08", 0, 0, 0, "America/Havana");
    expect(getLocalDateInTimeZone(utcIso, "America/Havana")).toBe("2026-03-08");
  });

  it("transitions matchup window status upcoming -> live -> correcting -> final", () => {
    const [week1] = buildSeasonWeeks({
      seasonStartDate: "2026-04-06",
      totalWeeks: 1,
      timeZone: "UTC",
      statCorrectionHours: 24,
    });
    expect(week1).toBeDefined();
    if (!week1) return;

    expect(getMatchupWindowStatus(week1, "2026-04-05T23:59:59.000Z")).toBe("upcoming");
    expect(getMatchupWindowStatus(week1, "2026-04-06T00:00:00.000Z")).toBe("live");
    expect(getMatchupWindowStatus(week1, "2026-04-12T23:59:59.000Z")).toBe("live");
    expect(getMatchupWindowStatus(week1, "2026-04-13T00:00:00.000Z")).toBe("correcting");
    expect(getMatchupWindowStatus(week1, "2026-04-13T23:59:59.000Z")).toBe("correcting");
    expect(getMatchupWindowStatus(week1, "2026-04-14T00:00:00.000Z")).toBe("final");
  });

  it("rejects out-of-range wall times, invalid timestamps, and corrupted WeekWindow bounds", () => {
    expect(() => localDateTimeToUtcIso("2026-04-06", 24, 0, 0, "UTC")).toThrow(RangeError);
    expect(() => getLocalDateInTimeZone("not-a-date", "UTC")).toThrow(RangeError);
    expect(() =>
      buildSeasonWeeks({ seasonStartDate: "2026-04-06", totalWeeks: 0, timeZone: "UTC" }),
    ).toThrow(RangeError);

    const [week1] = buildSeasonWeeks({
      seasonStartDate: "2026-04-06",
      totalWeeks: 1,
      timeZone: "UTC",
    });
    expect(week1).toBeDefined();
    if (!week1) return;

    const corrupted = { ...week1, statCorrectionEndsAtUtc: "invalid" };
    expect(() => getMatchupWindowStatus(corrupted, "2026-04-10T00:00:00.000Z")).toThrow(RangeError);
    expect(() =>
      isTimestampInWeek("2026-04-10T00:00:00.000Z", { ...week1, windowEndUtc: "bad" }),
    ).toThrow(RangeError);
  });
});
