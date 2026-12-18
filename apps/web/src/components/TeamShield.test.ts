import { LEAGUE_MEDIAN_OPPONENT_ID } from "@fantasy-fitness/scoring-engine";
import { describe, expect, it } from "vitest";
import {
  extractShieldInitials,
  formatSleepDuration,
  getTeamIdentity,
  LINEUP_SLOTS,
} from "./TeamShield.js";

describe("Broadcast TeamShield & Lineup Slots", () => {
  it("generates deterministic WCAG-safe athletic colors and strips parentheticals from initials", () => {
    const first = getTeamIdentity("demo-maya", "Maya Lin");
    const second = getTeamIdentity("demo-maya", "Maya Lin");
    expect(first).toEqual(second);
    expect(first.initials).toBe("ML");

    expect(extractShieldInitials("You (Beta Captain)", "demo-you")).toBe("YO");
    expect(extractShieldInitials("Alice", "u-alice")).toBe("AL");
    expect(extractShieldInitials("   ", "u-bob")).toBe("UB");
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
});
