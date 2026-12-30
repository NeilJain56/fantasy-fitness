import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

// ---------------------------------------------------------------------------
// Security headers
// ---------------------------------------------------------------------------

/**
 * CSP for everything that is not an HTML page (API JSON, scripts, styles, images, redirects):
 * nothing may load, and nothing may frame it.
 */
export const NON_DOCUMENT_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** Server-rendered privacy, terms and support pages: inline <style> only, no scripts. */
export const LEGAL_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** Marketing site on the apex. */
export const MARKETING_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; manifest-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'";

const PERMISSIONS_POLICY =
  "camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), hid=()";

/** Headers sent on every response; HTML responses override the CSP (and COOP for the web app). */
export function applyBaseSecurityHeaders(res: ServerResponse): void {
  res.setHeader("strict-transport-security", "max-age=31536000; includeSubDomains");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("referrer-policy", "strict-origin-when-cross-origin");
  res.setHeader("permissions-policy", PERMISSIONS_POLICY);
  res.setHeader("cross-origin-opener-policy", "same-origin");
  res.setHeader("content-security-policy", NON_DOCUMENT_CSP);
}

/** SHA-256 CSP source for each inline (no `src`) <script> in an HTML document. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    if (/\bsrc\s*=/i.test(attrs) || body.length === 0) continue;
    hashes.push(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return hashes;
}

function httpsOrigin(host: string | null | undefined): string | null {
  const trimmed = host?.trim();
  if (!trimmed || !/^[a-z0-9.-]+(?::\d+)?$/i.test(trimmed)) return null;
  return `https://${trimmed.toLowerCase()}`;
}

/**
 * CSP for the web app (index.html). Scripts: our own bundle plus the hash of each inline script
 * (the pre-paint theme script), so no 'unsafe-inline'. Google sign-in on the web uses the Firebase
 * JS SDK popup/redirect flow: it loads gapi from apis.google.com, frames the auth helper on the
 * Firebase authDomain (*.firebaseapp.com or a configured custom domain), and calls Identity
 * Toolkit / Secure Token. Apple and Google account pages are allowed as frames/connections for the
 * web sign-in flows. Styles allow 'unsafe-inline' because React components set style attributes.
 */
