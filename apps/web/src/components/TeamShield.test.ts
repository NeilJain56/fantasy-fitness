import type { PlayoffSeedMatchup } from "@fantasy-fitness/scoring-engine";
import { LEAGUE_MEDIAN_OPPONENT_ID } from "@fantasy-fitness/scoring-engine";
import { describe, expect, it } from "vitest";
import { isUnresolvedBracketBye, reportNameMailto } from "./StandingsView.js";
import {
  extractShieldInitials,
  formatSleepDuration,
  getTeamIdentity,
  LINEUP_SLOTS,
} from "./TeamShield.js";

const VALID_SHIELD_COLORS = new Set([
  "#0052A5",
  "#CC0000",
  "#157347",
  "#C2410C",
  "#334155",
  "#7F1D1D",
]);

describe("Broadcast TeamShield, Lineup Slots & Playoff Bye Display", () => {
  it("hashes userIds deterministically across curated WCAG-safe athletic colors and strips parentheticals", () => {
    const first = getTeamIdentity("u-maya", "Maya Lin");
    const second = getTeamIdentity("u-maya", "Maya Lin");
    expect(first).toEqual(second);
    expect(first.initials).toBe("ML");
    expect(first.bg).toMatch(/^#[0-9A-F]{6}$/);
    expect(first.trim).toMatch(/^#[0-9A-F]{6}$/);
    expect(VALID_SHIELD_COLORS.has(first.bg)).toBe(true);

    const sampleUsers = ["u-maya", "u-liam", "u-zoe", "u-noah", "u-kai", "u-you"];
    const uniqueBackgrounds = new Set(
      sampleUsers.map((uid) => {
        const id = getTeamIdentity(uid, uid);
        expect(VALID_SHIELD_COLORS.has(id.bg)).toBe(true);
        return id.bg;
      }),
    );
    // Reject hardcoded single-color implementations
    expect(uniqueBackgrounds.size).toBeGreaterThanOrEqual(4);

    expect(extractShieldInitials("You (Beta Captain)", "u-you")).toBe("YO");
    expect(extractShieldInitials("Alice", "u-alice")).toBe("AL");
    expect(extractShieldInitials("   ", "u-bob")).toBe("UB");
    expect(extractShieldInitials("---", "!")).toBe("FF");
  });

  it("uses fixed charcoal LM shield for League Median opponent", () => {
    const byId = getTeamIdentity(LEAGUE_MEDIAN_OPPONENT_ID, "League Median");
    expect(byId).toEqual({ initials: "LM", bg: "#374151", trim: "#9CA3AF" });

    const byFlag = getTeamIdentity("custom-median", "Ghost", true);
    expect(byFlag).toEqual({ initials: "LM", bg: "#374151", trim: "#9CA3AF" });
  });

  it("defines all 7 official fantasy football lineup slots with FLEX flagged", () => {
    expect(LINEUP_SLOTS.map((s) => s.slot)).toEqual([
      "STEP",
      "SLP",
      "Z2",
      "ACT",
      "STRK",
      "CRDO",
      "FLEX",
    ]);
    const flexSlots = LINEUP_SLOTS.filter((s) => s.isFlex);
    expect(flexSlots).toHaveLength(1);
    expect(flexSlots[0]?.slot).toBe("FLEX");
  });

  it("formats sleep durations into clean broadcast hours and minutes", () => {
    expect(formatSleepDuration(450)).toBe("7h 30m");
    expect(formatSleepDuration(480)).toBe("8h 00m");
    expect(formatSleepDuration(45)).toBe("45m");
    expect(formatSleepDuration(-5)).toBe("0m");
  });

  it("shows playoff FIRST-ROUND BYE only while awayUserId is unresolved and reveals advancing Semifinal opponents", () => {
    const unresolvedSemifinal: PlayoffSeedMatchup = {
      bracket: "championship",
      roundNumber: 2,
      weekNumber: 15,
      matchupId: "champ-r2-m1",
      label: "Semifinal 1",
      homeSeed: 1,
      homeUserId: "u-1",
      awaySeed: null,
      awayUserId: null,
      byeUserId: "u-1",
    };
    const advancedSemifinal: PlayoffSeedMatchup = {
      ...unresolvedSemifinal,
      awaySeed: 4,
      awayUserId: "u-4",
    };
    expect(isUnresolvedBracketBye(unresolvedSemifinal)).toBe(true);
    expect(isUnresolvedBracketBye(advancedSemifinal)).toBe(false);
  });
});

describe("reportNameMailto", () => {
  it("mails support with only the league id", () => {
    const href = reportNameMailto("lg_abc");
    expect(href.startsWith("mailto:support@playscrimmage.com?subject=")).toBe(true);
    expect(decodeURIComponent(href)).toContain("League ID: lg_abc");
  });
});
