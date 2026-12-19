import type { IncomingMessage, ServerResponse } from "node:http";
import { type AuthVerifier, resolveRequestAuth } from "../auth.js";
import { HttpError, sendJson } from "../http.js";
import type { AppStore, OAuthConnectionRecord, OAuthProvider } from "../store.js";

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

const OAUTH_RETIRED_MESSAGE =
  "Third-party OAuth connectors are retired. Connect your watch via Apple Health or Health Connect in the mobile app.";

function parseProvider(raw: string): OAuthProvider {
  if (raw === "strava" || raw === "fitbit") {
    return raw;
  }
  throw new HttpError(400, "UNSUPPORTED_PROVIDER", `Unsupported OAuth provider "${raw}".`);
}

export function resolveOAuthFeatureFlags(_env: NodeJS.ProcessEnv = process.env): OAuthFeatureFlags {
  return { strava: false, fitbit: false };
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
    throw new HttpError(410, "OAUTH_PROVIDER_RETIRED", OAUTH_RETIRED_MESSAGE);
  }

  const exchangeMatch = /^\/api\/oauth(?:\/([^/]+))?\/exchange$/.exec(pathname);
  if (exchangeMatch && method === "POST") {
    throw new HttpError(410, "OAUTH_PROVIDER_RETIRED", OAUTH_RETIRED_MESSAGE);
  }

  const syncMatch = /^\/api\/oauth\/([^/]+)\/sync$/.exec(pathname);
  if (syncMatch && method === "POST") {
    throw new HttpError(410, "OAUTH_PROVIDER_RETIRED", OAUTH_RETIRED_MESSAGE);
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
