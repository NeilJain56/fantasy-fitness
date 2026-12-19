import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_APP_BASE_URL = "https://app.fantasyfitness.club";
const DEFAULT_DEMO_BASE_URL = "https://demo.fantasyfitness.club";

const BASE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; manifest-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'";

/** @type {Record<string, string>} */
const STATIC_MIME_TYPES = {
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
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

/**
 * @param {string} json
 * @returns {string}
 */
export function escapeJsonForScript(json) {
  return json
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("/", "\\/")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ host: string; port: number }}
 */
export function resolveServerListenConfig(env) {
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

/**
 * @param {string} hostname
 * @returns {boolean}
 */
function isLoopbackHostname(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function hasAsciiControlOrWhitespace(value) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * @param {string | undefined} raw
 * @param {string} fallback
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function sanitizeServerUrl(raw, fallback, env = {}) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (trimmed.length === 0 || trimmed.includes("*") || hasAsciiControlOrWhitespace(trimmed)) {
    return fallback;
  }
  const allowHttp = !env.K_SERVICE;
  try {
    const parsed = new URL(trimmed);
    const protocolAllowed =
      parsed.protocol === "https:" ||
      (allowHttp && parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname));
    if (!protocolAllowed) {
      return fallback;
    }
    if (parsed.username !== "" || parsed.password !== "" || parsed.hostname.length === 0) {
      return fallback;
    }
    if (!parsed.origin || parsed.origin === "null") {
      return fallback;
    }
    return parsed.origin;
  } catch {
    return fallback;
  }
}

/**
 * @param {string | undefined} raw
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function sanitizeServerAppBaseUrl(raw, env = {}) {
  return sanitizeServerUrl(raw, DEFAULT_APP_BASE_URL, env);
}

/**
 * Validates optional App Store / Google Play / TestFlight HTTPS URLs while
 * preserving full path and query parameters. Returns null when unset or invalid.
 *
 * @param {string | undefined} raw
 * @returns {string | null}
 */