export function buildWebAppCsp(params: {
  html: string;
  authDomain?: string | null | undefined;
}): string {
  const authOrigin = httpsOrigin(params.authDomain);
  const authFrames = [
    "https://*.firebaseapp.com",
    "https://*.web.app",
    ...(authOrigin ? [authOrigin] : []),
    "https://accounts.google.com",
    "https://appleid.apple.com",
  ];
  const directives = [
    "default-src 'self'",
    `script-src 'self' ${[...inlineScriptHashes(params.html), "https://apis.google.com"].join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.googleusercontent.com",
    "font-src 'self' data:",
    [
      "connect-src 'self'",
      "https://identitytoolkit.googleapis.com",
      "https://securetoken.googleapis.com",
      "https://www.googleapis.com",
      "https://apis.google.com",
      ...(authOrigin ? [authOrigin] : []),
      "https://appleid.apple.com",
    ].join(" "),
    `frame-src ${[...new Set(authFrames)].join(" ")}`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  return directives.join("; ");
}

// ---------------------------------------------------------------------------
// Edge shared secret
// ---------------------------------------------------------------------------

export const EDGE_AUTH_HEADER = "x-edge-auth";

/**
 * When EDGE_SHARED_SECRET is set, only requests carrying it in `x-edge-auth` (added by the
 * Cloudflare Worker) are served, so the public *.run.app URL cannot bypass Cloudflare. Constant
 * time compare on SHA-256 digests (equal length regardless of input). The header is never logged.
 */
export function hasValidEdgeAuth(req: IncomingMessage, secret: string): boolean {
  const raw = req.headers[EDGE_AUTH_HEADER];
  const provided = Array.isArray(raw) ? raw[0] : raw;
  if (typeof provided !== "string" || provided.length === 0) return false;
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(secret, "utf8").digest();
  return timingSafeEqual(a, b);
}

export function sendEdgeForbidden(res: ServerResponse): void {
  const body = "Forbidden";
  res.writeHead(403, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    "cache-control": "no-store",
  });
  res.end(body);
}

// ---------------------------------------------------------------------------
// Rate limiting
// ---------------------------------------------------------------------------

const IP_PATTERN = /^[0-9a-f.:]{2,45}$/i;

/**
 * Client address for rate limiting: Cloudflare's cf-connecting-ip, else the first
 * x-forwarded-for hop, else the socket address.
 */
export function resolveClientIp(req: IncomingMessage): string {
  const cf = req.headers["cf-connecting-ip"];
  const cfIp = (Array.isArray(cf) ? cf[0] : cf)?.trim();
  if (cfIp && IP_PATTERN.test(cfIp)) return cfIp.toLowerCase();
  const xff = req.headers["x-forwarded-for"];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(",")[0]?.trim();
  if (first && IP_PATTERN.test(first)) return first.toLowerCase();
  return req.socket.remoteAddress ?? "unknown";
}

/** Fixed-window per-key counter kept in memory (per instance; fine for abuse damping). */
export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, { startedAt: number; count: number }>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(limit: number, windowMs: number, maxKeys = 10_000) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  /** Records a hit; returns 0 when allowed, else the seconds until the window resets. */
  hit(key: string, nowMs: number): number {
    const current = this.windows.get(key);
    if (!current || nowMs - current.startedAt >= this.windowMs) {
      if (!current && this.windows.size >= this.maxKeys) this.prune(nowMs);
      this.windows.set(key, { startedAt: nowMs, count: 1 });
      return 0;
    }
    current.count += 1;
    if (current.count <= this.limit) return 0;
    return Math.max(1, Math.ceil((current.startedAt + this.windowMs - nowMs) / 1000));
  }

  private prune(nowMs: number): void {
    for (const [key, w] of this.windows.entries()) {
      if (nowMs - w.startedAt >= this.windowMs) this.windows.delete(key);
    }
    // Still full of live windows: drop the oldest entries rather than grow without bound.
    while (this.windows.size >= this.maxKeys) {
      const oldest = this.windows.keys().next().value;
      if (oldest === undefined) break;
      this.windows.delete(oldest);
    }
  }
}

export interface RateLimitRule {
  /** Short name used in the limiter key (one bucket per rule and client address). */
  name: string;
  limit: number;
  windowMs: number;
  matches: (method: string, pathname: string) => boolean;
}

/** Unauthenticated or token-authenticated routes that are cheap to hammer. */
export const DEFAULT_RATE_LIMIT_RULES: readonly RateLimitRule[] = [
  {
    name: "invite-preview",
    limit: 30,
    windowMs: 60_000,
    matches: (m, p) => m === "POST" && p === "/api/leagues/invites/preview",
  },
  {
    name: "join",
    limit: 20,
    windowMs: 60_000,
    matches: (m, p) => m === "POST" && p === "/api/leagues/join",
  },
  {
    name: "ingest",
    limit: 120,
    windowMs: 60_000,
    matches: (m, p) => m === "POST" && p.startsWith("/api/ingest/"),
  },
  {
    name: "client-errors",
    limit: 20,
    windowMs: 60_000,
    matches: (m, p) => m === "POST" && p === "/api/client-errors",
  },
  {
    // Native apps check on each foreground; a phone stays far below this.
    name: "app-updates",
    limit: 60,
    windowMs: 60_000,
    matches: (m, p) => m === "POST" && p === "/api/app-updates",
  },
  {
    name: "app-update-bundles",
    limit: 20,
    windowMs: 60_000,
    matches: (m, p) => (m === "GET" || m === "HEAD") && p.startsWith("/api/app-updates/bundles/"),
  },
];

export function createRateLimitGuard(rules: readonly RateLimitRule[]) {
  const limiters = new Map(
    rules.map((rule) => [rule.name, new FixedWindowRateLimiter(rule.limit, rule.windowMs)]),
  );
  /** Returns Retry-After seconds when the request is over its limit, else 0. */
  return (req: IncomingMessage, method: string, pathname: string, nowMs: number): number => {
    for (const rule of rules) {
      if (!rule.matches(method, pathname)) continue;
      const retryAfter = limiters.get(rule.name)?.hit(resolveClientIp(req), nowMs) ?? 0;
      if (retryAfter > 0) return retryAfter;
    }
    return 0;
  };
}

// ---------------------------------------------------------------------------
// Client error reports
// ---------------------------------------------------------------------------

export const MAX_CLIENT_ERROR_BODY_BYTES = 8 * 1024;

const CLIENT_ERROR_SOURCES = new Set(["error-boundary", "window-error", "unhandledrejection"]);

/** Strips things that could identify someone or grant access: emails, JWTs, sync tokens, query strings. */
export function redactClientErrorText(input: string): string {
  return input
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[jwt]")
    .replace(/ff_(?:sync|inv)_[A-Za-z0-9_-]+/g, "[token]")
    .replace(/(https?:\/\/[^\s?#)]+)[?#][^\s)]*/g, "$1");
}

function cleanString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  // Drop control characters except newlines/tabs (stacks are multi-line).
  const cleaned = Array.from(value)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code === 9 || code === 10 || (code >= 32 && code !== 127);
    })
    .join("")
    .trim();
  if (cleaned.length === 0) return null;
  return redactClientErrorText(cleaned).slice(0, maxLength);
}

export interface ClientErrorReport {
  source: string;
  message: string;
  stack: string | null;
  path: string | null;
  appVersion: string | null;
  platform: string | null;
}

/** Validates and size-limits a client error report; returns null when it is unusable. */
export function parseClientErrorReport(body: unknown): ClientErrorReport | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const rec = body as Record<string, unknown>;
  const message = cleanString(rec.message, 500);
  if (!message) return null;
  const source =
    typeof rec.source === "string" && CLIENT_ERROR_SOURCES.has(rec.source)
      ? rec.source
      : "window-error";
  const rawPath = cleanString(rec.path, 200);
  return {
    source,
    message,
    stack: cleanString(rec.stack, 4000),
    path: rawPath ? (rawPath.split(/[?#]/)[0] ?? null) : null,
    appVersion: cleanString(rec.appVersion, 40),
    platform: cleanString(rec.platform, 20),
  };
}
