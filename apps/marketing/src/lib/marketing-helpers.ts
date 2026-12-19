import {
  type DailyMetricSnapshot,
  type MetricCategory,
  roundPoints,
  SCORING_PRESETS,
  type ScoringPresetId,
  type ScoringRuleset,
  scoreDailyActiveAndWorkouts,
  scoreDailySleep,
  scoreDailySteps,
  scoreWeeklyConsistency,
  scoreWeeklyZone2,
} from "@fantasy-fitness/scoring-engine";

export const DEFAULT_APP_BASE_URL = "https://app.fantasyfitness.club";
export const DEFAULT_DEMO_BASE_URL = "https://demo.fantasyfitness.club";

const ZERO_WIDTH_REGEX = /[\u200B-\u200D\u2060\uFEFF]/g;
const URL_CANDIDATE_REGEX = /https?:\/\/[^\s<>"']+/gi;
const BARE_INVITE_TOKEN_REGEX = /(?:^|[\s"'`([<:=,;])(ff_inv_[A-Za-z0-9_-]+)([^\s]*)/g;
const ALLOWED_BARE_TRAILING_REGEX = /^[.,!?)\];:'"`>]+$/;
const MAX_INVITE_INPUT_LENGTH = 4096;
const RAW_INVITE_TOKEN_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{3,127}$/;
const RESERVED_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "tostring",
  "hasownproperty",
]);

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function isLocalBrowserHost(): boolean {
  if (typeof window === "undefined" || !window.location) {
    return false;
  }
  return isLocalHostname(window.location.hostname);
}

function hasAsciiControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function sanitizeBaseUrlWithFallback(
  raw: unknown,
  fallback: string,
  options?: { allowHttpLocalhost?: boolean | undefined },
): string {
  if (typeof raw !== "string") {
    return fallback;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.includes("*") || hasAsciiControlOrWhitespace(trimmed)) {
    return fallback;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return fallback;
  }
  if (parsed.username !== "" || parsed.password !== "" || parsed.hostname.length === 0) {
    return fallback;
  }
  const isHttps = parsed.protocol === "https:";
  const isAllowedLocalHttp =
    Boolean(options?.allowHttpLocalhost) &&
    parsed.protocol === "http:" &&
    isLocalHostname(parsed.hostname);
  if (!isHttps && !isAllowedLocalHttp) {
    return fallback;
  }
  if (!parsed.origin || parsed.origin === "null") {
    return fallback;
  }
  return parsed.origin;
}

export function sanitizeAppBaseUrl(
  raw: unknown,
  options?: { allowHttpLocalhost?: boolean | undefined },
): string {
  return sanitizeBaseUrlWithFallback(raw, DEFAULT_APP_BASE_URL, options);
}

export function sanitizeDemoBaseUrl(
  raw: unknown,
  options?: { allowHttpLocalhost?: boolean | undefined },
): string {
  return sanitizeBaseUrlWithFallback(raw, DEFAULT_DEMO_BASE_URL, options);
}

export function resolveAppBaseUrl(): string {
  const runtimeConfig = (
    globalThis as { __FF_MARKETING_CONFIG__?: { appBaseUrl?: unknown } | undefined }
  ).__FF_MARKETING_CONFIG__;
  return sanitizeAppBaseUrl(runtimeConfig?.appBaseUrl, {
    allowHttpLocalhost: isLocalBrowserHost(),
  });
}

export function resolveDemoBaseUrl(): string {
  const runtimeConfig = (
    globalThis as { __FF_MARKETING_CONFIG__?: { demoBaseUrl?: unknown } | undefined }
  ).__FF_MARKETING_CONFIG__;
  return sanitizeDemoBaseUrl(runtimeConfig?.demoBaseUrl, {
    allowHttpLocalhost: isLocalBrowserHost(),
  });
}

