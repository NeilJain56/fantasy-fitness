import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  assertCleanObjectKeys,
  ConnectorValidationError,
  FitbitConnector,
  type NormalizedPayload,
  StravaConnector,
} from "@fantasy-fitness/connectors";
import {
  addCalendarDays,
  buildSeasonWeeks,
  getLocalDateInTimeZone,
  getMatchupWindowStatus,
  isLocalDateInWeek,
  isTimestampInWeek,
  isValidTimeZone,
  type WeekWindow,
} from "@fantasy-fitness/scoring-engine";
import { type AuthVerifier, resolveRequestAuth } from "../auth.js";
import { HttpError, readJsonBody, sendJson } from "../http.js";
import {
  decryptSecret,
  encryptSecret,
  generatePkcePair,
  parseEncryptionKey,
  signOAuthState,
  verifyOAuthState,
} from "../oauth-crypto.js";
import type { AppStore, OAuthConnectionRecord, OAuthProvider } from "../store.js";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const OAUTH_STATE_TTL_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 5 * 60_000;
const stravaConnector = new StravaConnector();
const fitbitConnector = new FitbitConnector();

export interface OAuthFeatureFlags {
  strava: boolean;
  fitbit: boolean;
}

export interface OAuthRouteDeps {
  store: AppStore;
  authVerifier?: AuthVerifier | undefined;
  now: () => Date;
  oauthFetch?: typeof fetch | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}

interface ProviderRuntimeConfig {
  provider: OAuthProvider;
  clientId: string;
  clientSecret: string;
  encryptionKey: Buffer;
}

function parseProvider(raw: string): OAuthProvider {
  if (raw === "strava" || raw === "fitbit") {
    return raw;
  }
  throw new HttpError(400, "UNSUPPORTED_PROVIDER", `Unsupported OAuth provider "${raw}".`);
}

export function resolveOAuthFeatureFlags(env: NodeJS.ProcessEnv = process.env): OAuthFeatureFlags {
  if (env.K_SERVICE?.trim() && !env.PUBLIC_BASE_URL?.trim()) {
    return { strava: false, fitbit: false };
  }
  const key = parseEncryptionKey(env.OAUTH_TOKEN_ENCRYPTION_KEY);
  if (!key) {
    return { strava: false, fitbit: false };
  }
  return {
    strava: Boolean(env.STRAVA_CLIENT_ID?.trim() && env.STRAVA_CLIENT_SECRET?.trim()),
    fitbit: Boolean(env.FITBIT_CLIENT_ID?.trim() && env.FITBIT_CLIENT_SECRET?.trim()),
  };
}

function requireProviderConfig(
  provider: OAuthProvider,
  env: NodeJS.ProcessEnv,
): ProviderRuntimeConfig {
  const key = parseEncryptionKey(env.OAUTH_TOKEN_ENCRYPTION_KEY);
  if (!key) {
    throw new HttpError(
      503,
      "OAUTH_NOT_CONFIGURED",
      "OAuth encryption key is not configured on this server yet. Use Watch Shortcut or File Import instead.",
    );
  }
  const clientId =
    provider === "strava" ? env.STRAVA_CLIENT_ID?.trim() : env.FITBIT_CLIENT_ID?.trim();
  const clientSecret =
    provider === "strava" ? env.STRAVA_CLIENT_SECRET?.trim() : env.FITBIT_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new HttpError(
      503,
      "OAUTH_NOT_CONFIGURED",
      `${provider === "strava" ? "Strava" : "Fitbit"} OAuth is not configured on this server yet.`,
    );
  }
  return {
    provider,
    clientId,
    clientSecret,
    encryptionKey: key,
  };
}

function resolveCanonicalRedirectUri(req: IncomingMessage, env: NodeJS.ProcessEnv): string {
  const configuredBase = env.PUBLIC_BASE_URL?.trim();
  if (configuredBase) {
    return `${configuredBase.replace(/\/+$/, "")}/oauth/callback`;
  }
  if (env.K_SERVICE?.trim()) {
    throw new HttpError(
      503,
      "OAUTH_NOT_CONFIGURED",
      "PUBLIC_BASE_URL must be configured for production OAuth callbacks.",
    );
  }
  const rawHost = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
  if (/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(rawHost)) {
    return `http://${rawHost}/oauth/callback`;
  }
  throw new HttpError(
    503,
    "OAUTH_NOT_CONFIGURED",
    "PUBLIC_BASE_URL is required outside localhost development.",
  );
}

