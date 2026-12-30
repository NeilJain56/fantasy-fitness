import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_SCORING_RULESET } from "@fantasy-fitness/scoring-engine";
import {
  APP_UPDATE_BUNDLE_PREFIX,
  APP_UPDATES_PATH,
  appUpdateResponseBody,
  decideAppUpdate,
  loadOtaManifest,
  MAX_APP_UPDATE_BODY_BYTES,
  tryServeAppUpdateBundle,
} from "./app-updates.js";
import type { AuthVerifier } from "./auth.js";
import {
  type CanonicalHosts,
  DEFAULT_CANONICAL_HOSTS,
  resolveCanonicalHosts,
  SUPPORT_EMAIL,
} from "./canonical-hosts.js";
import { type FirebaseAppConfig, loadFirebaseAppConfig } from "./firebase-config.js";
import { FirebaseAuthVerifier, FirestoreAppStore } from "./firebase-store.js";
import { HttpError, readJsonBody, sendJson } from "./http.js";
import { renderSupportHtml, renderTermsHtml } from "./legal-pages.js";
import { InMemoryAppStore } from "./memory-store.js";
import {
  applyBaseSecurityHeaders,
  buildWebAppCsp,
  createRateLimitGuard,
  DEFAULT_RATE_LIMIT_RULES,
  hasValidEdgeAuth,
  LEGAL_PAGE_CSP,
  MARKETING_CSP,
  MAX_CLIENT_ERROR_BODY_BYTES,
  parseClientErrorReport,
  type RateLimitRule,
  sendEdgeForbidden,
} from "./request-guards.js";
import { handleIngestRoutes } from "./routes/ingest.js";
import { handleLeagueRoutes } from "./routes/leagues.js";
import { handleRetiredOAuthRoutes } from "./routes/oauth.js";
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

/**
 * Security headers for an HTML document, given its markup: its Content-Security-Policy and,
 * when it differs from the base `same-origin`, its Cross-Origin-Opener-Policy.
 */
type HtmlCsp = (html: string) => { csp: string; coop?: string };

function htmlSecurityHeaders(content: Buffer, htmlCsp?: HtmlCsp): Record<string, string> {
  const policy = htmlCsp ? htmlCsp(content.toString("utf8")) : { csp: LEGAL_PAGE_CSP };
  return {
    "content-security-policy": policy.csp,
    ...(policy.coop ? { "cross-origin-opener-policy": policy.coop } : {}),
  };
}

function sendStaticFile(
  res: ServerResponse,
  filePath: string,
  method: string,
  cacheControl: string,
  htmlCsp?: HtmlCsp,
): void {
  const content = readFileSync(filePath);
  const contentType =
    STATIC_MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
  const isHtml = contentType.startsWith("text/html");
  res.writeHead(200, {
    "content-type": contentType,
    "content-length": String(content.byteLength),
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
    ...(isHtml ? htmlSecurityHeaders(content, htmlCsp) : {}),
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  res.end(content);
}

interface StaticAssetOptions {
  /** CSP for HTML documents served from this directory. */
  htmlCsp?: HtmlCsp | undefined;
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
      sendStaticFile(res, realCandidate, method, cacheControl, options.htmlCsp);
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
  sendStaticFile(res, realIndex, method, "no-cache", options.htmlCsp);
  return true;
}

/** Server-rendered pages (privacy, terms, support, front-site fallback): inline styles only. */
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
    "content-security-policy": LEGAL_PAGE_CSP,
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  res.end(body);
}

function sendPlainText(
  res: ServerResponse,
  method: string,
  text: string,
  cacheControl: string,
): void {
  const body = Buffer.from(text, "utf8");
  res.writeHead(200, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": String(body.byteLength),
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
  });
  res.end(method === "HEAD" ? undefined : body);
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
  sendStaticFile(res, realIndex, method, "no-cache", () => ({ csp: MARKETING_CSP }));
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
      htmlCsp: () => ({ csp: MARKETING_CSP }),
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
  env?: NodeJS.ProcessEnv | undefined;
  /** Per-IP abuse limits; `false` turns them off (tests that replay many requests). */
  rateLimits?: readonly RateLimitRule[] | false | undefined;
  /** Folder holding `prod/` and `staging/` over-the-air web bundles (see app-updates.ts). */
  appUpdatesRoot?: string | null | undefined;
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

/**
 * APP_UPDATES_BASE_URL lets a local test server hand out plain-http bundle links
 * (http://localhost or 127.0.0.1 only); deployed services always use their https app origin.
 */
function resolveLocalUpdateBaseUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol === "https:" || (parsed.protocol === "http:" && local))
      return parsed.origin;
  } catch {
    // Ignored: fall back to the app origin.
  }
  return null;
}

