import type { IncomingMessage } from "node:http";
import { HttpError } from "../http.js";

const OAUTH_RETIRED_MESSAGE =
  "Third-party OAuth connectors are retired. Connect your watch via Apple Health or Health Connect in the mobile app.";

/**
 * The Strava/Fitbit connectors are retired. Every `/api/oauth/*` route answers 410 Gone so old
 * clients get a clear message; any stored connection documents are purged on account deletion.
 */
export function handleRetiredOAuthRoutes(req: IncomingMessage, url: URL): boolean {
  if (url.pathname === "/api/oauth" || url.pathname.startsWith("/api/oauth/")) {
    if (
      req.method === "GET" ||
      req.method === "HEAD" ||
      req.method === "POST" ||
      req.method === "DELETE"
    ) {
      throw new HttpError(410, "OAUTH_PROVIDER_RETIRED", OAUTH_RETIRED_MESSAGE);
    }
  }
  return false;
}
