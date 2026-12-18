import {
  type DailyMetricSnapshot,
  DEFAULT_SCORING_RULESET,
  SCORING_PRESETS,
  type ScoringPresetId,
  scoreUserWeek,
  type WeekWindow,
} from "@fantasy-fitness/scoring-engine";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildInviteRedeemUrl,
  buildLiveDemoUrl,
  buildPrivacyUrl,
  buildStartLeagueUrl,
  computeInteractiveWeekPreview,
  DEFAULT_APP_BASE_URL,
  isInAppWebView,
  parseInviteCodeInput,
  resolveAppBaseUrl,
  sanitizeAppBaseUrl,
} from "./marketing-helpers.js";

const TEST_WEEK_WINDOW: WeekWindow = {
  weekNumber: 3,
  startLocalDate: "2026-12-14",
  endLocalDate: "2026-12-20",
  localDates: [
    "2026-12-14",
    "2026-12-15",
    "2026-12-16",
    "2026-12-17",
    "2026-12-18",
    "2026-12-19",
    "2026-12-20",
  ],
  windowStartUtc: "2026-12-14T00:00:00.000Z",
  windowEndUtc: "2026-12-21T00:00:00.000Z",
  allyPickLockUtc: "2026-12-14T00:00:00.000Z",
  statCorrectionEndsAtUtc: "2026-12-22T00:00:00.000Z",
  durationHours: 168,
};

describe("marketing app URL sanitization & builders", () => {
  const originalConfig = (globalThis as Record<string, unknown>).__FF_MARKETING_CONFIG__;
  const originalWindow = (globalThis as Record<string, unknown>).window;

  afterEach(() => {
    if (originalConfig === undefined) {
      delete (globalThis as Record<string, unknown>).__FF_MARKETING_CONFIG__;
    } else {
      (globalThis as Record<string, unknown>).__FF_MARKETING_CONFIG__ = originalConfig;
    }
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
  });

  it("validates strict app base URLs and strips path/query/hash", () => {
    expect(DEFAULT_APP_BASE_URL).toBe("https://fantasy-fitness.cloud.run");
    expect(sanitizeAppBaseUrl("https://app.example.com/some/path?x=1#frag")).toBe(
      "https://app.example.com",
    );
    expect(sanitizeAppBaseUrl("  https://fantasy-fitness.cloud.run/  ")).toBe(
      "https://fantasy-fitness.cloud.run",
    );

    expect(sanitizeAppBaseUrl("https://app.example.com:8443/sub?a=1#h")).toBe(
      "https://app.example.com:8443",
    );
    expect(sanitizeAppBaseUrl("https://app.example.com:443/")).toBe("https://app.example.com");

    for (const invalid of [
      undefined,
      null,
      42,
      "",
      "   ",
      "not-a-url",
      "javascript:alert(1)",
      "data:text/html,<script>",
      "https://*.example.com",
      "https://user:pass@app.example.com",
      "https://user@app.example.com",
      "https://:pass@app.example.com",
      "https://app.example.com:99999",
      "http://app.example.com",
      "http://127.0.0.1:8080",
    ]) {
      expect(sanitizeAppBaseUrl(invalid)).toBe(DEFAULT_APP_BASE_URL);
    }

    expect(sanitizeAppBaseUrl("http://127.0.0.1:8080", { allowHttpLocalhost: true })).toBe(
      "http://127.0.0.1:8080",
    );
    expect(sanitizeAppBaseUrl("http://localhost:5173/extra", { allowHttpLocalhost: true })).toBe(
      "http://localhost:5173",
    );
    expect(sanitizeAppBaseUrl("http://[::1]:8080", { allowHttpLocalhost: true })).toBe(
      "http://[::1]:8080",
    );
    expect(sanitizeAppBaseUrl("http://evil.example", { allowHttpLocalhost: true })).toBe(
      DEFAULT_APP_BASE_URL,
    );
    expect(sanitizeAppBaseUrl("http://localhost.evil.com:8080", { allowHttpLocalhost: true })).toBe(
      DEFAULT_APP_BASE_URL,
    );
    expect(
      sanitizeAppBaseUrl("http://user:pass@localhost:8080", { allowHttpLocalhost: true }),
    ).toBe(DEFAULT_APP_BASE_URL);
  });

  it("resolves runtime __FF_MARKETING_CONFIG__ safely based on host context", () => {
    delete (globalThis as Record<string, unknown>).__FF_MARKETING_CONFIG__;
    expect(resolveAppBaseUrl()).toBe(DEFAULT_APP_BASE_URL);

    (globalThis as Record<string, unknown>).__FF_MARKETING_CONFIG__ = {
      appBaseUrl: "https://staging.fantasy-fitness.example/path",
    };
    expect(resolveAppBaseUrl()).toBe("https://staging.fantasy-fitness.example");

    (globalThis as Record<string, unknown>).__FF_MARKETING_CONFIG__ = {
      appBaseUrl: "http://127.0.0.1:8080",
    };
    expect(resolveAppBaseUrl()).toBe(DEFAULT_APP_BASE_URL);

    (globalThis as Record<string, unknown>).window = { location: { hostname: "localhost" } };
    expect(resolveAppBaseUrl()).toBe("http://127.0.0.1:8080");

    (globalThis as Record<string, unknown>).window = { location: { hostname: "127.0.0.1" } };
    expect(resolveAppBaseUrl()).toBe("http://127.0.0.1:8080");

    (globalThis as Record<string, unknown>).window = { location: { hostname: "[::1]" } };
    expect(resolveAppBaseUrl()).toBe("http://127.0.0.1:8080");

    (globalThis as Record<string, unknown>).window = {
      location: { hostname: "join-fantasy-fitness.cloud.run" },
    };
    expect(resolveAppBaseUrl()).toBe(DEFAULT_APP_BASE_URL);
  });

  it("builds exact top-level CTA and privacy links with sanitized origins and zero-arg defaults", () => {
    (globalThis as Record<string, unknown>).__FF_MARKETING_CONFIG__ = {
      appBaseUrl: "https://runtime.fantasy-fitness.cloud.run/ignored",
    };
    expect(buildStartLeagueUrl()).toBe("https://runtime.fantasy-fitness.cloud.run/?tab=leagues");
    expect(buildLiveDemoUrl()).toBe("https://runtime.fantasy-fitness.cloud.run/?tab=matchup");
    expect(buildPrivacyUrl()).toBe("https://runtime.fantasy-fitness.cloud.run/privacy");

    expect(buildStartLeagueUrl("https://app.example.com/extra")).toBe(
      "https://app.example.com/?tab=leagues",
    );
    expect(buildLiveDemoUrl("https://app.example.com/extra")).toBe(
      "https://app.example.com/?tab=matchup",
    );
    expect(buildPrivacyUrl("https://app.example.com/extra")).toBe(
      "https://app.example.com/privacy",
    );
    expect(buildStartLeagueUrl("javascript:alert(1)")).toBe(
      "https://fantasy-fitness.cloud.run/?tab=leagues",
    );
  });
});