/**
 * Writes one structured line for a request that failed with a server error, so
 * Cloud Logging shows the cause next to the 500. Logs the path only (no query
 * string, headers or body) to keep tokens and personal data out of the logs.
 */
export function logRequestError(req: IncomingMessage, err: unknown): void {
  const path = (req.url ?? "").split("?")[0] ?? "";
  const error =
    err instanceof Error
      ? {
          name: err.name,
          message: err.message,
          ...(typeof (err as { code?: unknown }).code !== "undefined"
            ? { code: String((err as { code?: unknown }).code) }
            : {}),
          stack: err.stack,
        }
      : { message: String(err) };
  console.error(
    JSON.stringify({
      severity: "ERROR",
      message: `${req.method ?? "GET"} ${path} failed: ${error.message}`,
      method: req.method ?? "GET",
      path,
      error,
    }),
  );
}

export const CANONICAL_SITE_HOST = DEFAULT_CANONICAL_HOSTS.site;
export const CANONICAL_WWW_HOST = DEFAULT_CANONICAL_HOSTS.www;
export const CANONICAL_APP_HOST = DEFAULT_CANONICAL_HOSTS.app;
export const CANONICAL_API_HOST = DEFAULT_CANONICAL_HOSTS.api;
export { resolveCanonicalHosts };

/** WebView origins of the iOS (capacitor://localhost) and Android (https://localhost) shells. */
const NATIVE_SHELL_ORIGINS = ["capacitor://localhost", "https://localhost"];
/** Local development only (never on Cloud Run). */
const DEV_ONLY_ORIGINS = [
  "http://localhost",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "https://fantasy-fitness.cloud.run",
];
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

