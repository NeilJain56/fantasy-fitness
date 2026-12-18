import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AppleShortcutConnector,
  buildAppleShortcutTemplate,
  ConnectorValidationError,
  hashSecretToken,
  ManualConnector,
  type NormalizedPayload,
  SimulatorConnector,
  type WearableConnector,
} from "@fantasy-fitness/connectors";
import {
  addCalendarDays,
  buildSeasonWeeks,
  getLocalDateInTimeZone,
  getMondayOnOrBefore,
  isLocalDateInWeek,
  isTimestampInWeek,
  isValidLocalDate,
  isValidTimeZone,
  scoreUserWeek,
} from "@fantasy-fitness/scoring-engine";
import {
  type AuthVerifier,
  INGEST_TOKEN_PREFIX,
  type RequestAuth,
  resolveRequestAuth,
} from "../auth.js";
import { HttpError, readJsonBody, sendJson } from "../http.js";
import type { AppStore } from "../store.js";

const appleShortcutConnector = new AppleShortcutConnector();
const manualConnector = new ManualConnector();
const simulatorConnector = new SimulatorConnector();

const USER_ALLOWED_CONNECTORS: Record<string, WearableConnector> = {
  manual: manualConnector,
  apple_shortcut: appleShortcutConnector,
  simulator: simulatorConnector,
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function getBaseUrl(req: IncomingMessage): string {
  const configuredBase = process.env.PUBLIC_BASE_URL?.trim();
  if (configuredBase) {
    return configuredBase.replace(/\/+$/, "");
  }
  const rawHost = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
  const host = /^[a-zA-Z0-9._:-]+$/.test(rawHost) ? rawHost : "localhost:8080";
  const forwardedProtoRaw = req.headers["x-forwarded-proto"];
  const firstProto =
    (Array.isArray(forwardedProtoRaw) ? forwardedProtoRaw[0] : forwardedProtoRaw)
      ?.split(",")[0]
      ?.trim()
      .toLowerCase() ?? "";
  const proto = firstProto === "https" ? "https" : "http";
  return `${proto}://${host}`;
}

function assertUserSession(
  auth: RequestAuth,
): asserts auth is Extract<RequestAuth, { kind: "user" }> {
  if (auth.kind !== "user") {
    throw new HttpError(
      403,
      "FORBIDDEN_TOKEN_SCOPE",
      "Personal sync tokens are restricted to metric ingestion.",
    );
  }
}

export interface IngestRouteDeps {
  store: AppStore;
  authVerifier?: AuthVerifier | undefined;
  now: () => Date;
}

export async function handleIngestRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: IngestRouteDeps,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const pathname = url.pathname;

  if (pathname === "/api/tokens/ingest" && (method === "POST" || method === "GET")) {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    if (method === "POST") {
      let label = "iPhone Apple Watch Shortcut";
      const body = await readJsonBody(req, { allowEmpty: true });
      if (body !== undefined) {
        if (!isPlainRecord(body)) {
          throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
        }
        if (body.label !== undefined) {
          if (
            typeof body.label !== "string" ||
            body.label.trim().length < 1 ||
            body.label.trim().length > 64
          ) {
            throw new HttpError(
              400,
              "INVALID_PAYLOAD",
              "label must be a string between 1 and 64 characters.",
            );
          }
          label = body.label.trim();
        }
      }

      const rawToken = `${INGEST_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
      const tokenId = `tok_${randomUUID()}`;
      const createdAt = deps.now().toISOString();

      await deps.store.createIngestToken({
        tokenId,
        tokenHash: hashSecretToken(rawToken),
        userId: auth.uid,
        label,
        createdAt,
      });

      sendJson(res, 201, {
        tokenId,
        token: rawToken,
        label,
        createdAt,
        shortcutGuide: buildAppleShortcutTemplate(getBaseUrl(req)),
      });
      return true;
    }

    const records = await deps.store.listIngestTokens(auth.uid);
    sendJson(res, 200, {
      tokens: records.map((r) => ({
        tokenId: r.tokenId,
        label: r.label,
        createdAt: r.createdAt,
        lastUsedAt: r.lastUsedAt ?? null,
        revokedAt: r.revokedAt ?? null,
      })),
    });
    return true;
  }

  const tokenDeleteMatch = /^\/api\/tokens\/ingest\/([^/]+)$/.exec(pathname);
  if (tokenDeleteMatch && method === "DELETE") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    let tokenId: string;
    try {
      tokenId = decodeURIComponent(tokenDeleteMatch[1] ?? "");
    } catch {
      throw new HttpError(400, "INVALID_TOKEN_ID", "Malformed tokenId encoding.");
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(tokenId)) {
      throw new HttpError(400, "INVALID_TOKEN_ID", "Invalid tokenId.");
    }
    const revoked = await deps.store.revokeIngestToken(tokenId, auth.uid, deps.now().toISOString());
    if (!revoked) {
      throw new HttpError(404, "TOKEN_NOT_FOUND", "Ingest token not found.");
    }
    sendJson(res, 200, { ok: true, tokenId, revoked: true });
    return true;
  }

  if (pathname === "/api/ingest/metrics" && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    const body = await readJsonBody(req);
    if (!isPlainRecord(body)) {
      throw new HttpError(400, "INVALID_PAYLOAD", "Request body must be a JSON object.");
    }

    let connector: WearableConnector;
    if (auth.kind === "ingest_token") {
      if (body.source !== undefined && body.source !== "apple_shortcut") {
        throw new HttpError(
          403,
          "FORBIDDEN_SOURCE",
          "Personal sync tokens may only submit apple_shortcut metrics.",
        );
      }
      connector = appleShortcutConnector;
    } else {
      if (body.source !== undefined && typeof body.source !== "string") {
        throw new HttpError(400, "UNSUPPORTED_SOURCE", "source must be a string when provided.");
      }
      const requestedSource = body.source ?? "manual";
      if (!Object.hasOwn(USER_ALLOWED_CONNECTORS, requestedSource)) {
        throw new HttpError(
          requestedSource === "oauth" ? 403 : 400,
          requestedSource === "oauth" ? "FORBIDDEN_SOURCE" : "UNSUPPORTED_SOURCE",
          requestedSource === "oauth"
            ? "OAuth provenance cannot be submitted directly by client requests."
            : `Unsupported ingest source "${requestedSource}".`,
        );
      }
      connector = USER_ALLOWED_CONNECTORS[requestedSource] as WearableConnector;
    }

    let normalized: NormalizedPayload;
    try {
      normalized = connector.normalize(body, {
        userId: auth.uid,
        defaultTimeZone: "UTC",
      });
    } catch (err) {
      if (err instanceof ConnectorValidationError) {
        throw new HttpError(400, err.code, err.message);
      }
      throw err;
    }

    const nowDate = deps.now();
    const nowMs = nowDate.getTime();
    const nowUtcIso = nowDate.toISOString();
    const maxFutureLocalDate = addCalendarDays(getLocalDateInTimeZone(nowUtcIso, "UTC"), 2);
    const maxFutureWorkoutMs = nowMs + 48 * 3_600_000;

    for (const snap of normalized.snapshots) {
      if (snap.localDate > maxFutureLocalDate) {
        throw new HttpError(
          400,
          "FUTURE_DATE_NOT_ALLOWED",
          `Cannot ingest future metrics for localDate "${snap.localDate}".`,
        );
      }
    }
    for (const workout of normalized.workouts) {
      if (Date.parse(workout.startedAt) > maxFutureWorkoutMs) {
        throw new HttpError(
          400,
          "FUTURE_DATE_NOT_ALLOWED",
          `Cannot ingest future workout timestamp "${workout.startedAt}".`,
        );
      }
    }

    const locked = await deps.store.isIngestTargetLockedForUser(
      auth.uid,
      {
        localDates: normalized.snapshots.map((s) => s.localDate),
        workoutTimestamps: normalized.workouts.map((w) => w.startedAt),
      },
      nowUtcIso,
    );
    if (locked) {
      throw new HttpError(
        409,
        "FINALIZED_WEEK_LOCKED",
        "Stat correction window has closed for one or more submitted dates.",
      );
    }

    for (const snap of normalized.snapshots) {
      await deps.store.upsertDailySnapshot(snap);
    }
    for (const workout of normalized.workouts) {
      await deps.store.upsertWorkout(workout);
    }
    if (auth.kind === "ingest_token") {
      await deps.store.touchIngestToken(auth.tokenId, nowUtcIso);
    }

    sendJson(res, 200, {
      ok: true,
      source: normalized.source,
      provenance: normalized.provenance,
      snapshotsUpserted: normalized.snapshots.length,
      workoutsUpserted: normalized.workouts.length,
    });
    return true;
  }

  if (pathname === "/api/me/metrics" && method === "GET") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const timeZone = url.searchParams.get("timeZone") ?? "UTC";
    if (!isValidTimeZone(timeZone)) {
      throw new HttpError(400, "INVALID_TIMEZONE", `Invalid IANA timezone "${timeZone}".`);
    }

    const todayLocalDate = getLocalDateInTimeZone(deps.now().toISOString(), timeZone);
    const weekStartParam = url.searchParams.get("weekStart") ?? getMondayOnOrBefore(todayLocalDate);
    if (!isValidLocalDate(weekStartParam)) {
      throw new HttpError(
        400,
        "INVALID_DATE",
        `weekStart must be YYYY-MM-DD, received "${weekStartParam}".`,
      );
    }

    const isDemo = url.searchParams.get("isDemo") === "true";
    const [window] = buildSeasonWeeks({
      seasonStartDate: weekStartParam,
      totalWeeks: 1,
      timeZone,
    });
    if (!window) {
      throw new HttpError(500, "WEEK_BUILD_FAILED", "Failed to build week window.");
    }

    const [allSnapshots, allWorkouts] = await Promise.all([
      deps.store.listUserSnapshots(auth.uid),
      deps.store.listUserWorkouts(auth.uid),
    ]);

    const visibleSnapshots = allSnapshots.filter(
      (s) => isLocalDateInWeek(s.localDate, window) && (isDemo || s.provenance !== "simulator"),
    );
    const visibleWorkouts = allWorkouts.filter(
      (w) => isTimestampInWeek(w.startedAt, window) && (isDemo || w.provenance !== "simulator"),
    );

    const breakdown = scoreUserWeek({
      userId: auth.uid,
      window,
      timeZone,
      snapshots: allSnapshots,
      workouts: allWorkouts,
      isDemoLeague: isDemo,
    });

    sendJson(res, 200, {
      userId: auth.uid,
      timeZone,
      isDemo,
      window,
      snapshots: visibleSnapshots,
      workouts: visibleWorkouts,
      breakdown,
    });
    return true;
  }

  return false;
}