export function sanitizeOptionalStoreUrl(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 2048 ||
    trimmed.includes("*") ||
    hasAsciiControlOrWhitespace(trimmed)
  ) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username !== "" || parsed.password !== "" || parsed.hostname.length === 0) {
      return null;
    }
    if (!parsed.origin || parsed.origin === "null") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function resolveMobileAppUrls(): {
  iosAppUrl: string | null;
  androidAppUrl: string | null;
} {
  const runtimeConfig = (
    globalThis as {
      __FF_MARKETING_CONFIG__?:
        | {
            iosAppUrl?: unknown;
            androidAppUrl?: unknown;
          }
        | undefined;
    }
  ).__FF_MARKETING_CONFIG__;
  return {
    iosAppUrl: sanitizeOptionalStoreUrl(runtimeConfig?.iosAppUrl),
    androidAppUrl: sanitizeOptionalStoreUrl(runtimeConfig?.androidAppUrl),
  };
}

function sanitizeBaseForLink(baseUrl?: string): string {
  if (baseUrl === undefined) {
    return resolveAppBaseUrl();
  }
  return sanitizeAppBaseUrl(baseUrl, { allowHttpLocalhost: isLocalBrowserHost() });
}

export function buildStartLeagueUrl(baseUrl?: string): string {
  return `${sanitizeBaseForLink(baseUrl)}/?tab=leagues`;
}

export function buildLiveDemoUrl(demoBaseUrl?: string): string {
  const base =
    demoBaseUrl === undefined
      ? resolveDemoBaseUrl()
      : sanitizeDemoBaseUrl(demoBaseUrl, { allowHttpLocalhost: isLocalBrowserHost() });
  return `${base}/`;
}

export function buildPrivacyUrl(baseUrl?: string): string {
  return `${sanitizeBaseForLink(baseUrl)}/privacy`;
}

export function buildTermsUrl(baseUrl?: string): string {
  return `${sanitizeBaseForLink(baseUrl)}/terms`;
}

/**
 * Nav "Log in" target. Opens the app root without a `?tab=` override so the app
 * can send already signed-in members straight into their league.
 */
export function buildLoginUrl(baseUrl?: string): string {
  return `${sanitizeBaseForLink(baseUrl)}/`;
}

const LEADING_WRAPPER_REGEX = /^[\s"'`(<[]+/;
const TRAILING_WRAPPER_REGEX = /[.,!?)\];:'"`>]+$/;

function splitWrapperPunctuation(value: string): { core: string; trailing: string } {
  // Never strip `-` or `_`: base64url invite codes can legitimately end with them.
  const withoutLeading = value.replace(LEADING_WRAPPER_REGEX, "");
  const trailing = TRAILING_WRAPPER_REGEX.exec(withoutLeading)?.[0] ?? "";
  return {
    core: withoutLeading.slice(0, withoutLeading.length - trailing.length),
    trailing,
  };
}

function validateInviteToken(candidate: string): string | null {
  const cleaned = splitWrapperPunctuation(candidate.trim()).core;
  if (cleaned.length === 0) {
    return null;
  }
  if (RESERVED_KEYS.has(cleaned.toLowerCase())) {
    return null;
  }
  if (!RAW_INVITE_TOKEN_REGEX.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function hasDisallowedControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    const isWhitespaceControl = code === 0x09 || code === 0x0a || code === 0x0d;
    if (!isWhitespaceControl && (code <= 0x1f || code === 0x7f)) {
      return true;
    }
  }
  return false;
}

