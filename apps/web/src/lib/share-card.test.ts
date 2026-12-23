import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildMatchupSharePayload,
  buildShareSummaryText,
  SHARE_CARD_FOOTER_TEXT,
} from "./share-card.js";
import type { SideScore } from "./types.js";

describe("matchup 9:16 share card payload and summary", () => {
  it("builds broadcast share payload with SyncTrust stamps and excludes opponent daily biometrics", () => {
    const names: Record<string, string> = {
      "u-you": "You (Beta Captain)",
      "u-opp": "Jordan Vance",
      "u-ally": "Maya Lin",
    };

    const mySide: SideScore = {
      userId: "u-you",
      isLeagueMedian: false,
      allyFlex: {
        valid: true,
        pick: {
          pickerId: "u-you",
          targetUserId: "u-ally",
          opponentUserId: "u-opp",
          metricCategory: "sleep",
        },
        targetUserId: "u-ally",
        metricCategory: "sleep",
        points: 11.5,
      },
      irPassApplied: false,
      irPassFloorPoints: 0,
      totalPoints: 70,
      ownBreakdown: {
        userId: "u-you",
        weekNumber: 3,
        rulesetVersion: 1,
        categories: { steps: 30, sleep: 10, zone2Minutes: 8.5, activeMinutes: 10 },
        consistencyStreakDays: 5,
        consistencyBonusPoints: 5,
        cardioTrendPoints: 0,
        ownTotalPoints: 58.5,
        resolvedDayCount: 5,
        syncTrust: {
          tier: "verified_oauth",
          oauthDays: 4,
          watchDays: 1,
          patchedDays: 0,
          manualDays: 0,
          simulatorDays: 0,
          scoredDays: 5,
        },
        dailyBreakdowns: [
          {
            localDate: "2026-12-14",
            source: "strava",
            steps: 14231,
            sleepMinutes: 465,
            zone2Minutes: 35,
            activeMinutes: 48,
            qualifyingWorkoutCount: 1,
            stepsPoints: 7,
            sleepPoints: 3.5,
            activePoints: 2,
            workoutBonusPoints: 2,
            isConsistencyDay: true,
            provenance: "oauth",
            dailyTotalPoints: 14.5,
          },
        ],
      },
    };

    const oppSide: SideScore = {
      userId: "u-opp",
      isLeagueMedian: false,
      allyFlex: {
        valid: false,
        pick: null,
        targetUserId: null,
        metricCategory: null,
        points: 0,
      },
      irPassApplied: true,
      irPassFloorPoints: 50,
      totalPoints: 50,
      ownBreakdown: {
        userId: "u-opp",
        weekNumber: 3,
        rulesetVersion: 1,
        categories: { steps: 25, sleep: 10, zone2Minutes: 5, activeMinutes: 10 },
        consistencyStreakDays: 4,
        consistencyBonusPoints: 0,
        cardioTrendPoints: 0,
        ownTotalPoints: 50,
        resolvedDayCount: 4,
        syncTrust: {
          tier: "hybrid",
          oauthDays: 2,
          watchDays: 1,
          patchedDays: 1,
          manualDays: 0,
          simulatorDays: 0,
          scoredDays: 4,
        },
        dailyBreakdowns: [],
      },
    };

    const payload = buildMatchupSharePayload({
      leagueName: "Sunday Slayers",
      weekNumber: 3,
      status: "live",
      dateRangeLabel: "Dec 14 – Dec 20",
      mySide,
      oppSide,
      myWinProbPct: 78,
      getName: (uid) => names[uid] ?? uid,
    });

    expect(payload.myTeam.syncTrustLabel).toBe("VERIFIED WATCH");
    expect(payload.oppTeam.syncTrustLabel).toBe("HYBRID");
    expect(payload.oppTeam.irPassApplied).toBe(true);
    expect(payload.myTeam.allyLabel).toBe("Maya Lin (+11.5)");

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("14231");
    expect(serialized).not.toContain("465");
    expect(serialized).not.toContain("sleepMinutes");
    expect(serialized).not.toContain("dailyBreakdowns");

    const text = buildShareSummaryText(payload);
    expect(text).toContain("Week 3");
    expect(text).toContain("70.0 vs Jordan Vance 50.0");
    expect(text).toContain("Leading by 20.0 pts");

    const medianPayload = buildMatchupSharePayload({
      leagueName: "Sunday Slayers",
      weekNumber: 3,
      status: "final",
      dateRangeLabel: "Dec 14 – Dec 20",
      mySide: oppSide, // no ally pick drafted, 50.0 pts
      oppSide: { ...mySide, isLeagueMedian: true, totalPoints: 70.0 },
      myWinProbPct: 0,
      getName: (uid) => (uid === "u-you" ? "League Median" : (names[uid] ?? uid)),
    });
    expect(medianPayload.myTeam.allyLabel).toBe("No FLEX Drafted");
    expect(medianPayload.oppTeam.allyLabel).toBe("Benchmark Lineup");
    expect(buildShareSummaryText(medianPayload)).toContain("Chasing by 20.0 pts");

    const tiedPayload = buildMatchupSharePayload({
      leagueName: "Sunday Slayers",
      weekNumber: 3,
      status: "live",
      dateRangeLabel: "Dec 14 – Dec 20",
      mySide: { ...mySide, totalPoints: 50.0 },
      oppSide,
      myWinProbPct: 50,
      getName: (uid) => names[uid] ?? uid,
    });
    expect(buildShareSummaryText(tiedPayload)).toContain("All squared up");
    expect(SHARE_CARD_FOOTER_TEXT).toBe("playscrimmage.com · Weekly Wearable Fitness League");
  });
});

describe("share card file", () => {
  it("names the downloaded image after Scrimmage, not the old brand", () => {
    const source = readFileSync(new URL("./share-card.ts", import.meta.url), "utf8");
    expect(source).toContain("`scrimmage-week-");
    expect(source).not.toContain("fantasy-fitness-week");
  });
});
