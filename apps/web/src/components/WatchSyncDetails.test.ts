import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SyncVerificationStatus } from "../lib/types.js";
import { getEmptyTypeHint, isPhoneOnlySteps, WatchSyncDetails } from "./WatchSyncDetails.js";

function text(html: string): string {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ")
    .trim();
}

describe("WatchSyncDetails diagnostics", () => {
  it("flags steps written only by a phone, not by a watch", () => {
    expect(isPhoneOnlySteps({ type: "steps", count: 7, sources: ["Neils Iphone"] })).toBe(true);
    expect(isPhoneOnlySteps({ type: "steps", count: 7, sources: ["iPhone", "Connect"] })).toBe(
      false,
    );
    expect(isPhoneOnlySteps({ type: "steps", count: 7, sources: [] })).toBe(false);
    expect(isPhoneOnlySteps({ type: "steps", count: 0, sources: ["iPhone"] })).toBe(false);
  });

  it("points Garmin users at Garmin Connect's Apple Health link, not only at permissions", () => {
    const hint = getEmptyTypeHint("apple_healthkit", "garmin");
    expect(hint).toContain("Garmin Connect");
    expect(hint).toContain("Data Sources & Access");
    expect(hint).toContain("Data Access & Devices → Fantasy Fitness");
    expect(getEmptyTypeHint("health_connect", "garmin")).toContain("Health Connect");
  });

  it("shows every synced day and the newest record per type, not just today", () => {
    const html = renderToStaticMarkup(
      createElement(WatchSyncDetails, {
        timezone: "UTC",
        selectedBrand: "garmin",
        syncStatus: { activeSource: "apple_healthkit" } as SyncVerificationStatus,
        readReport: [
          { type: "steps", count: 7, sources: ["Neils Iphone"] },
          {
            type: "sleep",
            count: 74,
            sources: ["Connect"],
            latestAt: "2026-12-17T23:00:00.000Z",
          },
          { type: "heartRate", count: 0, sources: [] },
        ],
        days: [
          {
            localDate: "2026-12-19",
            steps: 6032,
            sleepMinutes: 0,
            zone2Minutes: 0,
            activeMinutes: 35,
            workoutCount: 3,
          },
          {
            localDate: "2026-12-21",
            steps: 1464,
            sleepMinutes: 0,
            zone2Minutes: 0,
            activeMinutes: 0,
            workoutCount: 0,
          },
        ],
      }),
    );
    const out = text(html);
    // Latest day as big tiles, earlier days as small cards
    expect(out).toContain("Latest day · Mon, Dec 21");
    expect(html).toContain("settings-kpi-tile");
    expect(out).toContain("Earlier this week");
    expect(out).toContain("6,032 steps");
    expect(out).toContain("3 workouts");
    expect(html).not.toContain("<table");
    expect(out).toContain("6,032");
    expect(out).toContain("35m active");
    expect(out).toContain("newest");
    expect(out).toContain("Steps came only from your phone");
    expect(out).toContain("Garmin Connect");
    // Raw per-type list sits behind a closed toggle; unscored types are left out
    expect(html).toMatch(/<details class="advanced-sync-details pull-read-report">/);
    expect(html).not.toMatch(/<details[^>]*\bopen\b/);
    expect(out).toContain("What your watch sent");
    expect(out).not.toContain("Exercise minutes");
    expect(out).not.toContain("VO2 Max");
    // The 7-day table and warnings come before the toggle
    expect(out.indexOf("Earlier this week")).toBeLessThan(out.indexOf("What your watch sent"));
    expect(out.indexOf("Steps came only from your phone")).toBeLessThan(
      out.indexOf("What your watch sent"),
    );
    // Newest day listed first
    expect(out.indexOf("1,464")).toBeLessThan(out.indexOf("6,032"));
  });
});
