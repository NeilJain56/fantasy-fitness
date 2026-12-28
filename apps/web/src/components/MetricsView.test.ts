import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  FIXTURE_USER_ID,
  fixtureDetail,
  fixtureMatchups,
  fixtureStandings,
} from "../lib/test-league-fixture.js";
import {
  isSyncedDay,
  MetricsView,
  type MetricsViewProps,
  summarizeWeek,
  weekDates,
} from "./MetricsView.js";

// The league fixture builds "this week" from the real clock at import time. On a Monday the week
// has no synced days yet, so pin the clock to a Thursday before the fixture loads
// (vi.hoisted runs ahead of the imports above).
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-17T17:00:00.000Z"));
});

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();
}

const week = Math.max(1, fixtureDetail.currentWeekNumber);

function renderMetrics(overrides: Partial<MetricsViewProps> = {}): string {
  return renderToStaticMarkup(
    createElement(MetricsView, {
      detail: fixtureDetail,
      currentWeekMatchups: fixtureMatchups(week),
      currentWeekNumber: week,
      standingsData: fixtureStandings(),
      currentUserId: FIXTURE_USER_ID,
      onLoadWeek: vi.fn(async () => null),
      ...overrides,
    }),
  );
}

describe("Metrics tab", () => {
  it("leads with this week's stats, a daily chart and a collapsed box score", () => {
    const html = renderMetrics();
    const text = stripTags(html);
    expect(text).toContain("This week");
    for (const label of ["Steps / day", "Sleep avg", "Zone 2", "Active"]) {
      expect(text, label).toContain(label);
    }
    expect(html).toContain('aria-label="Steps per day"');
    expect(html).toMatch(/<details class="metrics-boxscore">/);
    expect(text).toContain("Daily box score");
  });

  it("lists earlier weeks as collapsed rows, newest first", () => {
    if (week < 3) return;
    const html = renderMetrics();
    const rows = [...html.matchAll(/metrics-past-week">Week (\d+)</g)].map((m) => Number(m[1]));
    expect(rows.length).toBe(week - 1);
    expect(rows[0]).toBe(week - 1);
    expect(html).not.toMatch(/<details class="metrics-past" open/);
  });

  it("shows a start-of-season message before Week 1", () => {
    const text = stripTags(
      renderMetrics({ detail: { ...fixtureDetail, currentWeekNumber: 0 }, currentWeekNumber: 0 }),
    );
    expect(text).toContain("Your metrics start in Week 1");
  });

  it("summarizes a final week as a win or loss from your side", () => {
    const data = fixtureMatchups(week);
    const mine = data.matchups.find(
      (m) => m.home.userId === FIXTURE_USER_ID || m.away.userId === FIXTURE_USER_ID,
    );
    if (!mine) return;
    const finalWin = {
      ...data,
      matchups: [
        { ...mine, status: "final" as const, isTie: false, finalWinnerId: FIXTURE_USER_ID },
      ],
    };
    expect(summarizeWeek(week, finalWin, FIXTURE_USER_ID).result).toBe("W");
    expect(summarizeWeek(week, undefined, FIXTURE_USER_ID).status).toBe("bye");
  });

  it("leaves days with no data (like the rest of this week) out of the averages", () => {
    const data = fixtureMatchups(week);
    const mine = data.matchups.find(
      (m) => m.home.userId === FIXTURE_USER_ID || m.away.userId === FIXTURE_USER_ID,
    );
    const side = mine && (mine.home.userId === FIXTURE_USER_ID ? mine.home : mine.away);
    const first = side?.ownBreakdown?.dailyBreakdowns[0];
    if (!mine || !side?.ownBreakdown || !first) return;
    const emptyDay = { ...first, localDate: "2099-01-01", provenance: null, steps: 0 };
    expect(isSyncedDay(first)).toBe(true);
    expect(isSyncedDay(emptyDay)).toBe(false);
    const oneDay = {
      ...side,
      ownBreakdown: { ...side.ownBreakdown, dailyBreakdowns: [first, emptyDay] },
    };
    const html = renderMetrics({
      currentWeekMatchups: {
        ...data,
        matchups: [
          mine.home.userId === FIXTURE_USER_ID
            ? { ...mine, home: oneDay }
            : { ...mine, away: oneDay },
        ],
      },
    });
    expect(stripTags(html)).toContain(`Steps / day ${first.steps.toLocaleString()}`);
  });

  it("builds the week's seven local dates", () => {
    expect(weekDates("2026-12-28")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(weekDates("bad")).toEqual([]);
  });
});