export function parseInviteCodeInput(raw: string): string | null {
  if (typeof raw !== "string" || raw.length > MAX_INVITE_INPUT_LENGTH) {
    return null;
  }
  const withoutZeroWidth = raw.replace(ZERO_WIDTH_REGEX, "");
  if (hasDisallowedControlChars(withoutZeroWidth)) {
    return null;
  }
  const trimmed = withoutZeroWidth.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const decodedEntities = trimmed.replace(/&amp;/gi, "&");

  // 1. Inspect embedded or standalone HTTP(S) URLs for `?join=<code>` only.
  //    Never trust URL paths or origins.
  let foundUrl = false;
  for (const match of decodedEntities.matchAll(URL_CANDIDATE_REGEX)) {
    foundUrl = true;
    const { core: cleanedUrl, trailing: trailingUrlPunctuation } = splitWrapperPunctuation(
      match[0],
    );
    if (trailingUrlPunctuation.includes("..")) {
      continue;
    }
    try {
      const parsed = new URL(cleanedUrl);
      const joinParam = parsed.searchParams.get("join");
      if (
        joinParam !== null &&
        !hasDisallowedControlChars(joinParam) &&
        !joinParam.includes("..")
      ) {
        const validated = validateInviteToken(joinParam);
        if (validated) {
          return validated;
        }
      }
    } catch {
      // Malformed URL candidate — continue scanning remaining text.
    }
  }

  // 2. Strip URL substrings before scanning for bare `ff_inv_` tokens so
  //    `https://evil.example/ff_inv_fake` is never misinterpreted as a code.
  //    Validate trailing characters strictly so malformed tokens (`ff_inv_abc/x`,
  //    `ff_inv_abc=1`, `ff_inv_abc..def`, `ff_inv_abc?x`) are rejected rather than truncated.
  const withoutUrls = decodedEntities.replace(URL_CANDIDATE_REGEX, " ");
  let sawInvalidBareToken = false;
  for (const bareMatch of withoutUrls.matchAll(BARE_INVITE_TOKEN_REGEX)) {
    const token = bareMatch[1];
    const trailing = bareMatch[2] ?? "";
    const trailingValid =
      trailing.length === 0 ||
      (ALLOWED_BARE_TRAILING_REGEX.test(trailing) && !trailing.includes(".."));
    if (!trailingValid) {
      sawInvalidBareToken = true;
      continue;
    }
    if (token) {
      const validated = validateInviteToken(token);
      if (validated) {
        return validated;
      }
    }
  }

  if (sawInvalidBareToken || foundUrl) {
    return null;
  }

  // 3. Single raw invite code token (no whitespace, `..`, or URL delimiters).
  if (/\s/.test(decodedEntities) || decodedEntities.includes("..")) {
    return null;
  }
  return validateInviteToken(decodedEntities);
}

export function buildInviteRedeemUrl(baseUrl: string, rawInput: string): string | null {
  const code = parseInviteCodeInput(rawInput);
  if (!code) {
    return null;
  }
  const safeBase = sanitizeAppBaseUrl(baseUrl, { allowHttpLocalhost: isLocalBrowserHost() });
  return `${safeBase}/?join=${encodeURIComponent(code)}`;
}

export function isInAppWebView(userAgent: string): boolean {
  if (!userAgent) return false;
  return /(Instagram|FBAN|FBAV|BytedanceWebview|musical_ly|TikTok|Snapchat|\bLine\/|LinkedInApp|;\s*wv\b)/i.test(
    userAgent,
  );
}

export interface InteractiveWeekInput {
  presetId: ScoringPresetId;
  avgDailySteps: number;
  avgSleepHours: number;
  weeklyZone2Minutes: number;
  avgDailyActiveMinutes: number;
  workoutsPerWeek: number;
  activeDaysPerWeek?: number | undefined;
  cardioImproved?: boolean | undefined;
  allyFlexCategory?: MetricCategory | null | undefined;
  allyFlexTargetPoints?: number | undefined;
}

export interface InteractiveWeekPreview {
  presetId: ScoringPresetId;
  ruleset: ScoringRuleset;
  stepPoints: number;
  sleepPoints: number;
  zone2Points: number;
  activeMinutesPoints: number;
  workoutBonusPoints: number;
  activePoints: number;
  consistencyStreakDays: number;
  consistencyPoints: number;
  cardioTrendPoints: number;
  allyFlexPoints: number;
  ownTotalPoints: number;
  totalPoints: number;
}

function clampNonNegative(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    return 0;
  }
  return value;
}

function clampActiveDays(value: number | undefined): number {
  if (value === undefined) {
    return 7;
  }
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(7, Math.max(0, Math.trunc(value)));
}

