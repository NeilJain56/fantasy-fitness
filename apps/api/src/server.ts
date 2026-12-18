import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, posix, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_SCORING_RULESET } from "@fantasy-fitness/scoring-engine";
import type { AuthVerifier } from "./auth.js";
import { type FirebaseAppConfig, loadFirebaseAppConfig } from "./firebase-config.js";
import { FirebaseAuthVerifier, FirestoreAppStore } from "./firebase-store.js";
import { HttpError, sendJson } from "./http.js";
import { InMemoryAppStore } from "./memory-store.js";
import { handleIngestRoutes } from "./routes/ingest.js";
import { handleLeagueRoutes } from "./routes/leagues.js";
import { handleOAuthRoutes, resolveOAuthFeatureFlags } from "./routes/oauth.js";
import { handleSocialRoutes } from "./routes/social.js";
import type { AppStore } from "./store.js";

const STATIC_MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function sendStaticFile(
  res: ServerResponse,
  filePath: string,
  method: string,
  cacheControl: string,
): void {
  const content = readFileSync(filePath);
  const contentType =
    STATIC_MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, {
    "content-type": contentType,
    "content-length": String(content.byteLength),
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  res.end(content);
}

function tryServeStaticAsset(
  res: ServerResponse,
  method: string,
  pathname: string,
  staticDir: string | null | undefined,
): boolean {
  if (!staticDir || (method !== "GET" && method !== "HEAD")) {
    return false;
  }
  if (pathname === "/healthz" || pathname === "/api" || pathname.startsWith("/api/")) {
    return false;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, "INVALID_PATH", "Malformed URL encoding.");
  }
  if (decodedPath.includes("\0") || decodedPath.includes("\\")) {
    throw new HttpError(400, "INVALID_PATH", "Invalid request path.");
  }
  if (decodedPath === "/healthz" || decodedPath === "/api" || decodedPath.startsWith("/api/")) {
    return false;
  }

  const rootDir = resolve(staticDir);
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    return false;
  }
  const realRoot = realpathSync(rootDir);

  const relativeInput = decodedPath.startsWith("/") ? `.${decodedPath}` : decodedPath;
  const candidate = resolve(rootDir, relativeInput);
  if (candidate !== rootDir && !candidate.startsWith(rootDir + sep)) {
    throw new HttpError(400, "INVALID_PATH", "Invalid request path.");
  }

  if (candidate !== rootDir && existsSync(candidate)) {
    const realCandidate = realpathSync(candidate);
    if (realCandidate !== realRoot && !realCandidate.startsWith(realRoot + sep)) {
      throw new HttpError(400, "INVALID_PATH", "Invalid request path.");
    }
    if (statSync(realCandidate).isFile()) {
      const isIndexHtml =
        decodedPath === "/index.html" || realCandidate === resolve(realRoot, "index.html");
      const cacheControl = isIndexHtml
        ? "no-cache"
        : decodedPath.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "public, max-age=300";
      sendStaticFile(res, realCandidate, method, cacheControl);
      return true;
    }
  }

  // Only extensionless non-API routes fall back to index.html for SPA client routing.
  if (posix.extname(decodedPath) !== "") {
    return false;
  }

  const indexPath = resolve(rootDir, "index.html");
  if (!existsSync(indexPath)) {
    return false;
  }
  const realIndex = realpathSync(indexPath);
  if (!realIndex.startsWith(realRoot + sep) || !statSync(realIndex).isFile()) {
    return false;
  }
  sendStaticFile(res, realIndex, method, "no-cache");
  return true;
}

export interface ServerListenConfig {
  host: string;
  port: number;
}

export interface AppServerOptions {
  store?: AppStore | undefined;
  authVerifier?: AuthVerifier | undefined;
  firebaseConfig?: FirebaseAppConfig | undefined;
  staticDir?: string | null | undefined;
  now?: (() => Date) | undefined;
  oauthFetch?: typeof fetch | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}

const APPLE_SHORTCUT_URL_REGEX = /^https:\/\/www\.icloud\.com\/shortcuts\/[a-zA-Z0-9]+\/?$/;

function sanitizeAppleShortcutUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return APPLE_SHORTCUT_URL_REGEX.test(trimmed) ? trimmed : null;
}

export function resolveServerListenConfig(env: NodeJS.ProcessEnv): ServerListenConfig {
  const rawPort = env.PORT;
  let port = 8080;

  if (rawPort !== undefined) {
    if (!/^\d+$/.test(rawPort)) {
      throw new Error(`Invalid PORT value: "${rawPort}". Must be an integer between 1 and 65535.`);
    }
    const parsed = Number(rawPort);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      throw new Error(`Invalid PORT range: ${parsed}. Must be between 1 and 65535.`);
    }
    port = parsed;
  }

  const host = env.K_SERVICE ? "0.0.0.0" : "127.0.0.1";
  return { host, port };
}

export function createAppServer(options: AppServerOptions = {}): Server {
  const store = options.store ?? new InMemoryAppStore();
  const now = options.now ?? (() => new Date());
  const firebaseConfig = options.firebaseConfig ?? { enabled: false, publicConfig: null };
  const staticDir = options.staticDir ?? null;
  const serverEnv = options.env ?? process.env;

  return createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const method = req.method ?? "GET";
      const parsedUrl = new URL(req.url ?? "/", "http://localhost");
      const pathname = parsedUrl.pathname;

      if (method === "GET" && pathname === "/healthz") {
        sendJson(res, 200, {
          ok: true,
          service: "fantasy-fitness-api",
          rulesetVersion: DEFAULT_SCORING_RULESET.version,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/config/public") {
        sendJson(res, 200, {
          authEnabled: firebaseConfig.enabled && firebaseConfig.publicConfig !== null,
          firebase: firebaseConfig.publicConfig,
          features: {
            demoMode: true,
            appleWatchShortcuts: true,
            appleShortcutUrl: sanitizeAppleShortcutUrl(serverEnv.PUBLIC_APPLE_SHORTCUT_URL),
            oauth: resolveOAuthFeatureFlags(serverEnv),
          },
        });
        return;
      }

      const ingestHandled = await handleIngestRoutes(req, res, parsedUrl, {
        store,
        authVerifier: options.authVerifier,
        now,
      });
      if (ingestHandled) {
        return;
      }

      const oauthHandled = await handleOAuthRoutes(req, res, parsedUrl, {
        store,
        authVerifier: options.authVerifier,
        now,
        oauthFetch: options.oauthFetch,
        env: serverEnv,
      });
      if (oauthHandled) {
        return;
      }

      const leagueHandled = await handleLeagueRoutes(req, res, parsedUrl, {
        store,
        authVerifier: options.authVerifier,
        now,
      });
      if (leagueHandled) {
        return;
      }

      const socialHandled = await handleSocialRoutes(req, res, parsedUrl, {
        store,
        authVerifier: options.authVerifier,
        now,
      });
      if (socialHandled) {
        return;
      }

      if (tryServeStaticAsset(res, method, pathname, staticDir)) {
        return;
      }

      sendJson(res, 404, { error: "Not Found" });
    })().catch((err: unknown) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        sendJson(res, err.statusCode, { error: err.message, code: err.code });
        return;
      }
      sendJson(res, 500, { error: "Internal Server Error", code: "INTERNAL_ERROR" });
    });
  });
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  const { host, port } = resolveServerListenConfig(process.env);
  const firebaseConfig = loadFirebaseAppConfig(process.cwd(), process.env);
  const store: AppStore = firebaseConfig.enabled
    ? new FirestoreAppStore(firebaseConfig)
    : new InMemoryAppStore();
  const authVerifier: AuthVerifier | undefined = firebaseConfig.enabled
    ? new FirebaseAuthVerifier(firebaseConfig)
    : undefined;
  const staticDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../web/dist");

  const server = createAppServer({ store, authVerifier, firebaseConfig, staticDir });
  server.listen(port, host, () => {
    const displayHost = host === "127.0.0.1" ? "localhost" : host;
    console.log(`Fantasy Fitness API listening on http://${displayHost}:${port}`);
  });
}