export function sanitizeOptionalStoreUrl(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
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

/**
 * @param {boolean} isCloudRun
 * @returns {Record<string, string>}
 */
function buildSecurityHeaders(isCloudRun) {
  /** @type {Record<string, string>} */
  const headers = {
    "content-security-policy": isCloudRun ? `${BASE_CSP}; upgrade-insecure-requests` : BASE_CSP,
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
  };
  if (isCloudRun) {
    headers["strict-transport-security"] = "max-age=31536000; includeSubDomains";
  }
  return headers;
}

/**
 * @param {import("node:http").ServerResponse} res
 * @param {string} method
 * @param {number} statusCode
 * @param {string} contentType
 * @param {string} cacheControl
 * @param {Buffer} body
 * @param {boolean} isCloudRun
 * @param {Record<string, string>} [extraHeaders]
 */
function sendBuffer(
  res,
  method,
  statusCode,
  contentType,
  cacheControl,
  body,
  isCloudRun,
  extraHeaders = {},
) {
  res.writeHead(statusCode, {
    ...buildSecurityHeaders(isCloudRun),
    "content-type": contentType,
    "content-length": String(body.byteLength),
    "cache-control": cacheControl,
    ...extraHeaders,
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  res.end(body);
}

/**
 * @param {import("node:http").ServerResponse} res
 * @param {string} method
 * @param {number} statusCode
 * @param {unknown} payload
 * @param {boolean} isCloudRun
 * @param {string} [cacheControl]
 * @param {Record<string, string>} [extraHeaders]
 */
function sendJson(
  res,
  method,
  statusCode,
  payload,
  isCloudRun,
  cacheControl = "no-store",
  extraHeaders = {},
) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  sendBuffer(
    res,
    method,
    statusCode,
    "application/json; charset=utf-8",
    cacheControl,
    body,
    isCloudRun,
    extraHeaders,
  );
}

/**
 * @param {{ staticDir?: string | null | undefined; env?: NodeJS.ProcessEnv | undefined }} [options]
 * @returns {import("node:http").Server}
 */
export function createMarketingServer(options = {}) {
  const staticDir = options.staticDir ?? null;
  const serverEnv = options.env ?? process.env;
  const isCloudRun = Boolean(serverEnv.K_SERVICE);

  return createServer((req, res) => {
    const method = req.method ?? "GET";
    try {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(res, method, 405, { error: "Method Not Allowed" }, isCloudRun, "no-store", {
          allow: "GET, HEAD",
        });
        return;
      }

      const rawReqUrl = req.url ?? "/";
      if (!rawReqUrl.startsWith("/")) {
        sendJson(res, method, 400, { error: "Invalid request path" }, isCloudRun);
        return;
      }
      const queryIdx = rawReqUrl.indexOf("?");
      const rawBeforeQuery = queryIdx === -1 ? rawReqUrl : rawReqUrl.slice(0, queryIdx);
      const hashIdx = rawBeforeQuery.indexOf("#");
      const rawPath = hashIdx === -1 ? rawBeforeQuery : rawBeforeQuery.slice(0, hashIdx);

      // Reject encoded separators, dots, NUL bytes, and raw dot-segments before URL normalization collapses them.
      if (/(%2f|%5c|%00|%2e)/i.test(rawPath)) {
        sendJson(res, method, 400, { error: "Invalid request path" }, isCloudRun);
        return;
      }
      if (rawPath.includes("\0") || rawPath.includes("\\")) {
        sendJson(res, method, 400, { error: "Invalid request path" }, isCloudRun);
        return;
      }
      if (rawPath.split("/").some((segment) => segment === ".." || segment === ".")) {
        sendJson(res, method, 400, { error: "Invalid request path" }, isCloudRun);
        return;
      }

      const safeReqUrl = rawReqUrl.startsWith("//")
        ? `/${rawReqUrl.replace(/^\/+/, "")}`
        : rawReqUrl;

      let parsedUrl;
      try {
        parsedUrl = new URL(safeReqUrl, "http://localhost");
      } catch {
        sendJson(res, method, 400, { error: "Invalid request URL" }, isCloudRun);
        return;
      }

      const pathname = parsedUrl.pathname;
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(pathname);
      } catch {
        sendJson(res, method, 400, { error: "Malformed URL encoding" }, isCloudRun);
        return;
      }
      if (decodedPath.includes("\0") || decodedPath.includes("\\")) {
        sendJson(res, method, 400, { error: "Invalid request path" }, isCloudRun);
        return;
      }

      if (pathname === "/healthz") {
        sendJson(
          res,
          method,
          200,
          { ok: true, service: "fantasy-fitness-site" },
          isCloudRun,
          "no-store",
        );
        return;
      }

      if (pathname === "/app-config.js") {
        const appBaseUrl = sanitizeServerAppBaseUrl(serverEnv.APP_BASE_URL, serverEnv);
        const demoBaseUrl = sanitizeServerUrl(
          serverEnv.DEMO_BASE_URL,
          DEFAULT_DEMO_BASE_URL,
          serverEnv,
        );
        const iosAppUrl = sanitizeOptionalStoreUrl(
          serverEnv.PUBLIC_IOS_APP_URL ?? serverEnv.IOS_APP_URL,
        );
        const androidAppUrl = sanitizeOptionalStoreUrl(
          serverEnv.PUBLIC_ANDROID_APP_URL ?? serverEnv.ANDROID_APP_URL,
        );
        const serialized = escapeJsonForScript(
          JSON.stringify({ appBaseUrl, demoBaseUrl, iosAppUrl, androidAppUrl }),
        );
        const script = `window.__FF_MARKETING_CONFIG__ = Object.freeze(${serialized});\n`;
        sendBuffer(
          res,
          method,
          200,
          "application/javascript; charset=utf-8",
          "no-store",
          Buffer.from(script, "utf8"),
          isCloudRun,
        );
        return;
      }

      if (!staticDir) {
        sendJson(res, method, 404, { error: "Not Found" }, isCloudRun);
        return;
      }

      const rootDir = resolve(staticDir);
      if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
        sendJson(res, method, 404, { error: "Not Found" }, isCloudRun);
        return;
      }
      const realRoot = realpathSync(rootDir);

      const relativeInput = decodedPath.startsWith("/") ? `.${decodedPath}` : decodedPath;
      const candidate = resolve(rootDir, relativeInput);
      if (candidate !== rootDir && !candidate.startsWith(rootDir + sep)) {
        sendJson(res, method, 400, { error: "Invalid request path" }, isCloudRun);
        return;
      }

      const canonicalPath =
        candidate === rootDir ? "/" : `/${relative(rootDir, candidate).split(sep).join("/")}`;

      if (decodedPath.endsWith("/") && decodedPath !== "/") {
        sendJson(res, method, 404, { error: "Not Found" }, isCloudRun);
        return;
      }

      const hasHiddenDotSegment = (p) => p.split("/").some((segment) => segment.startsWith("."));
      if (hasHiddenDotSegment(canonicalPath)) {
        sendJson(res, method, 404, { error: "Not Found" }, isCloudRun);
        return;
      }

      const isRootRequest = canonicalPath === "/" || canonicalPath === "/index.html";
      const targetPath = isRootRequest ? resolve(rootDir, "index.html") : candidate;

      try {
        lstatSync(targetPath);
      } catch (err) {
        const code = err && typeof err === "object" && "code" in err ? err.code : null;
        if (code === "ENOENT" || code === "ENOTDIR") {
          sendJson(res, method, 404, { error: "Not Found" }, isCloudRun);
          return;
        }
        sendJson(res, method, 400, { error: "Invalid request path" }, isCloudRun);
        return;
      }

      let realTarget;
      try {
        realTarget = realpathSync(targetPath);
      } catch {
        // Dangling symlink or unresolvable link target inside static root.
        sendJson(res, method, 400, { error: "Invalid request path" }, isCloudRun);
        return;
      }

      if (realTarget !== realRoot && !realTarget.startsWith(realRoot + sep)) {
        sendJson(res, method, 400, { error: "Invalid request path" }, isCloudRun);
        return;
      }

      const canonicalRealPath =
        realTarget === realRoot ? "/" : `/${relative(realRoot, realTarget).split(sep).join("/")}`;
      if (hasHiddenDotSegment(canonicalRealPath)) {
        sendJson(res, method, 404, { error: "Not Found" }, isCloudRun);
        return;
      }

      const targetStat = statSync(realTarget);
      if (!targetStat.isFile()) {
        sendJson(res, method, 404, { error: "Not Found" }, isCloudRun);
        return;
      }

      const ext = extname(realTarget).toLowerCase();
      const contentType = STATIC_MIME_TYPES[ext];
      if (!contentType) {
        sendJson(res, method, 404, { error: "Not Found" }, isCloudRun);
        return;
      }

      const isIndexHtml = isRootRequest || canonicalRealPath === "/index.html";
      const cacheControl = isIndexHtml
        ? "no-cache"
        : canonicalPath.startsWith("/assets/") || canonicalRealPath.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "public, max-age=300";

      const content = readFileSync(realTarget);
      sendBuffer(res, method, 200, contentType, cacheControl, content, isCloudRun);
    } catch {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendJson(res, method, 500, { error: "Internal Server Error" }, isCloudRun);
    }
  });
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  const { host, port } = resolveServerListenConfig(process.env);
  const staticDir = resolve(dirname(fileURLToPath(import.meta.url)), "dist");
  const indexFile = resolve(staticDir, "index.html");
  if (!existsSync(indexFile) || !statSync(indexFile).isFile()) {
    throw new Error(
      `Missing built marketing bundle at ${indexFile}. Run "bun run --cwd apps/marketing build" before starting server.mjs.`,
    );
  }
  const server = createMarketingServer({ staticDir, env: process.env });
  server.listen(port, host, () => {
    const displayHost = host === "127.0.0.1" ? "localhost" : host;
    console.log(`Fantasy Fitness marketing site listening on http://${displayHost}:${port}`);
  });
}