function toSafeConnectionDto(conn: OAuthConnectionRecord) {
  return {
    provider: conn.provider,
    connectedAt: conn.connectedAt,
    lastSyncedAt: conn.lastSyncedAt ?? null,
    lastSyncStatus: conn.lastSyncStatus ?? null,
    scopes: conn.scopes,
    externalAthleteId: conn.externalAthleteId,
  };
}

function buildAuthorizeUrl(params: {
  provider: OAuthProvider;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  if (params.provider === "strava") {
    const u = new URL("https://www.strava.com/oauth/authorize");
    u.searchParams.set("client_id", params.clientId);
    u.searchParams.set("response_type", "code");
    u.searchParams.set("redirect_uri", params.redirectUri);
    u.searchParams.set("approval_prompt", "auto");
    u.searchParams.set("scope", "activity:read_all");
    u.searchParams.set("state", params.state);
    u.searchParams.set("code_challenge", params.codeChallenge);
    u.searchParams.set("code_challenge_method", "S256");
    return u.toString();
  }
  const u = new URL("https://www.fitbit.com/oauth2/authorize");
  u.searchParams.set("client_id", params.clientId);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("redirect_uri", params.redirectUri);
  u.searchParams.set("scope", "activity heartrate sleep cardio_fitness");
  u.searchParams.set("state", params.state);
  u.searchParams.set("code_challenge", params.codeChallenge);
  u.searchParams.set("code_challenge_method", "S256");
  return u.toString();
}

interface ProviderTokenResponse {
  accessToken: string;
  refreshToken: string;
  expiresAtUtc: string;
  externalAthleteId: string;
  scopes: string[];
}

async function parseUpstreamJson(
  res: Response,
  errorCode: string,
  contextLabel: string,
): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new HttpError(502, errorCode, `${contextLabel} returned invalid JSON.`);
  }
}

