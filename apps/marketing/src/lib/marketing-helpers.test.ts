import {
  type DailyMetricSnapshot,
  DEFAULT_SCORING_RULESET,
  SCORING_PRESETS,
  type ScoringPresetId,
  scoreUserWeek,
  type WeekWindow,
  type WorkoutEvent,
} from "@fantasy-fitness/scoring-engine";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildInviteRedeemUrl,
  buildLoginUrl,
  buildPrivacyUrl,
  buildStartLeagueUrl,
  buildTermsUrl,
  computeInteractiveWeekPreview,
  DEFAULT_APP_BASE_URL,
  isInAppWebView,
  parseInviteCodeInput,
  resolveAppBaseUrl,
  resolveMobileAppUrls,
  sanitizeAppBaseUrl,
  sanitizeOptionalStoreUrl,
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
    expect(DEFAULT_APP_BASE_URL).toBe("https://app.fantasyfitness.club");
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
      "https://app.example.com\n/evil",
      "https://app.example.com\t/evil",
      "https://app.example.com/a b",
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

  it("sanitizes and resolves optional mobile store URLs from runtime config", () => {
    expect(sanitizeOptionalStoreUrl("https://apps.apple.com/app/id1234567890")).toBe(
      "https://apps.apple.com/app/id1234567890",
    );
    expect(sanitizeOptionalStoreUrl("http://apps.apple.com/app/id1234567890")).toBeNull();
    expect(sanitizeOptionalStoreUrl("https://user@apps.apple.com/app/id1234567890")).toBeNull();
    expect(sanitizeOptionalStoreUrl("https://*.apple.com/app/id123")).toBeNull();
    delete (globalThis as Record<string, unknown>).__FF_MARKETING_CONFIG__;
    expect(resolveMobileAppUrls()).toEqual({ iosAppUrl: null, androidAppUrl: null });

    (globalThis as Record<string, unknown>).__FF_MARKETING_CONFIG__ = {
      iosAppUrl: "https://testflight.apple.com/join/ABC123",
      androidAppUrl: "https://play.google.com/store/apps/details?id=club.fantasyfitness.app",
    };
    expect(resolveMobileAppUrls()).toEqual({
      iosAppUrl: "https://testflight.apple.com/join/ABC123",
      androidAppUrl: "https://play.google.com/store/apps/details?id=club.fantasyfitness.app",
    });
  });

  it("builds exact top-level CTA and privacy links with sanitized origins and zero-arg defaults", () => {
    (globalThis as Record<string, unknown>).__FF_MARKETING_CONFIG__ = {
      appBaseUrl: "https://runtime.fantasy-fitness.cloud.run/ignored",
    };
    expect(buildStartLeagueUrl()).toBe("https://runtime.fantasy-fitness.cloud.run/?tab=leagues");
    expect(buildPrivacyUrl()).toBe("https://runtime.fantasy-fitness.cloud.run/privacy");

    expect(buildStartLeagueUrl("https://app.example.com/extra")).toBe(
      "https://app.example.com/?tab=leagues",
    );
    expect(buildPrivacyUrl("https://app.example.com/extra")).toBe(
      "https://app.example.com/privacy",
    );
    expect(buildStartLeagueUrl("javascript:alert(1)")).toBe(
      "https://app.fantasyfitness.club/?tab=leagues",
    );
  });

  it("builds Log in and Terms links on the sanitized app origin", () => {
    expect(buildLoginUrl("https://app.example.com/extra?tab=settings")).toBe(
      "https://app.example.com/",
    );
    expect(buildLoginUrl("javascript:alert(1)")).toBe("https://app.fantasyfitness.club/");
    expect(buildTermsUrl("https://app.example.com/extra")).toBe("https://app.example.com/terms");
    expect(buildTermsUrl("javascript:alert(1)")).toBe("https://app.fantasyfitness.club/terms");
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
      "https://app.fantasyfitness.club/?join=ff_inv_AbC-12_xYz987654",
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

/** Recorded workouts that carry a day's active minutes (and the week's Zone 2 on day one). */
function previewWorkouts(
  localDates: readonly string[],
  workoutsForDay: (idx: number) => number,
  activeMinutesForDay: (idx: number) => number,
  weeklyZone2Minutes: number,
): WorkoutEvent[] {
  const out: WorkoutEvent[] = [];
  localDates.forEach((localDate, idx) => {
    const count = workoutsForDay(idx);
    for (let i = 0; i < count; i++) {
      out.push({
        idempotencyKey: `w-${idx}-${i}`,
        userId: "u1",
        source: "apple_watch",
        externalId: `w-${idx}-${i}`,
        type: "running",
        startedAt: `${localDate}T${String(6 + i * 3).padStart(2, "0")}:00:00.000Z`,
        durationSec: Math.round((activeMinutesForDay(idx) / count) * 60),
        ...(idx === 0 && i === 0 ? { zone2Minutes: weeklyZone2Minutes } : {}),
        provenance: "watch",
      });
    }
  });
  return out;
}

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
          restingHr: 58,
          provenance: "watch",
        }),
      );

      const real = scoreUserWeek({
        userId: "u1",
        window: TEST_WEEK_WINDOW,
        timeZone: "UTC",
        snapshots,
        workouts: previewWorkouts(
          TEST_WEEK_WINDOW.localDates,
          (idx) => base + (idx < rem ? 1 : 0),
          () => avgDailyActiveMinutes,
          weeklyZone2Minutes,
        ),
        baseline: { avgRestingHr: 60 },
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
      // Ally Flex banks half of the ally's category points.
      expect(preview.allyFlexPoints).toBe(17.5);
      expect(preview.totalPoints).toBe(real.ownTotalPoints + 17.5);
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
    expect(computeInteractiveWeekPreview({ ...base, avgSleepHours: 9.5 }).sleepPoints).toBe(21);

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

    // Active minutes count only on days with a recorded workout.
    const activeStreak = computeInteractiveWeekPreview({
      ...base,
      avgSleepHours: 0,
      avgDailyActiveMinutes: 20,
      workoutsPerWeek: 7,
    });
    expect(activeStreak.consistencyStreakDays).toBe(7);
    expect(activeStreak.consistencyPoints).toBe(5);

    const activeWithoutWorkouts = computeInteractiveWeekPreview({
      ...base,
      avgSleepHours: 0,
      avgDailyActiveMinutes: 45,
      weeklyZone2Minutes: 90,
    });
    expect(activeWithoutWorkouts.activeMinutesPoints).toBe(0);
    expect(activeWithoutWorkouts.zone2Points).toBe(0);
    expect(activeWithoutWorkouts.consistencyStreakDays).toBe(0);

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

  it("models activeDaysPerWeek accurately for consistency thresholds, rest days, sleep, and workout redistribution", () => {
    // Balanced preset requires 5+ qualifying days for +5.0 pts streak bonus.
    const balanced4 = computeInteractiveWeekPreview({
      presetId: "balanced",
      avgDailySteps: 10000,
      avgSleepHours: 7,
      weeklyZone2Minutes: 100,
      avgDailyActiveMinutes: 40,
      workoutsPerWeek: 4,
      activeDaysPerWeek: 4,
    });
    expect(balanced4.stepPoints).toBe(40); // 4 active days * 10 pts
    expect(balanced4.sleepPoints).toBe(35); // all 7 nights counted even on rest days
    expect(balanced4.zone2Points).toBe(15); // weekly Zone 2 untouched
    expect(balanced4.activeMinutesPoints).toBe(40); // 4 * 40 * 0.25
    expect(balanced4.workoutBonusPoints).toBe(12); // 4 workouts across 4 active days
    expect(balanced4.consistencyStreakDays).toBe(4);
    expect(balanced4.consistencyPoints).toBe(0);

    const balanced5 = computeInteractiveWeekPreview({
      presetId: "balanced",
      avgDailySteps: 6000,
      avgSleepHours: 7,
      weeklyZone2Minutes: 0,
      avgDailyActiveMinutes: 0,
      workoutsPerWeek: 0,
      activeDaysPerWeek: 5,
    });
    expect(balanced5.consistencyStreakDays).toBe(5);
    expect(balanced5.consistencyPoints).toBe(5);

    // Strength preset requires 4+ qualifying days for +8.0 pts streak bonus.
    const strength3 = computeInteractiveWeekPreview({
      presetId: "strength",
      avgDailySteps: 0,
      avgSleepHours: 7,
      weeklyZone2Minutes: 0,
      avgDailyActiveMinutes: 20,
      workoutsPerWeek: 3,
      activeDaysPerWeek: 3,
    });
    expect(strength3.consistencyStreakDays).toBe(3);
    expect(strength3.consistencyPoints).toBe(0);

    const strength4 = computeInteractiveWeekPreview({
      presetId: "strength",
      avgDailySteps: 0,
      avgSleepHours: 7,
      weeklyZone2Minutes: 0,
      avgDailyActiveMinutes: 20,
      workoutsPerWeek: 5, // distributed across 4 active days: [2, 1, 1, 1] -> all fit strength 2/day cap!
      activeDaysPerWeek: 4,
    });
    expect(strength4.workoutBonusPoints).toBe(30); // 5 * 6 pts
    expect(strength4.consistencyStreakDays).toBe(4);
    expect(strength4.consistencyPoints).toBe(8);

    // Casual preset requires 4+ qualifying days for +10.0 pts streak bonus.
    const casual3 = computeInteractiveWeekPreview({
      presetId: "casual",
      avgDailySteps: 5000,
      avgSleepHours: 6,
      weeklyZone2Minutes: 0,
      avgDailyActiveMinutes: 0,
      workoutsPerWeek: 0,
      activeDaysPerWeek: 3,
    });
    expect(casual3.consistencyStreakDays).toBe(3);
    expect(casual3.consistencyPoints).toBe(0);

    const casual4 = computeInteractiveWeekPreview({
      presetId: "casual",
      avgDailySteps: 5000,
      avgSleepHours: 6,
      weeklyZone2Minutes: 0,
      avgDailyActiveMinutes: 0,
      workoutsPerWeek: 0,
      activeDaysPerWeek: 4,
    });
    expect(casual4.consistencyStreakDays).toBe(4);
    expect(casual4.consistencyPoints).toBe(10);

    // 0 active days keeps sleep only and ignores workouts/steps/active mins.
    const restWeek = computeInteractiveWeekPreview({
      presetId: "balanced",
      avgDailySteps: 10000,
      avgSleepHours: 7.5,
      weeklyZone2Minutes: 0,
      avgDailyActiveMinutes: 60,
      workoutsPerWeek: 5,
      activeDaysPerWeek: 0,
    });
    expect(restWeek.stepPoints).toBe(0);
    expect(restWeek.activeMinutesPoints).toBe(0);
    expect(restWeek.workoutBonusPoints).toBe(0);
    expect(restWeek.sleepPoints).toBe(35);
    expect(restWeek.consistencyStreakDays).toBe(0);
    expect(restWeek.consistencyPoints).toBe(0);

    // Clamping bounds (< 0, > 7, NaN).
    expect(
      computeInteractiveWeekPreview({
        presetId: "balanced",
        avgDailySteps: 6000,
        avgSleepHours: 0,
        weeklyZone2Minutes: 0,
        avgDailyActiveMinutes: 0,
        workoutsPerWeek: 0,
        activeDaysPerWeek: -2,
      }).consistencyStreakDays,
    ).toBe(0);
    expect(
      computeInteractiveWeekPreview({
        presetId: "balanced",
        avgDailySteps: 6000,
        avgSleepHours: 0,
        weeklyZone2Minutes: 0,
        avgDailyActiveMinutes: 0,
        workoutsPerWeek: 0,
        activeDaysPerWeek: 12,
      }).consistencyStreakDays,
    ).toBe(7);
    expect(
      computeInteractiveWeekPreview({
        presetId: "balanced",
        avgDailySteps: 6000,
        avgSleepHours: 0,
        weeklyZone2Minutes: 0,
        avgDailyActiveMinutes: 0,
        workoutsPerWeek: 0,
        activeDaysPerWeek: Number.NaN,
      }).consistencyStreakDays,
    ).toBe(0);
    expect(
      computeInteractiveWeekPreview({
        presetId: "balanced",
        avgDailySteps: 6000,
        avgSleepHours: 0,
        weeklyZone2Minutes: 0,
        avgDailyActiveMinutes: 0,
        workoutsPerWeek: 0,
        activeDaysPerWeek: 4.9,
      }).consistencyStreakDays,
    ).toBe(4);
    expect(
      computeInteractiveWeekPreview({
        presetId: "balanced",
        avgDailySteps: 6000,
        avgSleepHours: 0,
        weeklyZone2Minutes: 0,
        avgDailyActiveMinutes: 0,
        workoutsPerWeek: 0,
        activeDaysPerWeek: Number.POSITIVE_INFINITY,
      }).consistencyStreakDays,
    ).toBe(0);
    expect(
      computeInteractiveWeekPreview({
        presetId: "balanced",
        avgDailySteps: 6000,
        avgSleepHours: 0,
        weeklyZone2Minutes: 0,
        avgDailyActiveMinutes: 0,
        workoutsPerWeek: 0,
        activeDaysPerWeek: Number.NEGATIVE_INFINITY,
      }).consistencyStreakDays,
    ).toBe(0);
  });

  it("enforces per-day workout caps across fewer activeDaysPerWeek and matches scoreUserWeek with rest days", () => {
    // Balanced caps at 1 workout/day (3 pts): 5 workouts in 3 active days => [2, 2, 1] capped to 3 * 3 = 9 pts.
    const balancedCapped = computeInteractiveWeekPreview({
      presetId: "balanced",
      avgDailySteps: 0,
      avgSleepHours: 0,
      weeklyZone2Minutes: 0,
      avgDailyActiveMinutes: 0,
      workoutsPerWeek: 5,
      activeDaysPerWeek: 3,
    });
    expect(balancedCapped.workoutBonusPoints).toBe(9);

    // Strength caps at 2 workouts/day (6 pts): 5 workouts in 2 active days => [3, 2] capped to [2, 2] = 24 pts.
    const strengthCapped = computeInteractiveWeekPreview({
      presetId: "strength",
      avgDailySteps: 0,
      avgSleepHours: 0,
      weeklyZone2Minutes: 0,
      avgDailyActiveMinutes: 0,
      workoutsPerWeek: 5,
      activeDaysPerWeek: 2,
    });
    expect(strengthCapped.workoutBonusPoints).toBe(24);

    // Direct parity with scoreUserWeek when activeDaysPerWeek < 7.
    const activeDays = 4;
    const workoutsPerWeek = 5;
    const avgDailySteps = 10000;
    const avgSleepHours = 7.5;
    const weeklyZone2Minutes = 140;
    const avgDailyActiveMinutes = 40;
    const preview = computeInteractiveWeekPreview({
      presetId: "strength",
      avgDailySteps,
      avgSleepHours,
      weeklyZone2Minutes,
      avgDailyActiveMinutes,
      workoutsPerWeek,
      activeDaysPerWeek: activeDays,
    });

    const base = Math.floor(workoutsPerWeek / activeDays);
    const rem = workoutsPerWeek % activeDays;
    const snapshots: DailyMetricSnapshot[] = TEST_WEEK_WINDOW.localDates.map((localDate, idx) => ({
      idempotencyKey: `rest-${idx}`,
      userId: "u1",
      source: "apple_watch",
      localDate,
      steps: idx < activeDays ? avgDailySteps : 0,
      sleepMinutes: Math.round(avgSleepHours * 60),
      zone2Minutes: idx === 0 ? weeklyZone2Minutes : 0,
      activeMinutes: idx < activeDays ? avgDailyActiveMinutes : 0,
      workoutCount: idx < activeDays ? base + (idx < rem ? 1 : 0) : 0,
      provenance: "watch",
    }));

    const real = scoreUserWeek({
      userId: "u1",
      window: TEST_WEEK_WINDOW,
      timeZone: "UTC",
      snapshots,
      workouts: previewWorkouts(
        TEST_WEEK_WINDOW.localDates,
        (idx) => (idx < activeDays ? base + (idx < rem ? 1 : 0) : 0),
        (idx) => (idx < activeDays ? avgDailyActiveMinutes : 0),
        weeklyZone2Minutes,
      ),
      ruleset: SCORING_PRESETS.strength.ruleset,
    });
    expect(preview.stepPoints).toBe(real.categories.steps);
    expect(preview.sleepPoints).toBe(real.categories.sleep);
    expect(preview.zone2Points).toBe(real.categories.zone2Minutes);
    expect(preview.activePoints).toBe(real.categories.activeMinutes);
    expect(preview.consistencyStreakDays).toBe(real.consistencyStreakDays);
    expect(preview.consistencyPoints).toBe(real.consistencyBonusPoints);
    expect(preview.ownTotalPoints).toBe(real.ownTotalPoints);
  });
});
