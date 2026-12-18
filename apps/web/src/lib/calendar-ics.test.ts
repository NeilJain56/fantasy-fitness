import { describe, expect, it } from "vitest";
import { buildLeagueReminderIcs, formatUtcIsoToIcsStamp } from "./calendar-ics.js";

describe("calendar-ics RFC 5545 reminder builder", () => {
  it("formats CRLF-delimited VCALENDAR events with week-pinned alarms, standalone CR escaping, and sanitized metadata", () => {
    const ics = buildLeagueReminderIcs({
      leagueId: "lg_123",
      leagueName: "Pacers, West; Crew\rSub",
      weekNumber: 3,
      allyPickLockUtc: "2026-12-21T19:00:00.000Z",
      weekEndUtc: "2026-12-21T07:00:00.000Z",
      url: "https://fantasy-fitness.cloud.run",
      nowUtc: "2026-12-18T08:00:00.000Z",
    });

    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics).not.toMatch(/[^\r]\n/);
    expect(ics).not.toMatch(/\r(?!\n)/);
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("END:VCALENDAR");
    // Week-pinned UID event must NOT emit RRULE:FREQ=WEEKLY;BYDAY=SU because Monday UTC shifts US recurring alarms to Saturday night
    expect(ics).not.toContain("RRULE:FREQ=WEEKLY;BYDAY=SU");
    expect(ics).toContain("BEGIN:VALARM");
    expect(ics).toContain("SUMMARY:Pacers\\, West\\; Crew\\nSub: Week 3 Watch Sync & IR Lock");
    expect(ics).toContain("DTSTART:20261221T063000Z");
    expect(ics).toContain("DTEND:20261221T070000Z");
    expect(ics).toContain("DTSTART:20261221T183000Z");
    expect(ics).toContain("DTEND:20261221T190000Z");
    expect(ics).toContain("URL:https://fantasy-fitness.cloud.run");
  });

  it("strips or rejects CRLF-injected and non-HTTP URLs without breaking VCALENDAR structure", () => {
    const crlfUrl = buildLeagueReminderIcs({
      leagueId: "lg_sec",
      leagueName: "Safe League",
      weekNumber: 1,
      allyPickLockUtc: "2026-12-21T19:00:00.000Z",
      weekEndUtc: "2026-12-21T07:00:00.000Z",
      url: "https://fantasy-fitness.cloud.run\r\nMETHOD:CANCEL",
      nowUtc: "2026-12-18T08:00:00.000Z",
    });
    expect(crlfUrl).not.toContain("METHOD:CANCEL");
    expect(crlfUrl).not.toContain("URL:");

    const jsUrl = buildLeagueReminderIcs({
      leagueId: "lg_sec",
      leagueName: "Safe League",
      weekNumber: 1,
      allyPickLockUtc: "2026-12-21T19:00:00.000Z",
      weekEndUtc: "2026-12-21T07:00:00.000Z",
      url: "javascript:alert(1)",
      nowUtc: "2026-12-18T08:00:00.000Z",
    });
    expect(jsUrl).not.toContain("URL:");
    expect(jsUrl).not.toContain("javascript:alert");
  });

  it("throws clearly on invalid UTC timestamps in both stamp formatter and event builder", () => {
    expect(() => formatUtcIsoToIcsStamp("not-a-date")).toThrow(/Invalid UTC ISO/);
    expect(() =>
      buildLeagueReminderIcs({
        leagueId: "lg_bad",
        leagueName: "Bad League",
        weekNumber: 1,
        allyPickLockUtc: "2026-12-21T19:00:00.000Z",
        weekEndUtc: "invalid-date",
        nowUtc: "2026-12-18T08:00:00.000Z",
      }),
    ).toThrow(/Invalid UTC ISO/);
  });
});