async function exchangeOrRefreshToken(params: {
  config: ProviderRuntimeConfig;
  grantType: "authorization_code" | "refresh_token";
  code?: string;
  codeVerifier?: string;
  redirectUri?: string;
  refreshToken?: string;
  existingAthleteId?: string;
  existingScopes?: string[];
  nowMs: number;
  fetchFn: typeof fetch;
}): Promise<ProviderTokenResponse> {
  const { config, fetchFn } = params;

  if (config.provider === "strava") {
    const form = new URLSearchParams();
    form.set("client_id", config.clientId);
    form.set("client_secret", config.clientSecret);
    form.set("grant_type", params.grantType);
    if (params.grantType === "authorization_code") {
      form.set("code", params.code ?? "");
      if (params.codeVerifier) form.set("code_verifier", params.codeVerifier);
      if (params.redirectUri) form.set("redirect_uri", params.redirectUri);
    } else {
      form.set("refresh_token", params.refreshToken ?? "");
    }

    const res = await fetchFn("https://www.strava.com/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (!res.ok) {
      throw new HttpError(
        502,
        "OAUTH_EXCHANGE_FAILED",
        `Strava token exchange failed with status ${res.status}.`,
      );
    }
    const rawJson = await parseUpstreamJson(res, "OAUTH_EXCHANGE_FAILED", "Strava token endpoint");
    if (!isPlainRecord(rawJson)) {
      throw new HttpError(502, "OAUTH_EXCHANGE_FAILED", "Strava returned non-object token JSON.");
    }
    const json = rawJson;
    const accessToken = typeof json.access_token === "string" ? json.access_token : "";
    const refreshToken =
      typeof json.refresh_token === "string" ? json.refresh_token : (params.refreshToken ?? "");
    if (!accessToken || !refreshToken) {
      throw new HttpError(502, "OAUTH_EXCHANGE_FAILED", "Strava did not return OAuth tokens.");
    }
    const expiresAtSec =
      typeof json.expires_at === "number" && Number.isFinite(json.expires_at)
        ? json.expires_at
        : Math.floor(params.nowMs / 1000) +
          (typeof json.expires_in === "number" ? json.expires_in : 21600);
    const athleteObj = isPlainRecord(json.athlete) ? json.athlete : null;
    const athleteIdRaw = athleteObj?.id;
    const externalAthleteId =
      typeof athleteIdRaw === "number" || typeof athleteIdRaw === "string"
        ? String(athleteIdRaw)
        : (params.existingAthleteId ?? "strava-athlete");
    const scopes =
      typeof json.scope === "string" && json.scope.trim()
        ? json.scope.split(/[,\s]+/).filter(Boolean)
        : (params.existingScopes ?? ["activity:read_all"]);
    return {
      accessToken,
      refreshToken,
      expiresAtUtc: new Date(expiresAtSec * 1000).toISOString(),
      externalAthleteId,
      scopes,
    };
  }

  // Fitbit OAuth 2.0
  const basicAuth = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
  const form = new URLSearchParams();
  form.set("grant_type", params.grantType);
  if (params.grantType === "authorization_code") {
    form.set("code", params.code ?? "");
    if (params.redirectUri) form.set("redirect_uri", params.redirectUri);
    if (params.codeVerifier) form.set("code_verifier", params.codeVerifier);
  } else {
    form.set("refresh_token", params.refreshToken ?? "");
  }

  const res = await fetchFn("https://api.fitbit.com/oauth2/token", {
    method: "POST",
    headers: {
      authorization: `Basic ${basicAuth}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });
  if (!res.ok) {
    throw new HttpError(
      502,
      "OAUTH_EXCHANGE_FAILED",
      `Fitbit token exchange failed with status ${res.status}.`,
    );
  }
  const rawJson = await parseUpstreamJson(res, "OAUTH_EXCHANGE_FAILED", "Fitbit token endpoint");
  if (!isPlainRecord(rawJson)) {
    throw new HttpError(502, "OAUTH_EXCHANGE_FAILED", "Fitbit returned non-object token JSON.");
  }
  const json = rawJson;
  const accessToken = typeof json.access_token === "string" ? json.access_token : "";
  const refreshToken =
    typeof json.refresh_token === "string" ? json.refresh_token : (params.refreshToken ?? "");
  if (!accessToken || !refreshToken) {
    throw new HttpError(502, "OAUTH_EXCHANGE_FAILED", "Fitbit did not return OAuth tokens.");
  }
  const expiresInSec =
    typeof json.expires_in === "number" && Number.isFinite(json.expires_in)
      ? json.expires_in
      : 28800;
  const externalAthleteId =
    typeof json.user_id === "string" && json.user_id.trim()
      ? json.user_id.trim()
      : (params.existingAthleteId ?? "fitbit-user");
  const scopes =
    typeof json.scope === "string" && json.scope.trim()
      ? json.scope.split(/[,\s]+/).filter(Boolean)
      : (params.existingScopes ?? ["activity", "heartrate", "sleep", "cardio_fitness"]);
  return {
    accessToken,
    refreshToken,
    expiresAtUtc: new Date(params.nowMs + expiresInSec * 1000).toISOString(),
    externalAthleteId,
    scopes,
  };
}

async function fetchJsonOptional(
  url: string,
  accessToken: string,
  fetchFn: typeof fetch,
): Promise<{ status: number; data: Record<string, unknown> | null }> {
  const res = await fetchFn(url, {
    method: "GET",
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    throw new HttpError(502, "OAUTH_UPSTREAM_UNAUTHORIZED", "Wearable OAuth token was rejected.");
  }
  if (!res.ok) {
    return { status: res.status, data: null };
  }
  const parsed = await parseUpstreamJson(res, "OAUTH_SYNC_FAILED", "Fitbit API");
  return { status: res.status, data: isPlainRecord(parsed) ? parsed : null };
}

async function fetchProviderNormalizedPayload(params: {
  provider: OAuthProvider;
  userId: string;
  accessToken: string;
  timeZone: string;
  now: Date;
  fetchFn: typeof fetch;
}): Promise<NormalizedPayload | null> {
  const nowIso = params.now.toISOString();
  const todayLocalDate = getLocalDateInTimeZone(nowIso, params.timeZone);
  const startDate = addCalendarDays(todayLocalDate, -6);

  if (params.provider === "strava") {
    const afterEpochSec = Math.floor((params.now.getTime() - 7 * 86_400_000) / 1000);
    const url = `https://www.strava.com/api/v3/athlete/activities?after=${afterEpochSec}&per_page=100`;
    const res = await params.fetchFn(url, {
      method: "GET",
      headers: { authorization: `Bearer ${params.accessToken}` },
    });
    if (res.status === 401) {
      throw new HttpError(502, "OAUTH_UPSTREAM_UNAUTHORIZED", "Strava access token rejected.");
    }
    if (!res.ok) {
      throw new HttpError(502, "OAUTH_SYNC_FAILED", `Strava API returned status ${res.status}.`);
    }
    const raw = await parseUpstreamJson(res, "OAUTH_SYNC_FAILED", "Strava activities API");
    if (!Array.isArray(raw)) {
      throw new HttpError(502, "OAUTH_SYNC_FAILED", "Unexpected Strava activities response.");
    }
    if (raw.length === 0) {
      return null;
    }
    return stravaConnector.normalize(raw, {
      userId: params.userId,
      defaultTimeZone: params.timeZone,
    });
  }

  // Fitbit 7-day range pull across activity, heart rate, sleep, cardio score, and workout logs
  const tomorrowDate = addCalendarDays(todayLocalDate, 1);
  const [stepsRes, veryActiveRes, fairlyActiveRes, heartRes, sleepRes, cardioRes, activitiesRes] =
    await Promise.all([
      fetchJsonOptional(
        `https://api.fitbit.com/1/user/-/activities/steps/date/${startDate}/${todayLocalDate}.json`,
        params.accessToken,
        params.fetchFn,
      ),
      fetchJsonOptional(
        `https://api.fitbit.com/1/user/-/activities/minutesVeryActive/date/${startDate}/${todayLocalDate}.json`,
        params.accessToken,
        params.fetchFn,
      ),
      fetchJsonOptional(
        `https://api.fitbit.com/1/user/-/activities/minutesFairlyActive/date/${startDate}/${todayLocalDate}.json`,
        params.accessToken,
        params.fetchFn,
      ),
      fetchJsonOptional(
        `https://api.fitbit.com/1/user/-/activities/heart/date/${startDate}/${todayLocalDate}.json`,
        params.accessToken,
        params.fetchFn,
      ),
      fetchJsonOptional(
        `https://api.fitbit.com/1.2/user/-/sleep/date/${startDate}/${todayLocalDate}.json`,
        params.accessToken,
        params.fetchFn,
      ),
      fetchJsonOptional(
        `https://api.fitbit.com/1/user/-/cardioscore/date/${startDate}/${todayLocalDate}.json`,
        params.accessToken,
        params.fetchFn,
      ),
      fetchJsonOptional(
        `https://api.fitbit.com/1/user/-/activities/list.json?beforeDate=${tomorrowDate}&sort=desc&limit=50&offset=0`,
        params.accessToken,
        params.fetchFn,
      ),
    ]);

  const dayBuilders = new Map<
    string,
    {
      localDate: string;
      steps: number;
      sleepMinutes: number;
      activeMinutes: number;
      zone2Minutes: number;
      restingHr?: number;
      vo2Max?: number | string;
    }
  >();

  const ensureDay = (dateStr: string) => {
    let rec = dayBuilders.get(dateStr);
    if (!rec) {
      rec = {
        localDate: dateStr,
        steps: 0,
        sleepMinutes: 0,
        activeMinutes: 0,
        zone2Minutes: 0,
      };
      dayBuilders.set(dateStr, rec);
    }
    return rec;
  };

  const applyTimeSeries = (
    data: Record<string, unknown> | null,
    key: string,
    assign: (rec: ReturnType<typeof ensureDay>, value: number) => void,
  ) => {
    const arr = data?.[key];
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (!isPlainRecord(item) || typeof item.dateTime !== "string") continue;
      const val = Number(item.value);
      if (!Number.isFinite(val) || val < 0) continue;
      assign(ensureDay(item.dateTime), Math.round(val));
    }
  };

  applyTimeSeries(stepsRes.data, "activities-steps", (rec, v) => {
    rec.steps = v;
  });
  applyTimeSeries(veryActiveRes.data, "activities-minutesVeryActive", (rec, v) => {
    rec.activeMinutes = Math.min(1440, rec.activeMinutes + v);
  });
  applyTimeSeries(fairlyActiveRes.data, "activities-minutesFairlyActive", (rec, v) => {
    rec.activeMinutes = Math.min(1440, rec.activeMinutes + v);
  });

  if (Array.isArray(heartRes.data?.["activities-heart"])) {
    for (const item of heartRes.data["activities-heart"] as unknown[]) {
      if (!isPlainRecord(item) || typeof item.dateTime !== "string" || !isPlainRecord(item.value)) {
        continue;
      }
      const rec = ensureDay(item.dateTime);
      if (typeof item.value.restingHeartRate === "number") {
        rec.restingHr = Math.round(item.value.restingHeartRate);
      }
      if (Array.isArray(item.value.heartRateZones)) {
        for (const z of item.value.heartRateZones) {
          if (
            isPlainRecord(z) &&
            typeof z.name === "string" &&
            z.name.toLowerCase().includes("fat burn") &&
            typeof z.minutes === "number"
          ) {
            rec.zone2Minutes = Math.min(1440, Math.max(0, Math.round(z.minutes)));
          }
        }
      }
    }
  }

  if (Array.isArray(sleepRes.data?.sleep)) {
    for (const s of sleepRes.data.sleep as unknown[]) {
      if (!isPlainRecord(s) || typeof s.dateOfSleep !== "string") continue;
      if (typeof s.minutesAsleep === "number" && Number.isFinite(s.minutesAsleep)) {
        const rec = ensureDay(s.dateOfSleep);
        rec.sleepMinutes = Math.min(
          1440,
          rec.sleepMinutes + Math.max(0, Math.round(s.minutesAsleep)),
        );
      }
    }
  }

  if (Array.isArray(cardioRes.data?.cardioScore)) {
    for (const c of cardioRes.data.cardioScore as unknown[]) {
      if (!isPlainRecord(c) || typeof c.dateTime !== "string" || !isPlainRecord(c.value)) continue;
      if (typeof c.value.vo2Max === "number" || typeof c.value.vo2Max === "string") {
        ensureDay(c.dateTime).vo2Max = c.value.vo2Max;
      }
    }
  }

  const rawActivities = Array.isArray(activitiesRes.data?.activities)
    ? (activitiesRes.data.activities as unknown[])
    : [];

  const days = [...dayBuilders.values()].filter(
    (d) =>
      d.steps > 0 ||
      d.sleepMinutes > 0 ||
      d.activeMinutes > 0 ||
      d.zone2Minutes > 0 ||
      d.restingHr !== undefined ||
      d.vo2Max !== undefined,
  );

  if (days.length === 0 && rawActivities.length === 0) {
    return null;
  }

  return fitbitConnector.normalize(
    {
      days,
      activities: rawActivities.slice(0, 100),
    },
    {
      userId: params.userId,
      defaultTimeZone: params.timeZone,
    },
  );
}

async function listFinalizedWindows(
  store: AppStore,
  userId: string,
  nowUtcIso: string,
): Promise<WeekWindow[]> {
  const leagues = await store.listLeaguesForUser(userId);
  const finalWindows: WeekWindow[] = [];
  for (const league of leagues) {
    const windows = buildSeasonWeeks({
      seasonStartDate: league.seasonStartDate,
      totalWeeks: league.totalWeeks,
      timeZone: league.timezone,
      statCorrectionHours: league.statCorrectionHours,
    });
    for (const w of windows) {
      if (getMatchupWindowStatus(w, nowUtcIso) === "final") {
        finalWindows.push(w);
      }
    }
  }
  return finalWindows;
}

async function persistUnlockedOAuthSync(params: {
  store: AppStore;
  userId: string;
  normalized: NormalizedPayload | null;
  now: Date;
}): Promise<{ snapshotsUpserted: number; workoutsUpserted: number; skippedLockedCount: number }> {
  if (!params.normalized) {
    return { snapshotsUpserted: 0, workoutsUpserted: 0, skippedLockedCount: 0 };
  }
  const nowUtcIso = params.now.toISOString();
  const maxFutureLocalDate = addCalendarDays(getLocalDateInTimeZone(nowUtcIso, "UTC"), 2);
  const maxFutureWorkoutMs = params.now.getTime() + 48 * 3_600_000;
  const finalWindows = await listFinalizedWindows(params.store, params.userId, nowUtcIso);

  let snapshotsUpserted = 0;
  let workoutsUpserted = 0;
  let skippedLockedCount = 0;

  for (const snap of params.normalized.snapshots) {
    if (
      snap.localDate > maxFutureLocalDate ||
      finalWindows.some((w) => isLocalDateInWeek(snap.localDate, w))
    ) {
      skippedLockedCount += 1;
      continue;
    }
    await params.store.upsertDailySnapshot(snap);
    snapshotsUpserted += 1;
  }

  const existingWorkouts =
    params.normalized.workouts.length > 0
      ? await params.store.listWorkoutsByKeys(
          params.normalized.workouts.map((w) => w.idempotencyKey),
          params.userId,
        )
      : [];
  const existingWorkoutStartedByKey = new Map(
    existingWorkouts.map((w) => [w.idempotencyKey, w.startedAt]),
  );

  for (const workout of params.normalized.workouts) {
    const existingStartedAt = existingWorkoutStartedByKey.get(workout.idempotencyKey);
    if (
      Date.parse(workout.startedAt) > maxFutureWorkoutMs ||
      finalWindows.some((w) => isTimestampInWeek(workout.startedAt, w)) ||
      (existingStartedAt !== undefined &&
        finalWindows.some((w) => isTimestampInWeek(existingStartedAt, w)))
    ) {
      skippedLockedCount += 1;
      continue;
    }
    await params.store.upsertWorkout(workout);
    workoutsUpserted += 1;
  }

  return { snapshotsUpserted, workoutsUpserted, skippedLockedCount };
}

function assertUserSession(
  auth: Awaited<ReturnType<typeof resolveRequestAuth>>,
): asserts auth is { kind: "user"; uid: string; email?: string; displayName?: string } {
  if (auth.kind !== "user") {
    throw new HttpError(
      403,
      "FORBIDDEN_TOKEN_SCOPE",
      "Personal sync tokens cannot manage OAuth gear connections.",
    );
  }
}

export async function handleOAuthRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: OAuthRouteDeps,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const pathname = url.pathname;
  const env = deps.env ?? process.env;
  const fetchFn = deps.oauthFetch ?? fetch;

  if (pathname === "/api/oauth/connections" && method === "GET") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);
    const records = await deps.store.listOAuthConnections(auth.uid);
    sendJson(res, 200, {
      available: resolveOAuthFeatureFlags(env),
      connections: records.map(toSafeConnectionDto),
    });
    return true;
  }

  const startMatch = /^\/api\/oauth\/([^/]+)\/start$/.exec(pathname);
  if (startMatch && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);
    const provider = parseProvider(startMatch[1] ?? "");
    const config = requireProviderConfig(provider, env);
    const redirectUri = resolveCanonicalRedirectUri(req, env);

    const nowDate = deps.now();
    const nowMs = nowDate.getTime();
    const expMs = nowMs + OAUTH_STATE_TTL_MS;
    const expiresAt = new Date(expMs).toISOString();
    const nonce = randomBytes(16).toString("hex");
    const { codeVerifier, codeChallenge } = generatePkcePair();

    await deps.store.createOAuthStateNonce({
      nonce,
      userId: auth.uid,
      provider,
      redirectUri,
      expiresAt,
      createdAt: nowDate.toISOString(),
    });

    const state = signOAuthState(
      {
        nonce,
        uid: auth.uid,
        provider,
        codeVerifier,
        redirectUri,
        expMs,
      },
      config.encryptionKey,
    );

    const authorizeUrl = buildAuthorizeUrl({
      provider,
      clientId: config.clientId,
      redirectUri,
      state,
      codeChallenge,
    });

    sendJson(res, 200, {
      provider,
      authorizeUrl,
      expiresAt,
    });
    return true;
  }

  const exchangeMatch = /^\/api\/oauth(?:\/([^/]+))?\/exchange$/.exec(pathname);
  if (exchangeMatch && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const key = parseEncryptionKey(env.OAUTH_TOKEN_ENCRYPTION_KEY);
    if (!key) {
      throw new HttpError(503, "OAUTH_NOT_CONFIGURED", "OAuth is not configured on this server.");
    }

    const body = await readJsonBody(req);
    if (!isPlainRecord(body)) {
      throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
    }
    try {
      assertCleanObjectKeys(body, "oauth.exchange");
    } catch (err) {
      if (err instanceof ConnectorValidationError) {
        throw new HttpError(400, err.code, err.message);
      }
      throw err;
    }

    const code = typeof body.code === "string" ? body.code.trim() : "";
    const stateToken = typeof body.state === "string" ? body.state.trim() : "";
    if (!code || !stateToken) {
      throw new HttpError(400, "INVALID_PAYLOAD", "Both code and state are required.");
    }

    const timeZone =
      typeof body.timeZone === "string" && isValidTimeZone(body.timeZone) ? body.timeZone : "UTC";

    const nowDate = deps.now();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();
    const statePayload = verifyOAuthState(stateToken, key, nowMs);
    if (!statePayload) {
      throw new HttpError(400, "INVALID_OAUTH_STATE", "Invalid or expired OAuth state parameter.");
    }
    if (exchangeMatch[1] !== undefined) {
      const routeProvider = parseProvider(exchangeMatch[1]);
      if (routeProvider !== statePayload.provider) {
        throw new HttpError(400, "INVALID_OAUTH_STATE", "OAuth provider mismatch in state.");
      }
    }
    if (statePayload.uid !== auth.uid) {
      throw new HttpError(
        403,
        "OAUTH_USER_MISMATCH",
        "OAuth callback belongs to a different signed-in account.",
      );
    }

    const config = requireProviderConfig(statePayload.provider, env);
    const consumeOutcome = await deps.store.consumeOAuthStateNonce(
      statePayload.nonce,
      auth.uid,
      statePayload.provider,
      nowIso,
    );
    if (consumeOutcome === "used") {
      throw new HttpError(409, "OAUTH_STATE_REPLAY", "OAuth state has already been used.");
    }
    if (consumeOutcome === "expired") {
      throw new HttpError(400, "INVALID_OAUTH_STATE", "OAuth login state has expired.");
    }
    if (consumeOutcome !== "ok") {
      throw new HttpError(403, "OAUTH_USER_MISMATCH", "OAuth state nonce verification failed.");
    }

    const tokenRes = await exchangeOrRefreshToken({
      config,
      grantType: "authorization_code",
      code,
      codeVerifier: statePayload.codeVerifier,
      redirectUri: statePayload.redirectUri,
      nowMs,
      fetchFn,
    });

    const connection: OAuthConnectionRecord = {
      connectionId: `${auth.uid}_${statePayload.provider}`,
      userId: auth.uid,
      provider: statePayload.provider,
      externalAthleteId: tokenRes.externalAthleteId,
      accessTokenEnc: encryptSecret(tokenRes.accessToken, config.encryptionKey),
      refreshTokenEnc: encryptSecret(tokenRes.refreshToken, config.encryptionKey),
      expiresAtUtc: tokenRes.expiresAtUtc,
      scopes: tokenRes.scopes,
      connectedAt: nowIso,
    };

    let syncSummary = { snapshotsUpserted: 0, workoutsUpserted: 0, skippedLockedCount: 0 };
    try {
      const normalized = await fetchProviderNormalizedPayload({
        provider: statePayload.provider,
        userId: auth.uid,
        accessToken: tokenRes.accessToken,
        timeZone,
        now: nowDate,
        fetchFn,
      });
      syncSummary = await persistUnlockedOAuthSync({
        store: deps.store,
        userId: auth.uid,
        normalized,
        now: nowDate,
      });
      connection.lastSyncedAt = nowIso;
      connection.lastSyncStatus = "ok";
    } catch {
      connection.lastSyncStatus = "initial_sync_deferred";
    }

    await deps.store.upsertOAuthConnection(connection);
    sendJson(res, 200, {
      ok: true,
      connection: toSafeConnectionDto(connection),
      ...syncSummary,
    });
    return true;
  }

  const syncMatch = /^\/api\/oauth\/([^/]+)\/sync$/.exec(pathname);
  if (syncMatch && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);
    const provider = parseProvider(syncMatch[1] ?? "");
    const config = requireProviderConfig(provider, env);

    const existing = await deps.store.getOAuthConnection(auth.uid, provider);
    if (!existing) {
      throw new HttpError(
        404,
        "OAUTH_NOT_CONNECTED",
        `${provider === "strava" ? "Strava" : "Fitbit"} account is not connected.`,
      );
    }

    let timeZone = "UTC";
    const tzQuery = url.searchParams.get("timeZone");
    if (tzQuery) {
      if (!isValidTimeZone(tzQuery)) {
        throw new HttpError(400, "INVALID_TIMEZONE", `Invalid IANA timezone "${tzQuery}".`);
      }
      timeZone = tzQuery;
    }

    const nowDate = deps.now();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();

    let accessToken = decryptSecret(existing.accessTokenEnc, config.encryptionKey);
    let updatedConn: OAuthConnectionRecord = { ...existing };

    if (Date.parse(existing.expiresAtUtc) <= nowMs + REFRESH_MARGIN_MS) {
      const refreshToken = decryptSecret(existing.refreshTokenEnc, config.encryptionKey);
      const refreshed = await exchangeOrRefreshToken({
        config,
        grantType: "refresh_token",
        refreshToken,
        existingAthleteId: existing.externalAthleteId,
        existingScopes: existing.scopes,
        nowMs,
        fetchFn,
      });
      accessToken = refreshed.accessToken;
      updatedConn = {
        ...updatedConn,
        accessTokenEnc: encryptSecret(refreshed.accessToken, config.encryptionKey),
        refreshTokenEnc: encryptSecret(refreshed.refreshToken, config.encryptionKey),
        expiresAtUtc: refreshed.expiresAtUtc,
        scopes: refreshed.scopes,
      };
      await deps.store.upsertOAuthConnection(updatedConn);
    }

    let normalized: NormalizedPayload | null = null;
    try {
      normalized = await fetchProviderNormalizedPayload({
        provider,
        userId: auth.uid,
        accessToken,
        timeZone,
        now: nowDate,
        fetchFn,
      });
    } catch (err) {
      if (err instanceof ConnectorValidationError) {
        throw new HttpError(502, err.code, err.message);
      }
      throw err;
    }

    const syncSummary = await persistUnlockedOAuthSync({
      store: deps.store,
      userId: auth.uid,
      normalized,
      now: nowDate,
    });

    updatedConn.lastSyncedAt = nowIso;
    updatedConn.lastSyncStatus = "ok";
    await deps.store.upsertOAuthConnection(updatedConn);

    sendJson(res, 200, {
      ok: true,
      provider,
      syncedAt: nowIso,
      connection: toSafeConnectionDto(updatedConn),
      ...syncSummary,
    });
    return true;
  }

  const deleteMatch = /^\/api\/oauth\/([^/]+)$/.exec(pathname);
  if (deleteMatch && method === "DELETE") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);
    const provider = parseProvider(deleteMatch[1] ?? "");
    const deleted = await deps.store.deleteOAuthConnection(auth.uid, provider);
    if (!deleted) {
      throw new HttpError(404, "OAUTH_NOT_CONNECTED", "OAuth connection not found.");
    }
    sendJson(res, 200, { ok: true, provider, disconnected: true });
    return true;
  }

  return false;
}
