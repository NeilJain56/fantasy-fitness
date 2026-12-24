import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AppleHealthKitConnector,
  assertCleanObjectKeys,
  buildDailySnapshotKey,
  buildWorkoutKey,
  ConnectorValidationError,
  generateDeterministicMockWeek,
  HealthConnectConnector,
  hashSecretToken,
  type MockArchetype,
  type NormalizedPayload,
  SimulatorConnector,
  type WearableConnector,
} from "@fantasy-fitness/connectors";
import { normalizeNativeHealthSamples } from "@fantasy-fitness/connectors/native-health";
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
import { createDeletedUserTombstone } from "../account-tombstone.js";
import {
  type AuthVerifier,
  assertUserSession,
  INGEST_TOKEN_PREFIX,
  type RequestAuth,
  resolveRequestAuth,
} from "../auth.js";
import { HttpError, readJsonBody, sendJson } from "../http.js";
import { MAX_NATIVE_RAW_BODY_BYTES, parseNativeRawUpload } from "../native-raw.js";
import type { AppStore, DeleteUserAccountResult, IngestTokenRecord } from "../store.js";
import { computeUserSyncVerification } from "../sync-verification.js";

const MAX_CLEAR_WORKOUT_DATES = 14;
const MAX_ACTIVE_INGEST_TOKENS = 10;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

const appleHealthKitConnector = new AppleHealthKitConnector();
const healthConnectConnector = new HealthConnectConnector();
const simulatorConnector = new SimulatorConnector();

const USER_ALLOWED_CONNECTORS: Record<string, WearableConnector> = {
  simulator: simulatorConnector,
};

const MOCK_WATCH_ARCHETYPES = new Set(["runner", "sleeper", "balanced", "lifter"]);

const WEARABLE_ONLY_SOURCES = new Set([
  "apple_healthkit",
  "health_connect",
  "apple_shortcut",
  "health_auto_export",
  "oauth",
  "strava",
  "fitbit",
]);

function isPlainRecordLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function parseClearManualWorkoutDates(raw: unknown): string[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new HttpError(400, "INVALID_PAYLOAD", "clearManualWorkoutDates must be an array.");
  }
  if (raw.length > MAX_CLEAR_WORKOUT_DATES) {
    throw new HttpError(
      400,
      "OUT_OF_RANGE",
      `clearManualWorkoutDates cannot exceed ${MAX_CLEAR_WORKOUT_DATES} dates.`,
    );
  }
  const unique = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string" || !isValidLocalDate(item)) {
      throw new HttpError(
        400,
        "INVALID_DATE",
        `clearManualWorkoutDates entries must be valid YYYY-MM-DD dates, received "${String(item)}".`,
      );
    }
    unique.add(item);
  }
  return [...unique];
}

