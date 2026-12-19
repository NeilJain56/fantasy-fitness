import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_SCORING_RULESET } from "@fantasy-fitness/scoring-engine";
import type { AuthVerifier } from "./auth.js";
import { type FirebaseAppConfig, loadFirebaseAppConfig } from "./firebase-config.js";
import { FirebaseAuthVerifier, FirestoreAppStore } from "./firebase-store.js";
import { HttpError, sendJson } from "./http.js";
import { SUPPORT_HTML, TERMS_HTML } from "./legal-pages.js";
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

interface StaticAssetOptions {
  allowSpaFallback?: boolean | undefined;
  allowedCanonicalPrefixes?: readonly string[] | undefined;
  blockedCanonicalPaths?: readonly string[] | undefined;
}

function tryServeStaticAsset(
  res: ServerResponse,
  method: string,
  pathname: string,
  staticDir: string | null | undefined,
  options: StaticAssetOptions = {},
): boolean {
  const allowSpaFallback = options.allowSpaFallback ?? true;
  const allowedPrefixes = options.allowedCanonicalPrefixes;
  const blockedPaths = options.blockedCanonicalPaths;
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
  const canonicalPath =
    candidate === rootDir ? "/" : `/${relative(rootDir, candidate).split(sep).join("/")}`;
  if (
    canonicalPath === "/healthz" ||
    canonicalPath === "/api" ||
    canonicalPath.startsWith("/api/")
  ) {
    return false;
  }
  if (blockedPaths?.includes(canonicalPath)) {
    return false;
  }
  if (allowedPrefixes && !allowedPrefixes.some((prefix) => canonicalPath.startsWith(prefix))) {
    return false;
  }

  const isWellKnownJsonPath = (p: string): boolean =>
    p === "/.well-known/apple-app-site-association" || p === "/.well-known/assetlinks.json";

  if (candidate !== rootDir && existsSync(candidate)) {
    const realCandidate = realpathSync(candidate);
    if (realCandidate !== realRoot && !realCandidate.startsWith(realRoot + sep)) {
      throw new HttpError(400, "INVALID_PATH", "Invalid request path.");
    }
    const canonicalRealPath =
      realCandidate === realRoot
        ? "/"
        : `/${relative(realRoot, realCandidate).split(sep).join("/")}`;
    if (blockedPaths?.includes(canonicalRealPath)) {
      return false;
    }
    if (
      allowedPrefixes &&
      !allowedPrefixes.some((prefix) => canonicalRealPath.startsWith(prefix))
    ) {
      return false;
    }
    if (statSync(realCandidate).isFile()) {
      const isHtmlDocument =
        canonicalPath === "/index.html" ||
        canonicalRealPath === "/index.html" ||
        realCandidate === resolve(realRoot, "index.html");
      const cacheControl = isHtmlDocument
        ? "no-cache"
        : canonicalPath.startsWith("/assets/") || canonicalRealPath.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "public, max-age=300";
      if (isWellKnownJsonPath(canonicalPath) || isWellKnownJsonPath(canonicalRealPath)) {
        const content = readFileSync(realCandidate);
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "content-length": String(content.byteLength),
          "cache-control": cacheControl,
          "x-content-type-options": "nosniff",
        });
        if (method === "HEAD") {
          res.end();
        } else {
          res.end(content);
        }
        return true;
      }
      sendStaticFile(res, realCandidate, method, cacheControl);
      return true;
    }
  }

  // Never fall back missing /.well-known/* files (e.g., apple-app-site-association) to SPA index.html.
  if (
    !allowSpaFallback ||
    canonicalPath === "/.well-known" ||
    canonicalPath.startsWith("/.well-known/")
  ) {
    return false;
  }

  // Only extensionless non-API routes fall back to index.html for SPA client routing.
  if (posix.extname(canonicalPath) !== "") {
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

function sendHtmlDocument(
  res: ServerResponse,
  method: string,
  html: string,
  cacheControl: string,
): void {
  const body = Buffer.from(html, "utf8");
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "content-length": String(body.byteLength),
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  res.end(body);
}

function tryServeMarketingIndexFile(
  res: ServerResponse,
  method: string,
  marketingStaticDir: string | null | undefined,
): boolean {
  if (!marketingStaticDir || (method !== "GET" && method !== "HEAD")) {
    return false;
  }
  const rootDir = resolve(marketingStaticDir);
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    return false;
  }
  const realRoot = realpathSync(rootDir);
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

function tryServeFaviconFallback(
  res: ServerResponse,
  method: string,
  marketingStaticDir: string | null | undefined,
  staticDir: string | null | undefined,
): void {
  if (
    tryServeStaticAsset(res, method, "/favicon.svg", marketingStaticDir, {
      allowSpaFallback: false,
    })
  ) {
    return;
  }
  if (
    tryServeStaticAsset(res, method, "/icon.svg", staticDir, {
      allowSpaFallback: false,
    })
  ) {
    return;
  }
  res.writeHead(204, {
    "cache-control": "public, max-age=300",
    "x-content-type-options": "nosniff",
  });
  res.end();
}

function escapeJsonForScript(json: string): string {
  return json
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("/", "\\/")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function sendJsonOrHead(
  res: ServerResponse,
  method: string,
  statusCode: number,
  payload: unknown,
): void {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(body.byteLength),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  res.end(body);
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
  marketingStaticDir?: string | null | undefined;
  now?: (() => Date) | undefined;
  oauthFetch?: typeof fetch | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}

function sanitizeOptionalHttpsUrl(
  raw: string | undefined,
  options?: { originOnly?: boolean },
): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.includes("*")) return null;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username !== "" || parsed.password !== "" || parsed.hostname.length === 0) {
      return null;
    }
    return options?.originOnly ? parsed.origin : parsed.toString();
  } catch {
    return null;
  }
}