describe("parseInviteCodeInput & buildInviteRedeemUrl", () => {
  it("preserves case, hyphens, and underscores on raw codes and strips wrapper junk", () => {
    expect(parseInviteCodeInput("ff_inv_AbC-12_xYz987654")).toBe("ff_inv_AbC-12_xYz987654");
    expect(parseInviteCodeInput("  ff_inv_AbC-12_  ")).toBe("ff_inv_AbC-12_");
    expect(parseInviteCodeInput("ff_inv_AbC-12-")).toBe("ff_inv_AbC-12-");
    expect(parseInviteCodeInput('\u200B"ff_inv_AbC-12_xYz987654"!\uFEFF')).toBe(
      "ff_inv_AbC-12_xYz987654",
    );
    expect(parseInviteCodeInput("'ff_inv_AbC-12_xYz987654'.,);:")).toBe("ff_inv_AbC-12_xYz987654");
  });

  it("extracts invite tokens from full URLs, HTML-escaped &amp; links, and pasted chat snippets", () => {
    expect(
      parseInviteCodeInput("https://fantasy-fitness.cloud.run/?join=ff_inv_AbC-12_xYz987654"),
    ).toBe("ff_inv_AbC-12_xYz987654");
    expect(
      parseInviteCodeInput(
        "https://fantasy-fitness.cloud.run/?tab=leagues&amp;join=ff_inv_AbC-12_xYz987654",
      ),
    ).toBe("ff_inv_AbC-12_xYz987654");
    expect(
      parseInviteCodeInput(
        "Join my league: https://fantasy-fitness.cloud.run/?join=ff_inv_AbC-12_xYz987654!",
      ),
    ).toBe("ff_inv_AbC-12_xYz987654");
    expect(
      parseInviteCodeInput(
        "Hey squad\n(https://fantasy-fitness.cloud.run/?join=ff_inv_AbC-12_xYz-).",
      ),
    ).toBe("ff_inv_AbC-12_xYz-");
    expect(parseInviteCodeInput("Use code ff_inv_AbC-12_xYz_, before Monday!")).toBe(
      "ff_inv_AbC-12_xYz_",
    );
    expect(parseInviteCodeInput("?join=ff_inv_AbC-12_xYz987654")).toBe("ff_inv_AbC-12_xYz987654");
    expect(
      parseInviteCodeInput(
        "https://fantasy-fitness.cloud.run/?join=ff_inv_AbC-12_xYz987654&amp;tab=leagues",
      ),
    ).toBe("ff_inv_AbC-12_xYz987654");
    expect(
      parseInviteCodeInput(
        "Check https://join-fantasy-fitness.cloud.run then https://fantasy-fitness.cloud.run/?join=ff_inv_AbC-12_xYz987654?",
      ),
    ).toBe("ff_inv_AbC-12_xYz987654");
    expect(parseInviteCodeInput("Code ff_inv_AbC-12_xYz];")).toBe("ff_inv_AbC-12_xYz");
    expect(parseInviteCodeInput("ff_inv_AbC-12_xYz987654?")).toBe("ff_inv_AbC-12_xYz987654");
    expect(parseInviteCodeInput("Did you try ff_inv_AbC-12_xYz987654?")).toBe(
      "ff_inv_AbC-12_xYz987654",
    );
    expect(parseInviteCodeInput("`ff_inv_AbC-12_xYz987654`")).toBe("ff_inv_AbC-12_xYz987654");
    expect(parseInviteCodeInput("abcd")).toBe("abcd");
    expect(parseInviteCodeInput("A".repeat(128))).toBe("A".repeat(128));
  });

  it("never navigates to a pasted URL origin (open-redirect / phishing defense)", () => {
    expect(
      buildInviteRedeemUrl(
        "https://fantasy-fitness.cloud.run",
        "Join here: https://evil.example/phish?join=ff_inv_AbC-12_xYz987654!",
      ),
    ).toBe("https://fantasy-fitness.cloud.run/?join=ff_inv_AbC-12_xYz987654");
    expect(
      buildInviteRedeemUrl(
        "https://fantasy-fitness.cloud.run/extra?x=1",
        "Join: https://evil.example/login?ref=chat&amp;join=ff_inv_AbC-12_xYz_!",
      ),
    ).toBe("https://fantasy-fitness.cloud.run/?join=ff_inv_AbC-12_xYz_");
    expect(buildInviteRedeemUrl("javascript:alert(1)", "ff_inv_AbC-12_xYz987654")).toBe(
      "https://fantasy-fitness.cloud.run/?join=ff_inv_AbC-12_xYz987654",
    );
  });

  it("rejects empty, whitespace, multi-word garbage, control chars, prototype keys, and URLs without ?join=", () => {
    for (const bad of [
      "",
      "   \t\n  ",
      "\u200B\uFEFF",
      "hey join my league please",
      "ff_inv_AbC\u0000123",
      "ff_inv_AbC\x1b123",
      "https://evil.example/login",
      "https://evil.example/ff_inv_fake",
      "evil.example/ff_inv_fake",
      "https://fantasy-fitness.cloud.run/?tab=leagues",
      "https://fantasy-fitness.cloud.run/?join=",
      "https://fantasy-fitness.cloud.run/?join=bad%20code",
      "https://fantasy-fitness.cloud.run/?join=https://evil.example",
      "ff_inv_abc/../../evil",
      "ff_inv_abc/evil",
      "ff_inv_abc\\evil",
      "ff_inv_abc=1",
      "ff_inv_abc..def",
      "Use code ff_inv_AbC-12_xYz?x=1",
      "https://fantasy-fitness.cloud.run/?join=ff_inv_abc..",
      `ff_inv_${"a".repeat(4096)}`,
      "javascript:alert(1)",
      "__proto__",
      "constructor",
      "prototype",
      "toString",
      "hasOwnProperty",
      "ab",
      "abc",
      "A".repeat(129),
    ]) {
      expect(parseInviteCodeInput(bad), `expected null for ${JSON.stringify(bad)}`).toBeNull();
      expect(buildInviteRedeemUrl("https://fantasy-fitness.cloud.run", bad)).toBeNull();
    }
  });
});