function buildAllowedCorsOrigins(env: NodeJS.ProcessEnv, hosts: CanonicalHosts): Set<string> {
  const allowed = new Set<string>([...NATIVE_SHELL_ORIGINS, hosts.siteOrigin, hosts.appOrigin]);
  const allowHttp = !env.K_SERVICE;
  if (allowHttp) {
    for (const devOrigin of DEV_ONLY_ORIGINS) {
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

function renderFrontsiteFallbackHtml(hosts: CanonicalHosts): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>Scrimmage — Private Head-to-Head Wearable Leagues</title>
  </head>
  <body style="margin:0;background:#edeff2;color:#121417;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
    <header style="background:#121316;color:#fff;padding:14px 20px;border-top:3px solid #cc0000">
      <strong style="letter-spacing:0.06em;text-transform:uppercase">Scrimmage</strong>
    </header>
    <main style="max-width:680px;margin:32px auto;padding:28px;background:#fff;border:1px solid #d5d9e0;border-radius:6px">
      <h1 style="margin:0 0 12px">Real Workouts. Official Fantasy Matchups.</h1>
      <p style="margin:0 0 20px;color:#4b5563">Download the iOS or Android app to link Apple Watch, Garmin, Pixel Watch, or WHOOP via Apple Health and Google Health Connect, then play on mobile or view live matchups on the Web Scoreboard.</p>
      <p style="margin:0"><a href="${hosts.appOrigin}" style="display:inline-block;padding:10px 18px;background:#0052a5;color:#fff;border-radius:4px;text-decoration:none;font-weight:700">Open Web Scoreboard</a></p>
      <p style="margin:18px 0 0;font-size:13px"><a href="${hosts.siteOrigin}/privacy" style="color:#0052a5">Privacy Policy</a></p>
    </main>
  </body>
</html>`;
}

function renderPrivacyHtml(hosts: CanonicalHosts): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>Privacy Policy — Scrimmage</title>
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
    <header><strong>Scrimmage</strong></header>
    <main>
      <h1>Privacy Policy</h1>
      <p class="meta">Effective date: December 23, 2026 &middot; Applies to the Scrimmage web app, iOS app (Apple HealthKit), and Android app (Health Connect).</p>
      <p>Scrimmage runs private fitness leagues: friends compete in weekly head-to-head matchups scored from the steps, sleep, and workouts their watches (Apple Watch, Garmin, Pixel Watch, and WHOOP, through Apple Health or Health Connect) already record. Scrimmage is operated by Neil Jain, an individual ("we" or "us"). This policy explains what we collect, why, who can see it, and the choices you have. Questions or requests: <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>

      <h2>What We Collect</h2>
      <ul>
        <li><strong>Account details:</strong> the email address and name your Apple or Google sign-in shares with us, and a sign-in identifier.</li>
        <li><strong>Profile and league details:</strong> your team name, time zone, the leagues you create or join, invite codes, and weekly Ally picks.</li>
        <li><strong>Health and fitness data</strong>, read only with your permission from Apple Health or Health Connect:
          <ul>
            <li>Daily step counts. Steps you type in by hand are left out of scoring.</li>
            <li>Sleep sessions (asleep stages only).</li>
            <li>Workout sessions: type, start and end time, and duration.</li>
            <li>Heart rate during workouts, used only to work out time in Zone 2. The individual readings are sent to our servers to do that calculation and are not stored; we keep only the resulting minutes.</li>
            <li>Resting heart rate, for the cardio trend bonus.</li>
            <li>The name of the app or device that recorded each item, so we can help you fix sync problems.</li>
          </ul>
        </li>
        <li><strong>A personal sync token</strong> for your phone. We store only a scrambled (hashed) copy on our servers; your phone keeps it in its secure storage (Keychain or Android Keystore).</li>
        <li><strong>Basic technical logs</strong> (request time, address requested, error details, and app crash reports that contain no account details) kept for up to 30 days to keep the service running and secure.</li>
      </ul>
      <p>We never ask for permission to write to Apple Health or Health Connect, and we don't use advertising identifiers, ad networks, or third-party analytics or tracking tools.</p>

      <h2>How We Use It</h2>
      <p>Only to run Scrimmage: to sign you in, compute your daily totals and weekly matchup scores, show your league's standings, and support you when something goes wrong. We do not sell your data, use it for advertising, or use it to build profiles of you.</p>

      <h2>What Other People Can See</h2>
      <p>Members of a league you join can see your team name, your matchup scores, and your daily and weekly totals for each scoring category (such as steps, sleep, and Zone 2 minutes). They cannot see your email, which watch or phone you use, individual heart-rate readings, or the leagues you're in elsewhere. Nobody outside your leagues can see your data.</p>

      <h2>Apple HealthKit and Health Connect</h2>
      <p>Data from Apple HealthKit is used only to provide Scrimmage's scoring and league features. It is never used for advertising or marketing, never sold, and never shared with data brokers or other third parties except the service providers below, who process it only on our behalf.</p>
      <p>Scrimmage's use and transfer of information received from Health Connect adheres to the <a href="https://support.google.com/googleplay/android-developer/answer/9888170">Health Connect Permissions policy</a>, including the Limited Use requirements.</p>

      <h2>Service Providers</h2>
      <p>We use a small number of providers to run the service. They may process your data only to provide their service to us:</p>
      <ul>
        <li><strong>Google Cloud and Firebase</strong> (Google LLC): app hosting, sign-in, and our database, located in the United States.</li>
        <li><strong>Cloudflare</strong>: secure network delivery between your device and our servers.</li>
        <li><strong>Apple and Google sign-in</strong>: to verify who you are when you log in.</li>
      </ul>
      <p>We may disclose information if the law requires it, to protect people's safety, or as part of a merger or sale of the business, in which case this policy would continue to apply to your data.</p>

      <h2>How Long We Keep It</h2>
      <p>We keep your data while your account is open. When you delete your health data or your account, we remove it from our live systems right away; copies in encrypted backups expire within 30 days. If you were in a league that keeps going after you leave, its past weekly results stay so the season still adds up, but they are relabeled &ldquo;Former Manager&rdquo; and no longer linked to you.</p>

      <h2>Your Choices and Rights</h2>
      <ul>
        <li><strong>Stop sharing health data</strong> at any time in iPhone Settings &rarr; Privacy &amp; Security &rarr; Health &rarr; Scrimmage, or in Health Connect's app permissions on Android.</li>
        <li><strong>Delete your synced health data</strong> in the app under Settings &rarr; Privacy &amp; Data Control.</li>
        <li><strong>Delete your account</strong> and everything tied to it in the app under Settings &rarr; Delete Account, or follow the steps on our <a href="${hosts.siteOrigin}/support#delete-account">support page</a>.</li>
        <li><strong>Get a copy of your data, correct it, or ask us anything</strong> by emailing <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> from the address on your account. We respond within 30 days (45 days where the law allows) and never charge for these requests. If we decline a request, you can reply to appeal and we'll review it again.</li>
      </ul>
      <p>These rights apply to everyone, wherever you live, including rights under state privacy laws such as those in California and Washington.</p>

      <h2>Washington Consumer Health Data</h2>
      <p>The health and fitness data described above is "consumer health data" under Washington's My Health My Data Act. We collect it from you (through Apple Health or Health Connect, with your permission) to provide league scoring, share it only with the league members and service providers described above, and never sell it. You can access, delete, or withdraw consent for it as described in "Your Choices and Rights."</p>

      <h2>Security</h2>
      <p>Data is encrypted in transit and at rest, sync tokens are stored only in scrambled form, and access to our systems is limited. No system is perfectly secure, and we will notify you if a breach affects your information as the law requires.</p>

      <h2>Children</h2>
      <p>Scrimmage is for people 13 and older. We don't knowingly collect data from children under 13; if you believe a child has created an account, email us and we will delete it.</p>

      <h2>Changes</h2>
      <p>If we change this policy, we'll update the effective date above, and for significant changes we'll let you know in the app before they take effect.</p>

      <h2>Back to Scrimmage</h2>
      <p><a href="${hosts.appOrigin}">Open Scrimmage App &rarr;</a> &middot; <a href="${hosts.siteOrigin}">${hosts.site}</a></p>
    </main>
  </body>
</html>`;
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
  const marketingStaticDir = options.marketingStaticDir ?? null;
  const serverEnv = options.env ?? process.env;
  const canonicalHosts = resolveCanonicalHosts(serverEnv);
  const allowedCorsOrigins = buildAllowedCorsOrigins(serverEnv, canonicalHosts);
  const privacyHtml = renderPrivacyHtml(canonicalHosts);
  const termsHtml = renderTermsHtml(canonicalHosts);
  const supportHtml = renderSupportHtml(canonicalHosts);
  const frontsiteFallbackHtml = renderFrontsiteFallbackHtml(canonicalHosts);
  // The Firebase JS SDK's Google sign-in popup needs to talk back to this window.
  const webAppCsp: HtmlCsp = (html) => ({
    csp: buildWebAppCsp({ html, authDomain: firebaseConfig.publicConfig?.authDomain }),
    coop: "same-origin-allow-popups",
  });
  const edgeSharedSecret = serverEnv.EDGE_SHARED_SECRET?.trim() || null;
  const checkRateLimit =
    options.rateLimits === false
      ? null
      : createRateLimitGuard(options.rateLimits ?? DEFAULT_RATE_LIMIT_RULES);
  const storeKind = store instanceof InMemoryAppStore ? "memory" : "firestore";
  // Over-the-air web updates: this service offers the bundle built for its own environment.
  const appUpdatesEnabled = serverEnv.APP_UPDATES_ENABLED === "true";
  const otaManifest = loadOtaManifest(
    serverEnv.APP_UPDATES_DIR?.trim() ||
      (options.appUpdatesRoot
        ? join(
            options.appUpdatesRoot,
            canonicalHosts.site === "playscrimmage.com" ? "prod" : "staging",
          )
        : null),
  );
  const appUpdateBundleBaseUrl =
    resolveLocalUpdateBaseUrl(serverEnv.APP_UPDATES_BASE_URL) ?? canonicalHosts.appOrigin;

  return createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const method = req.method ?? "GET";
      applyBaseSecurityHeaders(res);
      if (edgeSharedSecret !== null && !hasValidEdgeAuth(req, edgeSharedSecret)) {
        sendEdgeForbidden(res);
        return;
      }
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

      const retryAfterSeconds = checkRateLimit?.(req, method, pathname, Date.now()) ?? 0;
      if (retryAfterSeconds > 0) {
        res.setHeader("retry-after", String(retryAfterSeconds));
        sendJson(res, 429, {
          error: "Too many requests. Try again in a moment.",
          code: "RATE_LIMITED",
        });
        return;
      }

      if (
        requestHost === canonicalHosts.www &&
        (method === "GET" || method === "HEAD") &&
        pathname !== "/healthz" &&
        pathname !== "/api/health"
      ) {
        const safePath = pathname.replace(/^\/+/, "/");
        res.writeHead(301, {
          location: `${canonicalHosts.siteOrigin}${safePath}${parsedUrl.search}`,
          "cache-control": parsedUrl.search ? "no-store" : "public, max-age=3600",
        });
        res.end();
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/privacy") {
        sendHtmlDocument(res, method, privacyHtml, "public, max-age=300");
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/terms") {
        sendHtmlDocument(res, method, termsHtml, "public, max-age=300");
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/support") {
        sendHtmlDocument(res, method, supportHtml, "public, max-age=300");
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/robots.txt") {
        // Only the prod marketing site is meant for search engines; the app, the API and staging are not.
        const indexable =
          requestHost === canonicalHosts.site && canonicalHosts.site === "playscrimmage.com";
        sendPlainText(
          res,
          method,
          indexable ? "User-agent: *\nAllow: /\n" : "User-agent: *\nDisallow: /\n",
          "public, max-age=3600",
        );
        return;
      }

      if (
        (method === "GET" || method === "HEAD") &&
        (pathname === "/.well-known/security.txt" || pathname === "/security.txt")
      ) {
        // RFC 9116: Expires is required and should stay under a year away.
        const expires = new Date(now().getTime() + 180 * 24 * 60 * 60 * 1000).toISOString();
        sendPlainText(
          res,
          method,
          `Contact: mailto:${SUPPORT_EMAIL}\nExpires: ${expires}\nPreferred-Languages: en\nPolicy: ${canonicalHosts.siteOrigin}/support\n`,
          "public, max-age=86400",
        );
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
                appIDs: [`${teamId}.com.playscrimmage.app`],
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
                package_name: "com.playscrimmage.app",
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
          store: storeKind,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/client-errors") {
        const report = parseClientErrorReport(
          await readJsonBody(req, { maxBytes: MAX_CLIENT_ERROR_BODY_BYTES }),
        );
        if (!report) {
          throw new HttpError(400, "INVALID_PAYLOAD", "message is required.");
        }
        // Structured, size-limited and redacted (see parseClientErrorReport); no user id or IP.
        console.warn(
          JSON.stringify({
            severity: "WARNING",
            message: `client error (${report.source}): ${report.message}`,
            clientError: report,
          }),
        );
        res.writeHead(204, { "cache-control": "no-store" });
        res.end();
        return;
      }

      if (method === "POST" && pathname === APP_UPDATES_PATH) {
        const body = await readJsonBody(req, { maxBytes: MAX_APP_UPDATE_BODY_BYTES });
        const answer = decideAppUpdate(body, otaManifest, {
          enabled: appUpdatesEnabled,
          bundleBaseUrl: appUpdateBundleBaseUrl,
        });
        sendJson(res, 200, appUpdateResponseBody(answer));
        return;
      }

      if (
        (method === "GET" || method === "HEAD") &&
        pathname.startsWith(APP_UPDATE_BUNDLE_PREFIX)
      ) {
        if (!tryServeAppUpdateBundle(res, method, pathname, otaManifest, appUpdatesEnabled)) {
          sendJsonOrHead(res, method, 404, { error: "Not found", code: "NOT_FOUND" });
        }
        return;
      }

      if ((method === "GET" || method === "HEAD") && pathname === "/api/config/public") {
        sendJsonOrHead(res, method, 200, {
          authEnabled: firebaseConfig.enabled && firebaseConfig.publicConfig !== null,
          firebase: firebaseConfig.publicConfig,
          urls: {
            appUrl:
              sanitizeOptionalHttpsUrl(serverEnv.PUBLIC_APP_URL, { originOnly: true }) ??
              canonicalHosts.appOrigin,
            siteUrl: canonicalHosts.siteOrigin,
          },
          features: {
            appleWatchShortcuts: false,
            appleShortcutUrl: null,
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

      handleRetiredOAuthRoutes(req, parsedUrl);

      const leagueHandled = await handleLeagueRoutes(req, res, parsedUrl, {
        store,
        authVerifier: options.authVerifier,
        now,
      });
      if (leagueHandled) {
        return;
      }

      if (requestHost === canonicalHosts.api) {
        if ((method === "GET" || method === "HEAD") && pathname === "/") {
          sendJsonOrHead(res, method, 200, {
            ok: true,
            service: "fantasy-fitness-api",
            appUrl: canonicalHosts.appOrigin,
            siteUrl: canonicalHosts.siteOrigin,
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
          canonicalHosts.appOrigin;
        const iosAppUrl = sanitizeOptionalHttpsUrl(
          serverEnv.PUBLIC_IOS_APP_URL ?? serverEnv.IOS_APP_URL,
        );
        const androidAppUrl = sanitizeOptionalHttpsUrl(
          serverEnv.PUBLIC_ANDROID_APP_URL ?? serverEnv.ANDROID_APP_URL,
        );
        const serialized = escapeJsonForScript(
          JSON.stringify({ appBaseUrl, iosAppUrl, androidAppUrl }),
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

      if (requestHost === canonicalHosts.site) {
        if ((method === "GET" || method === "HEAD") && pathname === "/") {
          if (parsedUrl.searchParams.has("join")) {
            const joinCode = parsedUrl.searchParams.get("join") ?? "";
            res.writeHead(302, {
              location: `${canonicalHosts.appOrigin}/?join=${encodeURIComponent(joinCode)}`,
              "cache-control": "no-store",
            });
            res.end();
            return;
          }
          if (tryServeMarketingIndexFile(res, method, marketingStaticDir)) {
            return;
          }
          sendHtmlDocument(res, method, frontsiteFallbackHtml, "no-cache");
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
            htmlCsp: () => ({ csp: MARKETING_CSP }),
          })
        ) {
          return;
        }
        if (
          tryServeStaticAsset(res, method, pathname, staticDir, {
            allowSpaFallback: false,
            blockedCanonicalPaths: ["/index.html"],
            htmlCsp: webAppCsp,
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
        sendHtmlDocument(res, method, frontsiteFallbackHtml, "no-cache");
        return;
      }

      if (tryServeStaticAsset(res, method, pathname, staticDir, { htmlCsp: webAppCsp })) {
        return;
      }

      sendJson(res, 404, { error: "Not Found" });
    })().catch((err: unknown) => {
      if (err instanceof HttpError && err.statusCode < 500) {
        if (res.headersSent) {
          res.destroy();
          return;
        }
        sendJson(res, err.statusCode, { error: err.message, code: err.code });
        return;
      }
      logRequestError(req, err);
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

/**
 * Store and auth for a real process. On Cloud Run (K_SERVICE set) Firebase must be configured:
 * silently falling back to the in-memory store would serve an empty app and lose every write.
 * Revocation checks (deleted, disabled, signed-out accounts) are on by default there.
 */
export function resolveRuntimeBackends(
  env: NodeJS.ProcessEnv,
  firebaseConfig: FirebaseAppConfig,
): { store: AppStore; authVerifier: AuthVerifier | undefined } {
  const onCloudRun = Boolean(env.K_SERVICE);
  if (!firebaseConfig.enabled) {
    if (onCloudRun) {
      throw new Error(
        "Firebase is not configured (set FIREBASE_PROJECT_ID). Refusing to start on Cloud Run with the in-memory store.",
      );
    }
    return { store: new InMemoryAppStore(), authVerifier: undefined };
  }
  return {
    store: new FirestoreAppStore(firebaseConfig),
    authVerifier: new FirebaseAuthVerifier({
      projectId: firebaseConfig.projectId,
      checkRevoked: shouldCheckRevokedTokens(env),
    }),
  };
}

/** On by default on Cloud Run; FIREBASE_CHECK_REVOKED=true/false overrides either way. */
export function shouldCheckRevokedTokens(env: NodeJS.ProcessEnv): boolean {
  if (env.FIREBASE_CHECK_REVOKED === "true") return true;
  if (env.FIREBASE_CHECK_REVOKED === "false") return false;
  return Boolean(env.K_SERVICE);
}

if (isEntrypoint) {
  const { host, port } = resolveServerListenConfig(process.env);
  const firebaseConfig = loadFirebaseAppConfig(process.cwd(), process.env);
  let backends: ReturnType<typeof resolveRuntimeBackends>;
  try {
    backends = resolveRuntimeBackends(process.env, firebaseConfig);
  } catch (err) {
    console.error(
      JSON.stringify({
        severity: "CRITICAL",
        message: err instanceof Error ? err.message : String(err),
      }),
    );
    process.exit(1);
  }
  const { store, authVerifier } = backends;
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
    appUpdatesRoot: resolve(dirname(fileURLToPath(import.meta.url)), "../../web/ota"),
  });
  server.listen(port, host, () => {
    const displayHost = host === "127.0.0.1" ? "localhost" : host;
    console.log(`Scrimmage API listening on http://${displayHost}:${port}`);
  });
}