export const CANONICAL_SITE_HOST = "fantasyfitness.club";
export const CANONICAL_WWW_HOST = "www.fantasyfitness.club";
export const CANONICAL_APP_HOST = "app.fantasyfitness.club";
export const CANONICAL_API_HOST = "api.fantasyfitness.club";
export const CANONICAL_DEMO_HOST = "demo.fantasyfitness.club";
export const CANONICAL_TRY_DEMO_CLOUD_RUN_HOST = "try-fantasy-fitness.cloud.run";
export const CANONICAL_DEMO_CLOUD_RUN_HOST = "demo-fantasy-fitness.cloud.run";

function isCanonicalDemoHost(host: string): boolean {
  return (
    host === CANONICAL_DEMO_HOST ||
    host === CANONICAL_TRY_DEMO_CLOUD_RUN_HOST ||
    host === CANONICAL_DEMO_CLOUD_RUN_HOST
  );
}

const BASE_NATIVE_ORIGINS = ["capacitor://localhost", "https://localhost", "http://localhost"];
const CANONICAL_HTTPS_ORIGINS = [
  `https://${CANONICAL_SITE_HOST}`,
  `https://${CANONICAL_APP_HOST}`,
  `https://${CANONICAL_DEMO_HOST}`,
  `https://${CANONICAL_TRY_DEMO_CLOUD_RUN_HOST}`,
  "https://fantasy-fitness.cloud.run",
];
const DEV_VITE_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];
const VALID_HOST_HEADER_REGEX = /^[a-z0-9.-]+(?::\d+)?$/i;

export function resolveRequestHost(req: IncomingMessage): string {
  const rawForwarded = req.headers["x-forwarded-host"];
  const forwardedCandidate = (Array.isArray(rawForwarded) ? rawForwarded[0] : rawForwarded)
    ?.split(",")[0]
    ?.trim();
  const rawHost = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
  const chosen =
    forwardedCandidate && VALID_HOST_HEADER_REGEX.test(forwardedCandidate)
      ? forwardedCandidate
      : VALID_HOST_HEADER_REGEX.test(rawHost)
        ? rawHost
        : "";
  return chosen.replace(/:\d+$/, "").toLowerCase();
}