describe("isInAppWebView", () => {
  it("detects embedded social WebViews and ignores normal mobile browsers", () => {
    expect(
      isInAppWebView(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/22B83 Instagram 350.0.0",
      ),
    ).toBe(true);
    expect(isInAppWebView("Mozilla/5.0 TikTok/32.1.0 BytedanceWebview")).toBe(true);
    expect(isInAppWebView("Mozilla/5.0 Snapchat/13.0")).toBe(true);
    expect(isInAppWebView("Mozilla/5.0 LinkedInApp")).toBe(true);
    expect(isInAppWebView("Mozilla/5.0 [FBAN/FBIOS;FBAV/450.0]")).toBe(true);
    expect(isInAppWebView("Mozilla/5.0 (Linux; Android 14; Pixel 8; wv)")).toBe(true);
    expect(
      isInAppWebView("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1) Safari/604.1 Version/18.0"),
    ).toBe(false);
    expect(isInAppWebView("")).toBe(false);
  });
});

describe("computeInteractiveWeekPreview", () => {
  it.each(["balanced", "strength", "endurance", "casual"] as ScoringPresetId[])(
    "matches scoreUserWeek production math exactly for preset %s",
    (presetId) => {
      const avgDailySteps = 11500;
      const avgSleepHours = 7.5;
      const weeklyZone2Minutes = 240;
      const avgDailyActiveMinutes = 55;
      const workoutsPerWeek = 9;
      const ruleset = SCORING_PRESETS[presetId].ruleset;

      const preview = computeInteractiveWeekPreview({
        presetId,
        avgDailySteps,
        avgSleepHours,
        weeklyZone2Minutes,
        avgDailyActiveMinutes,
        workoutsPerWeek,
        cardioImproved: true,
        allyFlexCategory: "sleep",
        allyFlexTargetPoints: 35,
      });

      const base = Math.floor(workoutsPerWeek / 7);
      const rem = workoutsPerWeek % 7;
      const snapshots: DailyMetricSnapshot[] = TEST_WEEK_WINDOW.localDates.map(
        (localDate, idx) => ({
          idempotencyKey: `k-${idx}`,
          userId: "u1",
          source: "apple_watch",
          localDate,
          steps: avgDailySteps,
          sleepMinutes: Math.round(avgSleepHours * 60),
          zone2Minutes: idx === 0 ? weeklyZone2Minutes : 0,
          activeMinutes: avgDailyActiveMinutes,
          workoutCount: base + (idx < rem ? 1 : 0),
          vo2Max: 46,
          provenance: "watch",
        }),
      );

      const real = scoreUserWeek({
        userId: "u1",
        window: TEST_WEEK_WINDOW,
        timeZone: "UTC",
        snapshots,
        baseline: { avgVo2Max: 45 },
        ruleset,
      });

      const expectedActiveMinutesPoints = real.dailyBreakdowns.reduce(
        (sum, day) => sum + day.activePoints,
        0,
      );
      const expectedWorkoutBonusPoints = real.dailyBreakdowns.reduce(
        (sum, day) => sum + day.workoutBonusPoints,
        0,
      );
      expect(preview.stepPoints).toBe(real.categories.steps);
      expect(preview.sleepPoints).toBe(real.categories.sleep);
      expect(preview.zone2Points).toBe(real.categories.zone2Minutes);
      expect(preview.activeMinutesPoints).toBeCloseTo(expectedActiveMinutesPoints, 2);
      expect(preview.workoutBonusPoints).toBeCloseTo(expectedWorkoutBonusPoints, 2);
      expect(preview.activePoints).toBe(real.categories.activeMinutes);
      expect(preview.consistencyStreakDays).toBe(real.consistencyStreakDays);
      expect(preview.consistencyPoints).toBe(real.consistencyBonusPoints);
      expect(preview.cardioTrendPoints).toBe(real.cardioTrendPoints);
      expect(preview.ownTotalPoints).toBe(real.ownTotalPoints);
      expect(preview.allyFlexPoints).toBe(35);
      expect(preview.totalPoints).toBe(real.ownTotalPoints + 35);
    },
  );

  it("gives 7h+ sleep full 5 pts/day (35 pts/wk) on default balanced ruleset and respects caps", () => {
    const preview = computeInteractiveWeekPreview({
      presetId: "balanced",
      avgDailySteps: 10000,
      avgSleepHours: 7.5,
      weeklyZone2Minutes: 240, // capped at 180 -> 27 pts
      avgDailyActiveMinutes: 60,
      workoutsPerWeek: 7,
      cardioImproved: false,
      allyFlexCategory: null,
      allyFlexTargetPoints: 99,
    });

    expect(DEFAULT_SCORING_RULESET.sleepSweetSpotPoints).toBe(5);
    expect(preview.sleepPoints).toBe(35);
    expect(preview.zone2Points).toBe(27);
    expect(preview.cardioTrendPoints).toBe(0);
    expect(preview.allyFlexPoints).toBe(0);
    expect(preview.totalPoints).toBe(preview.ownTotalPoints);
  });

  it("clamps negative and non-finite inputs safely to zero", () => {
    const preview = computeInteractiveWeekPreview({
      presetId: "balanced",
      avgDailySteps: Number.NaN,
      avgSleepHours: -5,
      weeklyZone2Minutes: Number.POSITIVE_INFINITY,
      avgDailyActiveMinutes: -10,
      workoutsPerWeek: -3,
      cardioImproved: false,
    });

    expect(preview.stepPoints).toBe(0);
    expect(preview.sleepPoints).toBe(0);
    expect(preview.zone2Points).toBe(0);
    expect(preview.activeMinutesPoints).toBe(0);
    expect(preview.workoutBonusPoints).toBe(0);
    expect(preview.activePoints).toBe(0);
    expect(preview.consistencyStreakDays).toBe(0);
    expect(preview.consistencyPoints).toBe(0);
    expect(preview.cardioTrendPoints).toBe(0);
    expect(preview.allyFlexPoints).toBe(0);
    expect(preview.totalPoints).toBe(0);
  });

  it("enforces sleep bracket boundaries, consistency thresholds, workout truncation, and Ally Flex clamping", () => {
    const base = {
      presetId: "balanced" as const,
      avgDailySteps: 0,
      weeklyZone2Minutes: 0,
      avgDailyActiveMinutes: 0,
      workoutsPerWeek: 0,
    };

    expect(computeInteractiveWeekPreview({ ...base, avgSleepHours: 4.9 }).sleepPoints).toBe(0);
    expect(computeInteractiveWeekPreview({ ...base, avgSleepHours: 5.0 }).sleepPoints).toBe(14);
    expect(computeInteractiveWeekPreview({ ...base, avgSleepHours: 6.9 }).sleepPoints).toBe(14);
    expect(computeInteractiveWeekPreview({ ...base, avgSleepHours: 7.0 }).sleepPoints).toBe(35);
    expect(computeInteractiveWeekPreview({ ...base, avgSleepHours: 9.0 }).sleepPoints).toBe(35);
    expect(computeInteractiveWeekPreview({ ...base, avgSleepHours: 9.5 }).sleepPoints).toBe(35);

    expect(
      computeInteractiveWeekPreview({
        ...base,
        presetId: "casual",
        avgSleepHours: 5.9,
      }).sleepPoints,
    ).toBe(21);
    expect(
      computeInteractiveWeekPreview({
        ...base,
        presetId: "casual",
        avgSleepHours: 6.0,
      }).sleepPoints,
    ).toBe(35);

    const belowStreak = computeInteractiveWeekPreview({
      ...base,
      avgSleepHours: 0,
      avgDailySteps: 5999,
      avgDailyActiveMinutes: 19,
    });
    expect(belowStreak.consistencyStreakDays).toBe(0);
    expect(belowStreak.consistencyPoints).toBe(0);

    const stepsStreak = computeInteractiveWeekPreview({
      ...base,
      avgSleepHours: 0,
      avgDailySteps: 6000,
    });
    expect(stepsStreak.consistencyStreakDays).toBe(7);
    expect(stepsStreak.consistencyPoints).toBe(5);

    const activeStreak = computeInteractiveWeekPreview({
      ...base,
      avgSleepHours: 0,
      avgDailyActiveMinutes: 20,
    });
    expect(activeStreak.consistencyStreakDays).toBe(7);
    expect(activeStreak.consistencyPoints).toBe(5);

    // 10.9 truncates to 10; strength preset caps at 2 workouts/day => 10 * 6 = 60 pts.
    const truncatedWorkouts = computeInteractiveWeekPreview({
      ...base,
      presetId: "strength",
      avgSleepHours: 0,
      workoutsPerWeek: 10.9,
      cardioImproved: true,
    });
    expect(truncatedWorkouts.workoutBonusPoints).toBe(60);
    expect(truncatedWorkouts.activeMinutesPoints).toBe(0);
    expect(truncatedWorkouts.cardioTrendPoints).toBe(0);

    expect(
      computeInteractiveWeekPreview({
        ...base,
        avgSleepHours: 0,
        allyFlexCategory: "sleep",
        allyFlexTargetPoints: -10,
      }).allyFlexPoints,
    ).toBe(0);
    expect(
      computeInteractiveWeekPreview({
        ...base,
        avgSleepHours: 0,
        allyFlexCategory: "sleep",
        allyFlexTargetPoints: Number.NaN,
      }).allyFlexPoints,
    ).toBe(0);
    expect(
      computeInteractiveWeekPreview({
        ...base,
        avgSleepHours: 0,
        allyFlexCategory: "sleep",
        allyFlexTargetPoints: undefined,
      }).allyFlexPoints,
    ).toBe(0);
  });
});