export function computeInteractiveWeekPreview(input: InteractiveWeekInput): InteractiveWeekPreview {
  const preset = SCORING_PRESETS[input.presetId];
  const ruleset = preset.ruleset;

  const dailySteps = Math.round(clampNonNegative(input.avgDailySteps));
  const dailySleepMinutes = Math.round(clampNonNegative(input.avgSleepHours) * 60);
  const weeklyZone2 = Math.round(clampNonNegative(input.weeklyZone2Minutes));
  const dailyActiveMinutes = Math.round(clampNonNegative(input.avgDailyActiveMinutes));
  const totalWorkouts = Math.trunc(clampNonNegative(input.workoutsPerWeek));
  const activeDays = clampActiveDays(input.activeDaysPerWeek);

  const baseWorkoutsPerActiveDay = activeDays > 0 ? Math.floor(totalWorkouts / activeDays) : 0;
  const extraWorkoutDays = activeDays > 0 ? totalWorkouts % activeDays : 0;

  let stepsSum = 0;
  let sleepSum = 0;
  let activeMinutesSum = 0;
  let workoutBonusSum = 0;
  let activeTotalSum = 0;

  const syntheticSnapshots: DailyMetricSnapshot[] = [];
  for (let day = 0; day < 7; day++) {
    const isActiveDay = day < activeDays;
    const daySteps = isActiveDay ? dailySteps : 0;
    const dayActiveMinutes = isActiveDay ? dailyActiveMinutes : 0;
    const dayWorkouts = isActiveDay
      ? baseWorkoutsPerActiveDay + (day < extraWorkoutDays ? 1 : 0)
      : 0;

    stepsSum += scoreDailySteps(daySteps, ruleset);
    sleepSum += scoreDailySleep(dailySleepMinutes, ruleset);
    const activeRes = scoreDailyActiveAndWorkouts(dayActiveMinutes, dayWorkouts, ruleset);
    activeMinutesSum += activeRes.activePoints;
    workoutBonusSum += activeRes.workoutBonusPoints;
    activeTotalSum += activeRes.totalPoints;

    syntheticSnapshots.push({
      idempotencyKey: `preview-day-${day}`,
      userId: "preview",
      source: "preview",
      localDate: `2026-12-${String(14 + day).padStart(2, "0")}`,
      steps: daySteps,
      sleepMinutes: dailySleepMinutes,
      zone2Minutes: day === 0 ? weeklyZone2 : 0,
      activeMinutes: dayActiveMinutes,
      workoutCount: dayWorkouts,
      provenance: "watch",
    });
  }

  const stepPoints = roundPoints(stepsSum);
  const sleepPoints = roundPoints(sleepSum);
  const zone2Points = scoreWeeklyZone2(weeklyZone2, ruleset);
  const activeMinutesPoints = roundPoints(activeMinutesSum);
  const workoutBonusPoints = roundPoints(workoutBonusSum);
  const activePoints = roundPoints(activeTotalSum);

  const consistency = scoreWeeklyConsistency(syntheticSnapshots, ruleset);
  const consistencyPoints = consistency.bonusPoints;
  const cardioTrendPoints = input.cardioImproved ? roundPoints(ruleset.cardioTrendWeeklyBonus) : 0;

  const allyFlexPoints =
    input.allyFlexCategory && input.allyFlexTargetPoints !== undefined
      ? roundPoints(clampNonNegative(input.allyFlexTargetPoints))
      : 0;

  const ownTotalPoints = roundPoints(
    stepPoints + sleepPoints + zone2Points + activePoints + consistencyPoints + cardioTrendPoints,
  );
  const totalPoints = roundPoints(ownTotalPoints + allyFlexPoints);

  return {
    presetId: input.presetId,
    ruleset,
    stepPoints,
    sleepPoints,
    zone2Points,
    activeMinutesPoints,
    workoutBonusPoints,
    activePoints,
    consistencyStreakDays: consistency.streakDays,
    consistencyPoints,
    cardioTrendPoints,
    allyFlexPoints,
    ownTotalPoints,
    totalPoints,
  };
}