async function applyNormalizedIngest(params: {
  store: AppStore;
  auth: RequestAuth;
  normalized: NormalizedPayload | null;
  clearManualDates?: string[];
  now: () => Date;
}): Promise<{
  snapshotsUpserted: number;
  workoutsUpserted: number;
  workoutsDeleted: number;
  skippedLockedCount: number;
}> {
  const nowDate = params.now();
  const nowMs = nowDate.getTime();
  const nowUtcIso = nowDate.toISOString();
  const maxFutureLocalDate = addCalendarDays(getLocalDateInTimeZone(nowUtcIso, "UTC"), 2);
  const maxFutureWorkoutMs = nowMs + 48 * 3_600_000;

  const snapshots = params.normalized?.snapshots ?? [];
  const workouts = params.normalized?.workouts ?? [];
  const clearManualDates = params.clearManualDates ?? [];

  for (const snap of snapshots) {
    if (snap.localDate > maxFutureLocalDate) {
      throw new HttpError(
        400,
        "FUTURE_DATE_NOT_ALLOWED",
        `Cannot ingest future metrics for localDate "${snap.localDate}".`,
      );
    }
  }
  for (const clearDate of clearManualDates) {
    if (clearDate > maxFutureLocalDate) {
      throw new HttpError(
        400,
        "FUTURE_DATE_NOT_ALLOWED",
        `Cannot clear manual workouts for future localDate "${clearDate}".`,
      );
    }
  }
  for (const workout of workouts) {
    const startedMs = Date.parse(workout.startedAt);
    if (startedMs > maxFutureWorkoutMs) {
      throw new HttpError(
        400,
        "FUTURE_DATE_NOT_ALLOWED",
        `Cannot ingest future workout timestamp "${workout.startedAt}".`,
      );
    }
  }

  const clearKeys = clearManualDates.map((localDate) =>
    buildWorkoutKey(params.auth.uid, "manual", `manual-${localDate}`),
  );
  const incomingWorkoutKeys = workouts.map((w) => w.idempotencyKey);
  const allLookupKeys = [...new Set([...clearKeys, ...incomingWorkoutKeys])];
  const existingWorkouts =
    allLookupKeys.length > 0
      ? await params.store.listWorkoutsByKeys(allLookupKeys, params.auth.uid)
      : [];
  const existingWorkoutByKey = new Map(existingWorkouts.map((w) => [w.idempotencyKey, w]));

  const allLocalDates = [...new Set([...snapshots.map((s) => s.localDate), ...clearManualDates])];
  const allWorkoutTimestamps = [
    ...workouts.map((w) => w.startedAt),
    ...existingWorkouts.map((w) => w.startedAt),
  ];

  const provenance = params.normalized?.provenance ?? "manual";
  const lockReason = await params.store.isIngestTargetLockedForUser(
    params.auth.uid,
    {
      localDates: allLocalDates,
      workoutTimestamps: allWorkoutTimestamps,
    },
    nowUtcIso,
    { provenance },
  );
  if (lockReason === "MANUAL_WINDOW_CLOSED") {
    throw new HttpError(
      409,
      "MANUAL_WINDOW_CLOSED",
      "Manual weekly logs locked at Sunday night; automated wearable sync remains open during the correction period.",
    );
  }

  let snapshotsToWrite = snapshots;
  let workoutsToWrite = workouts;
  let skippedLockedCount = 0;

  if (lockReason === "FINALIZED_WEEK_LOCKED") {
    if (params.auth.kind !== "ingest_token") {
      throw new HttpError(
        409,
        "FINALIZED_WEEK_LOCKED",
        "Stat correction window has closed for one or more submitted dates.",
      );
    }

    const finalizedWindows = await params.store.listFinalizedMemberWindows(
      params.auth.uid,
      nowUtcIso,
    );

    const filteredSnapshots = [];
    for (const snap of snapshots) {
      if (finalizedWindows.some((w) => isLocalDateInWeek(snap.localDate, w))) {
        skippedLockedCount += 1;
        continue;
      }
      filteredSnapshots.push(snap);
    }

    const filteredWorkouts = [];
    for (const workout of workouts) {
      const existing = existingWorkoutByKey.get(workout.idempotencyKey);
      const timestampsToCheck = existing
        ? [workout.startedAt, existing.startedAt]
        : [workout.startedAt];
      if (finalizedWindows.some((w) => timestampsToCheck.some((ts) => isTimestampInWeek(ts, w)))) {
        skippedLockedCount += 1;
        continue;
      }
      filteredWorkouts.push(workout);
    }

    if (filteredSnapshots.length === 0 && filteredWorkouts.length === 0) {
      throw new HttpError(
        409,
        "FINALIZED_WEEK_LOCKED",
        "Stat correction window has closed for one or more submitted dates.",
      );
    }

    snapshotsToWrite = filteredSnapshots;
    workoutsToWrite = filteredWorkouts;
  }

  let workoutsDeleted = 0;
  for (const workoutKey of clearKeys) {
    const deleted = await params.store.deleteWorkout(workoutKey, params.auth.uid);
    if (deleted) {
      workoutsDeleted += 1;
    }
  }

  for (const snap of snapshotsToWrite) {
    await params.store.upsertDailySnapshot(snap);
  }
  for (const workout of workoutsToWrite) {
    await params.store.upsertWorkout(workout);
  }
  if (params.auth.kind === "ingest_token") {
    await params.store.touchIngestToken(params.auth.tokenId, nowUtcIso);
  }

  return {
    snapshotsUpserted: snapshotsToWrite.length,
    workoutsUpserted: workoutsToWrite.length,
    workoutsDeleted,
    skippedLockedCount,
  };
}