function normalizeAllowedOrigin(raw: string, allowHttp: boolean): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.includes("*")) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== "https:" &&
      parsed.protocol !== "capacitor:" &&
      !(allowHttp && parsed.protocol === "http:")
    ) {
      return null;
    }
    if (parsed.username !== "" || parsed.password !== "") return null;
    if (parsed.protocol === "capacitor:") {
      return parsed.hostname ? `capacitor://${parsed.hostname}` : null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function buildAllowedCorsOrigins(env: NodeJS.ProcessEnv): Set<string> {
  const allowed = new Set<string>([...BASE_NATIVE_ORIGINS, ...CANONICAL_HTTPS_ORIGINS]);
  const allowHttp = !env.K_SERVICE;
  if (allowHttp) {
    for (const devOrigin of DEV_VITE_ORIGINS) {
      allowed.add(devOrigin);
    }
  }
  if (env.PUBLIC_BASE_URL) {
    const normalized = normalizeAllowedOrigin(env.PUBLIC_BASE_URL, allowHttp);
    if (normalized) allowed.add(normalized);
  }
  if (env.CORS_ALLOWED_ORIGINS) {
    for (const part of env.CORS_ALLOWED_ORIGINS.split(",")) {
      const normalized = normalizeAllowedOrigin(part, allowHttp);
      if (normalized) allowed.add(normalized);
    }
  }
  return allowed;
}

const FRONTSITE_FALLBACK_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>Fantasy Fitness — Private Head-to-Head Wearable Leagues</title>
  </head>
  <body style="margin:0;background:#edeff2;color:#121417;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
    <header style="background:#121316;color:#fff;padding:14px 20px;border-top:3px solid #cc0000">
      <strong style="letter-spacing:0.06em;text-transform:uppercase">Fantasy Fitness</strong>
    </header>
    <main style="max-width:680px;margin:32px auto;padding:28px;background:#fff;border:1px solid #d5d9e0;border-radius:6px">
      <h1 style="margin:0 0 12px">Real Workouts. Official Fantasy Matchups.</h1>
      <p style="margin:0 0 20px;color:#4b5563">Download the iOS or Android app to link Apple Watch, Garmin, Pixel Watch, or WHOOP via Apple Health and Google Health Connect, then play on mobile or view live matchups on the Web Scoreboard.</p>
      <p style="margin:0"><a href="https://app.fantasyfitness.club" style="display:inline-block;padding:10px 18px;background:#0052a5;color:#fff;border-radius:4px;text-decoration:none;font-weight:700">Open Web Scoreboard</a></p>
      <p style="margin:18px 0 0;font-size:13px"><a href="https://fantasyfitness.club/privacy" style="color:#0052a5">Privacy Policy</a></p>
    </main>
  </body>
</html>`;

const PRIVACY_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>Privacy Policy — Fantasy Fitness</title>
    <style>
      :root { color-scheme: light; }
      body {
        margin: 0;
        background: #f5f5f5;
        color: #15171a;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        line-height: 1.55;
      }
      header {
        background: #15171a;
        color: #ffffff;
        padding: 16px 24px;
        border-bottom: 3px solid #cc0000;
      }
      header strong { font-size: 16px; letter-spacing: 0.04em; text-transform: uppercase; }
      main {
        max-width: 760px;
        margin: 24px auto;
        background: #ffffff;
        border: 1px solid #d9dce0;
        border-radius: 6px;
        padding: 28px;
      }
      h1 { margin: 0 0 8px; font-size: 26px; }
      h2 { margin: 24px 0 8px; font-size: 18px; border-bottom: 1px solid #e6e8ec; padding-bottom: 4px; }
      p, li { font-size: 15px; color: #2b2f36; }
      .meta { font-size: 13px; color: #5c6370; margin-bottom: 20px; }
      a { color: #cc0000; text-decoration: none; font-weight: 600; }
      a:hover { text-decoration: underline; }
      @media (max-width: 640px) { main { margin: 12px; padding: 20px; } }
    </style>
  </head>
  <body>
    <header><strong>Fantasy Fitness</strong></header>
    <main>
      <h1>Privacy Policy &amp; Health Data Limited Use</h1>
      <p class="meta">Effective date: December 18, 2026 &middot; Applies to the Fantasy Fitness web app, iOS app (Apple HealthKit), and Android app (Google Health Connect).</p>
      <p>Fantasy Fitness helps private friend leagues compete fairly in weekly head-to-head fitness matchups using metrics synced from your wearable (Apple Watch, Garmin, Pixel Watch, and WHOOP) via Apple Health and Google Health Connect.</p>
      <h2>Health &amp; Fitness Data We Read</h2>
      <ul>
        <li><strong>Daily steps, sleep duration (asleep stages only), active/exercise minutes, and workout sessions</strong> to compute weekly matchup scores.</li>
        <li><strong>Heart-rate samples during workouts or daily readings</strong> solely to compute capped Zone 2 aerobic minutes.</li>
        <li><strong>Optional resting heart rate and VO2 Max</strong> solely to calculate personal cardio trend bonuses.</li>
        <li>We <strong>do not</strong> request write access to Apple HealthKit or Google Health Connect.</li>
      </ul>
      <h2>Apple HealthKit Commitment</h2>
      <p>Data read from Apple HealthKit is used exclusively to power your Fantasy Fitness scores inside leagues you choose to join. We never use HealthKit data for advertising, marketing, or analytics profiling, and we never sell or transfer HealthKit data to third-party data brokers.</p>
      <h2>Google Health Connect Limited Use</h2>
      <p>Fantasy Fitness's use and transfer of information received from Health Connect adheres to the Health Connect Permissions policy, including the Limited Use requirements. Health Connect data is used strictly to provide user-facing fantasy league scoring, weekly matchup breakdowns, and optional Ally Flex metric picks that you explicitly join.</p>
      <h2>What League Members Can See</h2>
      <p>Only members inside your private league can see your weekly category totals and matchup score. Raw minute-by-minute heart-rate samples remain on your device and are never uploaded to our servers; only aggregated daily totals and summarized workout durations are synced.</p>
      <h2>Data Retention &amp; Permanent Deletion</h2>
      <p>Your synced health metrics and workout summaries are retained only while your account is active, until you delete them. You can revoke watch access at any time in Apple Health (iOS Settings &rarr; Privacy &amp; Security &rarr; Health) or Google Health Connect settings. To permanently erase all stored metrics, workouts, sync tokens, and OAuth connections from our servers, use the <strong>Delete All My Health Data</strong> action inside the <strong>Privacy &amp; Data Control</strong> modal (or send an authenticated <code>DELETE /api/me/data</code> request).</p>
      <h2>Back to Fantasy Fitness</h2>
      <p><a href="https://app.fantasyfitness.club">Open Fantasy Fitness App &rarr;</a> &middot; <a href="https://fantasyfitness.club">fantasyfitness.club</a></p>
    </main>
  </body>
</html>`;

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
  const marketingStaticDir = options.marketingStaticDir ?? null;
  const serverEnv = options.env ?? process.env;
  const allowedCorsOrigins = buildAllowedCorsOrigins(serverEnv);

  return createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const method = req.method ?? "GET";
      const rawOrigin = req.headers.origin;
      const originHeader = typeof rawOrigin === "string" ? rawOrigin : undefined;
      const allowedOrigin =
        originHeader !== undefined && allowedCorsOrigins.has(originHeader) ? originHeader : null;

      res.setHeader("vary", "Origin");
      if (allowedOrigin !== null) {
        res.setHeader("access-control-allow-origin", allowedOrigin);
      }

      if (method === "OPTIONS") {
        if (allowedOrigin !== null) {
          res.writeHead(204, {
            "access-control-allow-origin": allowedOrigin,
            "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
            "access-control-allow-headers": "Authorization, Content-Type",
            "access-control-max-age": "600",
          });
          res.end();
          return;
        }
        sendJson(res, 403, { error: "Origin not allowed", code: "CORS_ORIGIN_FORBIDDEN" });
        return;
      }

      const rawReqUrl = req.url ?? "/";
      const safeReqUrl = rawReqUrl.startsWith("//")
        ? `/${rawReqUrl.replace(/^\/+/, "")}`
        : rawReqUrl;
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(safeReqUrl, "http://localhost");
      } catch {
        throw new HttpError(400, "INVALID_PATH", "Malformed request URL.");
      }
      const pathname = parsedUrl.pathname;
      const requestHost = resolveRequestHost(req);

      if (
        requestHost === CANONICAL_WWW_HOST &&
        (method === "GET" || method === "HEAD") &&
        pathname !== "/healthz" &&
        pathname !== "/api/health"
      ) {
        const safePath = pathname.replace(/^\/+/, "/");
        res.writeHead(301, {
          location: `https://${CANONICAL_SITE_HOST}${safePath}${parsedUrl.search}`,
          "cache-control": parsedUrl.search ? "no-store" : "public, max-age=3600",
        });
        res.end();
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/privacy") {
        sendHtmlDocument(res, method, PRIVACY_HTML, "public, max-age=300");
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/terms") {
        sendHtmlDocument(res, method, TERMS_HTML, "public, max-age=300");
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/support") {
        sendHtmlDocument(res, method, SUPPORT_HTML, "public, max-age=300");
        return;
      }

      if (
        (method === "GET" || method === "HEAD") &&
        pathname === "/.well-known/apple-app-site-association" &&
        typeof serverEnv.APPLE_TEAM_ID === "string" &&
        /^[A-Z0-9]{10}$/.test(serverEnv.APPLE_TEAM_ID.trim())
      ) {
        const teamId = serverEnv.APPLE_TEAM_ID.trim();
        sendJsonOrHead(res, method, 200, {
          applinks: {
            details: [
              {
                appIDs: [`${teamId}.club.fantasyfitness.app`],
                components: [{ "/": "/*" }],
              },
            ],
          },
        });
        return;
      }

      if (
        (method === "GET" || method === "HEAD") &&
        pathname === "/.well-known/assetlinks.json" &&
        typeof serverEnv.ANDROID_SHA256_CERT_FINGERPRINTS === "string"
      ) {
        const fingerprints = serverEnv.ANDROID_SHA256_CERT_FINGERPRINTS.split(",")
          .map((fp) => fp.trim().toUpperCase())
          .filter((fp) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fp));
        if (fingerprints.length > 0) {
          sendJsonOrHead(res, method, 200, [
            {
              relation: ["delegate_permission/common.handle_all_urls"],
              target: {
                namespace: "android_app",
                package_name: "club.fantasyfitness.app",
                sha256_cert_fingerprints: fingerprints,
              },
            },
          ]);
          return;
        }
      }

      if (
        (method === "GET" || method === "HEAD") &&
        (pathname === "/healthz" || pathname === "/api/health")
      ) {
        sendJsonOrHead(res, method, 200, {
          ok: true,
          service: "fantasy-fitness-api",
          rulesetVersion: DEFAULT_SCORING_RULESET.version,
        });
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/api/config/public") {
        const isDemoHost = isCanonicalDemoHost(requestHost);
        sendJsonOrHead(res, method, 200, {
          authEnabled: firebaseConfig.enabled && firebaseConfig.publicConfig !== null,
          firebase: firebaseConfig.publicConfig,
          hostMode: isDemoHost ? "demo" : "app",
          urls: {
            appUrl:
              sanitizeOptionalHttpsUrl(serverEnv.PUBLIC_APP_URL, { originOnly: true }) ??
              `https://${CANONICAL_APP_HOST}`,
            demoUrl:
              sanitizeOptionalHttpsUrl(serverEnv.PUBLIC_DEMO_URL, { originOnly: true }) ??
              `https://${CANONICAL_DEMO_HOST}`,
            siteUrl: `https://${CANONICAL_SITE_HOST}`,
          },
          features: {
            demoMode: true,
            appleWatchShortcuts: false,
            appleShortcutUrl: null,
            oauth: resolveOAuthFeatureFlags(serverEnv),
            mockWatch: serverEnv.ENABLE_MOCK_WATCH === "true",
            mobileApps: {
              iosAppUrl: sanitizeOptionalHttpsUrl(serverEnv.PUBLIC_IOS_APP_URL),
              androidAppUrl: sanitizeOptionalHttpsUrl(serverEnv.PUBLIC_ANDROID_APP_URL),
            },
          },
        });
        return;
      }

      const ingestHandled = await handleIngestRoutes(req, res, parsedUrl, {
        store,
        authVerifier: options.authVerifier,
        now,
        mockWatchEnabled: serverEnv.ENABLE_MOCK_WATCH === "true",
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

      if (requestHost === CANONICAL_API_HOST) {
        if ((method === "GET" || method === "HEAD") && pathname === "/") {
          sendJsonOrHead(res, method, 200, {
            ok: true,
            service: "fantasy-fitness-api",
            appUrl: `https://${CANONICAL_APP_HOST}`,
            siteUrl: `https://${CANONICAL_SITE_HOST}`,
            health: "/api/health",
            healthz: "/healthz",
          });
          return;
        }
        if (
          tryServeStaticAsset(res, method, pathname, staticDir, {
            allowSpaFallback: false,
            allowedCanonicalPrefixes: ["/.well-known/"],
          })
        ) {
          return;
        }
        sendJson(res, 404, { error: "Not Found" });
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/app-config.js") {
        const appBaseUrl =
          sanitizeOptionalHttpsUrl(serverEnv.PUBLIC_APP_URL, { originOnly: true }) ??
          `https://${CANONICAL_APP_HOST}`;
        const demoBaseUrl =
          sanitizeOptionalHttpsUrl(serverEnv.PUBLIC_DEMO_URL, { originOnly: true }) ??
          `https://${CANONICAL_DEMO_HOST}`;
        const iosAppUrl = sanitizeOptionalHttpsUrl(
          serverEnv.PUBLIC_IOS_APP_URL ?? serverEnv.IOS_APP_URL,
        );
        const androidAppUrl = sanitizeOptionalHttpsUrl(
          serverEnv.PUBLIC_ANDROID_APP_URL ?? serverEnv.ANDROID_APP_URL,
        );
        const serialized = escapeJsonForScript(
          JSON.stringify({ appBaseUrl, demoBaseUrl, iosAppUrl, androidAppUrl }),
        );
        const script = Buffer.from(
          `window.__FF_MARKETING_CONFIG__ = Object.freeze(${serialized});\n`,
          "utf8",
        );
        res.writeHead(200, {
          "content-type": "application/javascript; charset=utf-8",
          "content-length": String(script.byteLength),
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        });
        if (method === "HEAD") {
          res.end();
          return;
        }
        res.end(script);
        return;
      }

      if (isCanonicalDemoHost(requestHost)) {
        // The public demo sandbox is retired: every page on a demo host sends
        // visitors to the real app's sign-in (preserving ?join= invite codes).
        if (method === "GET" || method === "HEAD") {
          const joinCode =
            pathname === "/" && parsedUrl.searchParams.has("join")
              ? (parsedUrl.searchParams.get("join") ?? "")
              : null;
          res.writeHead(302, {
            location:
              joinCode !== null
                ? `https://${CANONICAL_APP_HOST}/?join=${encodeURIComponent(joinCode)}`
                : `https://${CANONICAL_APP_HOST}/`,
            "cache-control": "no-store",
          });
          res.end();
          return;
        }
      }

      if (requestHost === CANONICAL_SITE_HOST) {
        if ((method === "GET" || method === "HEAD") && pathname === "/") {
          if (parsedUrl.searchParams.has("join")) {
            const joinCode = parsedUrl.searchParams.get("join") ?? "";
            res.writeHead(302, {
              location: `https://${CANONICAL_APP_HOST}/?join=${encodeURIComponent(joinCode)}`,
              "cache-control": "no-store",
            });
            res.end();
            return;
          }
          if (tryServeMarketingIndexFile(res, method, marketingStaticDir)) {
            return;
          }
          sendHtmlDocument(res, method, FRONTSITE_FALLBACK_HTML, "no-cache");
          return;
        }
        if ((method === "GET" || method === "HEAD") && pathname === "/favicon.ico") {
          tryServeFaviconFallback(res, method, marketingStaticDir, staticDir);
          return;
        }
        if (
          tryServeStaticAsset(res, method, pathname, marketingStaticDir, {
            allowSpaFallback: false,
            blockedCanonicalPaths: ["/index.html"],
          })
        ) {
          return;
        }
        if (
          tryServeStaticAsset(res, method, pathname, staticDir, {
            allowSpaFallback: false,
            blockedCanonicalPaths: ["/index.html"],
          })
        ) {
          return;
        }
        sendJson(res, 404, { error: "Not Found" });
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/favicon.ico") {
        tryServeFaviconFallback(res, method, marketingStaticDir, staticDir);
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/frontsite") {
        if (tryServeMarketingIndexFile(res, method, marketingStaticDir)) {
          return;
        }
        sendHtmlDocument(res, method, FRONTSITE_FALLBACK_HTML, "no-cache");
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
    ? new FirebaseAuthVerifier({
        projectId: firebaseConfig.projectId,
        checkRevoked: process.env.FIREBASE_CHECK_REVOKED === "true",
      })
    : undefined;
  const staticDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../web/dist");
  const marketingStaticDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../marketing/dist",
  );

  const server = createAppServer({
    store,
    authVerifier,
    firebaseConfig,
    staticDir,
    marketingStaticDir,
  });
  server.listen(port, host, () => {
    const displayHost = host === "127.0.0.1" ? "localhost" : host;
    console.log(`Fantasy Fitness API listening on http://${displayHost}:${port}`);
  });
}