export interface IngestRouteDeps {
  store: AppStore;
  authVerifier?: AuthVerifier | undefined;
  now: () => Date;
  /** Staging/local only: enables POST /api/dev/mock-watch-sync (ENABLE_MOCK_WATCH=true). */
  mockWatchEnabled?: boolean | undefined;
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
      let replaceExistingWithLabel = false;
      let deviceId: string | undefined;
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
        if (body.replaceExistingWithLabel !== undefined) {
          if (typeof body.replaceExistingWithLabel !== "boolean") {
            throw new HttpError(
              400,
              "INVALID_PAYLOAD",
              "replaceExistingWithLabel must be a boolean when provided.",
            );
          }
          replaceExistingWithLabel = body.replaceExistingWithLabel;
        }
        if (body.deviceId !== undefined) {
          if (typeof body.deviceId !== "string" || !DEVICE_ID_PATTERN.test(body.deviceId)) {
            throw new HttpError(
              400,
              "INVALID_PAYLOAD",
              "deviceId must be 8-64 letters, digits, dashes or underscores.",
            );
          }
          deviceId = body.deviceId;
        }
      }

      const existingTokens = await deps.store.listIngestTokens(auth.uid);
      const activeTokens = existingTokens.filter((t) => t.revokedAt === undefined);
      // Each install of the app keeps its own token, so a second phone, an iPad or a reinstall never
      // revokes the token another install's background sync still uses. Requests without a deviceId
      // (older builds) keep the old behaviour and replace every token with the same label.
      const matchingActiveTokens = replaceExistingWithLabel
        ? activeTokens.filter(
            (t) => t.label === label && (deviceId === undefined || t.deviceId === deviceId),
          )
        : [];
      if (replaceExistingWithLabel && deviceId !== undefined) {
        // Reinstalls mint a new deviceId and abandon the old token. Rather than refuse once the
        // limit is reached, retire the least recently used tokens this app created itself.
        const otherAppTokens = activeTokens
          .filter((t) => t.label === label && !matchingActiveTokens.includes(t))
          .sort((a, b) => (a.lastUsedAt ?? a.createdAt).localeCompare(b.lastUsedAt ?? b.createdAt));
        while (
          activeTokens.length - matchingActiveTokens.length >= MAX_ACTIVE_INGEST_TOKENS &&
          otherAppTokens.length > 0
        ) {
          matchingActiveTokens.push(otherAppTokens.shift() as IngestTokenRecord);
        }
      }
      const remainingActiveCount = activeTokens.length - matchingActiveTokens.length;
      if (remainingActiveCount >= MAX_ACTIVE_INGEST_TOKENS) {
        throw new HttpError(
          409,
          "TOKEN_LIMIT_REACHED",
          `You can have at most ${MAX_ACTIVE_INGEST_TOKENS} active sync tokens. Revoke an unused token first.`,
        );
      }

      const createdAt = deps.now().toISOString();
      for (const oldToken of matchingActiveTokens) {
        await deps.store.revokeIngestToken(oldToken.tokenId, auth.uid, createdAt);
      }

      const rawToken = `${INGEST_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
      const tokenId = `tok_${randomUUID()}`;

      await deps.store.createIngestToken({
        tokenId,
        tokenHash: hashSecretToken(rawToken),
        userId: auth.uid,
        label,
        ...(deviceId !== undefined ? { deviceId } : {}),
        createdAt,
      });

      sendJson(res, 201, {
        tokenId,
        token: rawToken,
        label,
        createdAt,
        ...(matchingActiveTokens.length > 0
          ? { rotatedTokenIds: matchingActiveTokens.map((t) => t.tokenId) }
          : {}),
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

  if (pathname === "/api/ingest/test" && method === "POST") {
    throw new HttpError(
      410,
      "WEBHOOK_RETIRED",
      "Direct webhook and shortcut ingestion is retired. Sync via the Scrimmage iOS or Android mobile app.",
    );
  }

  if (pathname === "/api/me/sync-status" && method === "GET") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const status = await computeUserSyncVerification(
      deps.store,
      auth.uid,
      deps.now().toISOString(),
    );
    sendJson(res, 200, status);
    return true;
  }

  if (pathname === "/api/me/data" && method === "DELETE") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const body = await readJsonBody(req);
    if (!isPlainRecord(body) || body.confirm !== "DELETE_MY_DATA") {
      throw new HttpError(
        400,
        "CONFIRMATION_REQUIRED",
        'Confirm permanent health data deletion by passing { "confirm": "DELETE_MY_DATA" }.',
      );
    }
    const deleted = await deps.store.deleteAllUserData(auth.uid);
    sendJson(res, 200, {
      ok: true,
      deletedAt: deps.now().toISOString(),
      deleted,
    });
    return true;
  }

  if (pathname === "/api/me/account" && method === "DELETE") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const body = await readJsonBody(req);
    if (!isPlainRecord(body) || body.confirm !== "DELETE_MY_ACCOUNT") {
      throw new HttpError(
        400,
        "CONFIRMATION_REQUIRED",
        'Confirm permanent account deletion by passing { "confirm": "DELETE_MY_ACCOUNT" }.',
      );
    }

    const nowIso = deps.now().toISOString();
    const leagues = await deps.store.listLeaguesForUser(auth.uid);
    let leaguesDeleted = 0;
    let leaguesExited = 0;

    for (const league of leagues) {
      if (league.memberUids.length <= 1) {
        await deps.store.deleteLeague(league.leagueId);
        leaguesDeleted += 1;
        continue;
      }

      let activeLeague = league;
      if (activeLeague.commissionerUid === auth.uid) {
        let transferred = false;
        let attempts = 0;
        while (!transferred && attempts < 5) {
          attempts += 1;
          if (activeLeague.memberUids.length <= 1) {
            await deps.store.deleteLeague(activeLeague.leagueId);
            leaguesDeleted += 1;
            transferred = true;
            activeLeague = { ...activeLeague, memberUids: [] };
            break;
          }
          const nextCommissioner = activeLeague.memberUids.find((id) => id !== auth.uid);
          if (!nextCommissioner) {
            await deps.store.deleteLeague(activeLeague.leagueId);
            leaguesDeleted += 1;
            activeLeague = { ...activeLeague, memberUids: [] };
            break;
          }
          const updated = await deps.store.transferLeagueCommissioner(
            activeLeague.leagueId,
            nextCommissioner,
            nowIso,
          );
          if (updated) {
            activeLeague = updated;
            transferred = true;
          } else {
            const refreshed = await deps.store.getLeagueById(activeLeague.leagueId);
            if (!refreshed?.memberUids.includes(auth.uid)) {
              activeLeague = { ...activeLeague, memberUids: [] };
              break;
            }
            activeLeague = refreshed;
          }
        }
        if (activeLeague.memberUids.length === 0) {
          continue;
        }
      }

      const windows = buildSeasonWeeks({
        seasonStartDate: activeLeague.seasonStartDate,
        totalWeeks: activeLeague.totalWeeks,
        timeZone: activeLeague.timezone,
        statCorrectionHours: activeLeague.statCorrectionHours,
      });
      const nowMs = Date.parse(nowIso);
      let activeWeek = 0;
      for (const w of windows) {
        if (nowMs < Date.parse(w.windowStartUtc)) {
          activeWeek = Math.max(0, w.weekNumber - 1);
          break;
        }
        if (nowMs < Date.parse(w.windowEndUtc)) {
          activeWeek = w.weekNumber;
          break;
        }
        activeWeek = w.weekNumber;
      }
      const currentWeekNumber = Math.max(1, activeWeek);
      const started = Boolean(activeLeague.lockedSchedule?.length) || activeWeek > 0;

      if (started) {
        await deps.store.dropMemberMidSeason({
          leagueId: activeLeague.leagueId,
          userId: auth.uid,
          departedFromWeek: currentWeekNumber,
          reason: "Account deleted",
          updatedAtIso: nowIso,
        });
      } else {
        await deps.store.removeMemberFromLeague(activeLeague.leagueId, auth.uid, nowIso);
      }
      leaguesExited += 1;
    }

    // Leftover chat/report/block records are deleted; league history other members still see
    // keeps a random stand-in id and a generic name instead of this account's uid and team name.
    const accountRecords = await deps.store.purgeUserAccountRecords({
      userId: auth.uid,
      tombstoneUid: createDeletedUserTombstone(),
      knownLeagueIds: leagues.map((l) => l.leagueId),
    });
    await deps.store.deleteUserProfile(auth.uid);
    const dataDeleted = await deps.store.deleteAllUserData(auth.uid);

    if (deps.authVerifier?.deleteUser) {
      await deps.authVerifier.deleteUser(auth.uid);
    }

    const result: DeleteUserAccountResult = {
      dataDeleted,
      leaguesDeleted,
      leaguesExited,
      accountRecords,
    };
    sendJson(res, 200, { ok: true, deletedAt: nowIso, result });
    return true;
  }

  if (pathname === "/api/ingest/health-auto-export" && method === "POST") {
    throw new HttpError(
      410,
      "WEBHOOK_RETIRED",
      "Direct webhook and shortcut ingestion is retired. Sync via the Scrimmage iOS or Android mobile app.",
    );
  }

  if (pathname === "/api/dev/mock-watch-sync" && method === "POST") {
    if (deps.mockWatchEnabled !== true) {
      throw new HttpError(404, "NOT_FOUND", "Not Found");
    }
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);
    const body = await readJsonBody(req);
    const input = isPlainRecord(body) ? body : {};

    const archetype = input.archetype ?? "balanced";
    if (!MOCK_WATCH_ARCHETYPES.has(archetype as string)) {
      throw new HttpError(
        400,
        "INVALID_PAYLOAD",
        "archetype must be one of runner, sleeper, balanced, lifter.",
      );
    }
    const timeZone = input.timeZone ?? "UTC";
    if (typeof timeZone !== "string" || !isValidTimeZone(timeZone)) {
      throw new HttpError(400, "INVALID_TIMEZONE", "Invalid IANA timezone.");
    }
    const source = input.source === "health_connect" ? "health_connect" : "apple_healthkit";

    // Last 14 completed local days (ending yesterday) so nothing is in the future.
    const today = getLocalDateInTimeZone(deps.now().toISOString(), timeZone);
    const localDates: string[] = [];
    for (let offset = 14; offset >= 1; offset -= 1) {
      localDates.push(addCalendarDays(today, -offset));
    }

    const generated = generateDeterministicMockWeek({
      userId: auth.uid,
      localDates,
      timeZone,
      archetype: archetype as MockArchetype,
    });
    const normalized: NormalizedPayload = {
      source,
      provenance: "watch",
      snapshots: generated.snapshots.map((snap) => ({
        ...snap,
        source,
        provenance: "watch",
        idempotencyKey: buildDailySnapshotKey(auth.uid, source, snap.localDate),
      })),
      workouts: generated.workouts.map((workout) => {
        const externalId = workout.externalId.replace(/^sim-/, "mock-");
        return {
          ...workout,
          source,
          provenance: "watch",
          externalId,
          idempotencyKey: buildWorkoutKey(auth.uid, source, externalId),
        };
      }),
    };
    const result = await applyNormalizedIngest({
      store: deps.store,
      auth,
      normalized,
      now: deps.now,
    });
    sendJson(res, 200, {
      ok: true,
      mock: true,
      source,
      snapshotsUpserted: result.snapshotsUpserted,
      workoutsUpserted: result.workoutsUpserted,
    });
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

    const clearManualDates = parseClearManualWorkoutDates(body.clearManualWorkoutDates);

    let connector: WearableConnector;
    if (auth.kind === "ingest_token") {
      if (clearManualDates.length > 0) {
        throw new HttpError(
          403,
          "FORBIDDEN_SOURCE",
          "Personal sync tokens cannot clear manual workouts.",
        );
      }
      if (body.source === "apple_healthkit") {
        connector = appleHealthKitConnector;
      } else if (body.source === "health_connect") {
        connector = healthConnectConnector;
      } else {
        throw new HttpError(
          403,
          "FORBIDDEN_SOURCE",
          "Sync tokens may only submit apple_healthkit or health_connect watch metrics.",
        );
      }
    } else {
      if (body.source !== undefined && typeof body.source !== "string") {
        throw new HttpError(400, "UNSUPPORTED_SOURCE", "source must be a string when provided.");
      }
      const requestedSource = body.source ?? "manual";
      if (clearManualDates.length > 0 || requestedSource === "manual") {
        throw new HttpError(
          403,
          "MANUAL_LOGGING_DISABLED",
          "Manual activity logging and file imports are disabled. Connect your watch via Apple Health or Health Connect in the mobile app.",
        );
      }
      if (!Object.hasOwn(USER_ALLOWED_CONNECTORS, requestedSource)) {
        const isWearableOnly = WEARABLE_ONLY_SOURCES.has(requestedSource);
        throw new HttpError(
          isWearableOnly ? 403 : 400,
          isWearableOnly ? "FORBIDDEN_SOURCE" : "UNSUPPORTED_SOURCE",
          requestedSource === "oauth"
            ? "OAuth provenance cannot be submitted directly by client requests."
            : isWearableOnly
              ? `Source "${requestedSource}" must be synced via Apple Health or Health Connect in the mobile app.`
              : `Unsupported ingest source "${requestedSource}".`,
        );
      }
      connector = USER_ALLOWED_CONNECTORS[requestedSource] as WearableConnector;
    }

    const hasMetricPayload =
      body.days !== undefined || body.localDate !== undefined || body.workouts !== undefined;
    let normalized: NormalizedPayload | null = null;

    if (hasMetricPayload || clearManualDates.length === 0) {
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
    } else {
      try {
        assertCleanObjectKeys(body, "payload");
      } catch (err) {
        if (err instanceof ConnectorValidationError) {
          throw new HttpError(400, err.code, err.message);
        }
        throw err;
      }
    }

    const result = await applyNormalizedIngest({
      store: deps.store,
      auth,
      normalized,
      clearManualDates,
      now: deps.now,
    });

    sendJson(res, 200, {
      ok: true,
      source: normalized?.source ?? connector.source,
      provenance: normalized?.provenance ?? connector.provenance,
      snapshotsUpserted: result.snapshotsUpserted,
      workoutsUpserted: result.workoutsUpserted,
      ...(clearManualDates.length > 0 ? { workoutsDeleted: result.workoutsDeleted } : {}),
      ...(result.skippedLockedCount > 0 ? { skippedLockedCount: result.skippedLockedCount } : {}),
    });
    return true;
  }

  // Background sync from native code: raw samples, normalized here with the app's own normalizer.
  if (pathname === "/api/ingest/native-raw" && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    if (auth.kind !== "ingest_token") {
      throw new HttpError(
        403,
        "FORBIDDEN_SOURCE",
        "Background syncs must use the device's personal sync token.",
      );
    }
    const body = await readJsonBody(req, { maxBytes: MAX_NATIVE_RAW_BODY_BYTES });
    const timeZoneForWindow =
      isPlainRecordLike(body) && typeof body.timeZone === "string" && isValidTimeZone(body.timeZone)
        ? body.timeZone
        : "UTC";
    const upload = parseNativeRawUpload(
      body,
      getLocalDateInTimeZone(deps.now().toISOString(), timeZoneForWindow),
    );
    const normalizedRaw = normalizeNativeHealthSamples(upload.raw, {
      source: upload.source,
      timeZone: upload.timeZone,
      dayResetHour: upload.dayResetHour,
      fromLocalDate: upload.fromLocalDate,
    });
    const connector =
      upload.source === "apple_healthkit" ? appleHealthKitConnector : healthConnectConnector;

    let snapshotsUpserted = 0;
    let workoutsUpserted = 0;
    let skippedLockedCount = 0;
    for (const batch of normalizedRaw.batches) {
      let normalized: NormalizedPayload;
      try {
        normalized = connector.normalize(batch, { userId: auth.uid, defaultTimeZone: "UTC" });
      } catch (err) {
        if (err instanceof ConnectorValidationError) {
          throw new HttpError(400, err.code, err.message);
        }
        throw err;
      }
      const result = await applyNormalizedIngest({
        store: deps.store,
        auth,
        normalized,
        now: deps.now,
      });
      snapshotsUpserted += result.snapshotsUpserted;
      workoutsUpserted += result.workoutsUpserted;
      skippedLockedCount += result.skippedLockedCount;
    }

    sendJson(res, 200, {
      ok: true,
      source: upload.source,
      snapshotsUpserted,
      workoutsUpserted,
      ...(skippedLockedCount > 0 ? { skippedLockedCount } : {}),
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
      (s) => isLocalDateInWeek(s.localDate, window) && s.provenance !== "simulator",
    );
    const visibleWorkouts = allWorkouts.filter(
      (w) => isTimestampInWeek(w.startedAt, window) && w.provenance !== "simulator",
    );

    const breakdown = scoreUserWeek({
      userId: auth.uid,
      window,
      timeZone,
      snapshots: allSnapshots,
      workouts: allWorkouts,
    });

    sendJson(res, 200, {
      userId: auth.uid,
      timeZone,
      window,
      snapshots: visibleSnapshots,
      workouts: visibleWorkouts,
      breakdown,
    });
    return true;
  }

  return false;
}
