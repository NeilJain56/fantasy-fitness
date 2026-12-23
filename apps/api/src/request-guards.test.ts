import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthVerifier } from "./auth.js";
import { InMemoryAppStore } from "./memory-store.js";
import {
  buildWebAppCsp,
  FixedWindowRateLimiter,
  inlineScriptHashes,
  parseClientErrorReport,
  type RateLimitRule,
} from "./request-guards.js";
import { createAppServer, resolveRuntimeBackends, shouldCheckRevokedTokens } from "./server.js";

const verifier: AuthVerifier = {
  async verifyUserToken(token: string) {
    return token === "tok-alice" ? { uid: "u-alice", displayName: "Alice" } : null;
  },
};

const servers: ReturnType<typeof createAppServer>[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  await Promise.all(
    servers.splice(0).map(
      (srv) =>
        new Promise<void>((resolveClose) => {
          srv.closeAllConnections?.();
          srv.close(() => resolveClose());
        }),
    ),
  );
});

async function start(
  options: Partial<Parameters<typeof createAppServer>[0]> = {},
): Promise<{ baseUrl: string; store: InMemoryAppStore }> {
  const store = new InMemoryAppStore();
  const server = createAppServer({
    store,
    authVerifier: verifier,
    marketingStaticDir: null,
    staticDir: null,
    env: {},
    ...options,
  });
  servers.push(server);
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, store };
}

function webDistWith(html: string): string {
  const dir = mkdtempSync(join(tmpdir(), "ff-web-dist-"));
  tempDirs.push(dir);
  writeFileSync(join(dir, "index.html"), html);
  writeFileSync(join(dir, "app.js"), "console.log('app');");
  return dir;
}

function expectBaseHeaders(headers: Headers): void {
  expect(headers.get("strict-transport-security")).toBe("max-age=31536000; includeSubDomains");
  expect(headers.get("x-frame-options")).toBe("DENY");
  expect(headers.get("x-content-type-options")).toBe("nosniff");
  expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(headers.get("permissions-policy")).toContain("camera=()");
  expect(headers.get("permissions-policy")).toContain("geolocation=()");
  expect(headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
}

describe("security headers", () => {
  it("locks down JSON, error, static, legal and web-app responses", async () => {
    const realIndex = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
    const { baseUrl } = await start({ staticDir: webDistWith(realIndex) });

    for (const path of ["/api/health", "/api/does-not-exist", "/app.js"]) {
      const res = await fetch(`${baseUrl}${path}`);
      expectBaseHeaders(res.headers);
      expect(res.headers.get("content-security-policy"), path).toContain("default-src 'none'");
    }

    const privacy = await fetch(`${baseUrl}/privacy`);
    expectBaseHeaders(privacy.headers);
    expect(privacy.headers.get("content-security-policy")).not.toContain("script-src");

    const app = await fetch(`${baseUrl}/`);
    expect(app.status).toBe(200);
    expectBaseHeaders(app.headers);
    const csp = app.headers.get("content-security-policy") ?? "";
    // The pre-paint theme script in apps/web/index.html is allowed by hash, not 'unsafe-inline'.
    const themeScript = /<script>([\s\S]*?)<\/script>/.exec(realIndex)?.[1] ?? "";
    expect(themeScript.length).toBeGreaterThan(0);
    const themeHash = createHash("sha256").update(themeScript, "utf8").digest("base64");
    expect(csp).toContain(`'sha256-${themeHash}'`);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).toContain("https://apis.google.com");
    expect(csp).toContain("object-src 'none'");
    // Google sign-in popup (Firebase JS SDK) needs to message the opener.
    expect(app.headers.get("cross-origin-opener-policy")).toBe("same-origin-allow-popups");
    expect((await fetch(`${baseUrl}/api/health`)).headers.get("cross-origin-opener-policy")).toBe(
      "same-origin",
    );
  });

  it("builds the web-app CSP with the configured Firebase auth domain and only hashes inline scripts", () => {
    const html =
      '<script>one()</script><script type="module" src="/a.js"></script><script>two()</script>';
    expect(inlineScriptHashes(html)).toHaveLength(2);
    const csp = buildWebAppCsp({ html, authDomain: "auth.playscrimmage.com" });
    expect(csp).toContain(
      "frame-src https://*.firebaseapp.com https://*.web.app https://auth.playscrimmage.com",
    );
    expect(csp).toContain("https://identitytoolkit.googleapis.com");
    expect(buildWebAppCsp({ html, authDomain: "bad domain;" })).not.toContain("bad domain");
  });
});

describe("EDGE_SHARED_SECRET", () => {
  it("rejects requests without the matching x-edge-auth header with a plain 403", async () => {
    const { baseUrl } = await start({ env: { EDGE_SHARED_SECRET: "s3cret-edge-value" } });
    for (const headers of [{}, { "x-edge-auth": "wrong" }, { "x-edge-auth": "s3cret-edge-valu" }]) {
      const res = await fetch(`${baseUrl}/api/health`, { headers });
      expect(res.status).toBe(403);
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(await res.text()).toBe("Forbidden");
    }
    const ok = await fetch(`${baseUrl}/api/health`, {
      headers: { "x-edge-auth": "s3cret-edge-value" },
    });
    expect(ok.status).toBe(200);
  });

  it("is open when the secret is unset", async () => {
    const { baseUrl } = await start();
    expect((await fetch(`${baseUrl}/api/health`)).status).toBe(200);
  });
});

describe("rate limiting", () => {
  it("returns 429 with Retry-After per client address on limited routes", async () => {
    const rule: RateLimitRule = {
      name: "preview",
      limit: 2,
      windowMs: 60_000,
      matches: (m, p) => m === "POST" && p === "/api/leagues/invites/preview",
    };
    const { baseUrl } = await start({ rateLimits: [rule] });
    const preview = (ip: string) =>
      fetch(`${baseUrl}/api/leagues/invites/preview`, {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": ip },
        body: JSON.stringify({ inviteCode: "ff_inv_nope" }),
      });
    expect((await preview("203.0.113.7")).status).not.toBe(429);
    expect((await preview("203.0.113.7")).status).not.toBe(429);
    const limited = await preview("203.0.113.7");
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    await expect(limited.json()).resolves.toMatchObject({ code: "RATE_LIMITED" });
    // Another address has its own budget; unrelated routes are not limited.
    expect((await preview("198.51.100.4")).status).not.toBe(429);
    expect((await fetch(`${baseUrl}/api/health`)).status).toBe(200);
  });

  it("limits the default join, preview, ingest and client-error routes", async () => {
    const { baseUrl } = await start();
    let last = 0;
    for (let i = 0; i < 21; i++) {
      last = (
        await fetch(`${baseUrl}/api/leagues/join`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "192.0.2.1, 10.0.0.1" },
          body: "{}",
        })
      ).status;
    }
    expect(last).toBe(429);
  });

  it("resets after the window", () => {
    const limiter = new FixedWindowRateLimiter(1, 1000);
    expect(limiter.hit("a", 0)).toBe(0);
    expect(limiter.hit("a", 10)).toBe(1);
    expect(limiter.hit("a", 1000)).toBe(0);
  });
});

describe("sync token format", () => {
  it("rejects malformed ff_sync_ tokens before any store lookup", async () => {
    const { baseUrl, store } = await start();
    const lookup = vi.spyOn(store, "findActiveIngestTokenByHash");
    for (const token of [
      "ff_sync_short",
      `ff_sync_${"a".repeat(42)}!`,
      `ff_sync_${"a".repeat(44)}`,
    ]) {
      const res = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: "{}",
      });
      expect(res.status).toBe(401);
      await expect(res.json()).resolves.toMatchObject({ code: "INVALID_SYNC_TOKEN" });
    }
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("POST /api/client-errors", () => {
  it("logs a redacted, size-limited report and answers 204", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { baseUrl } = await start();
    const res = await fetch(`${baseUrl}/api/client-errors`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "error-boundary",
        message: "Boom for alice@example.com with ff_sync_abcdefghijklmnop",
        stack: "Error: Boom\n    at https://app.playscrimmage.com/assets/a.js?token=secret:1:2",
        path: "/join?code=ff_inv_123",
        appVersion: "1.2.3",
        platform: "ios",
      }),
    });
    expect(res.status).toBe(204);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0]?.[0]);
    expect(logged).not.toContain("alice@example.com");
    expect(logged).not.toContain("ff_sync_abc");
    expect(logged).not.toContain("token=secret");
    expect(logged).not.toContain("code=");
    const entry = JSON.parse(logged) as { severity: string; clientError: { path: string } };
    expect(entry.severity).toBe("WARNING");
    expect(entry.clientError.path).toBe("/join");
  });

  it("rejects empty and oversized reports", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { baseUrl } = await start();
    const empty = await fetch(`${baseUrl}/api/client-errors`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "   " }),
    });
    expect(empty.status).toBe(400);
    const huge = await fetch(`${baseUrl}/api/client-errors`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "x".repeat(20_000) }),
    });
    expect(huge.status).toBe(413);
    expect(parseClientErrorReport({ message: "y".repeat(900) })?.message).toHaveLength(500);
  });
});

describe("runtime backends", () => {
  it("refuses to start on Cloud Run without Firebase, falls back to memory locally", () => {
    const disabled = { enabled: false, publicConfig: null };
    expect(() => resolveRuntimeBackends({ K_SERVICE: "fantasy-fitness" }, disabled)).toThrow(
      /Firebase is not configured/,
    );
    expect(resolveRuntimeBackends({}, disabled).store).toBeInstanceOf(InMemoryAppStore);
  });

  it("checks revoked tokens by default on Cloud Run", () => {
    expect(shouldCheckRevokedTokens({})).toBe(false);
    expect(shouldCheckRevokedTokens({ K_SERVICE: "svc" })).toBe(true);
    expect(shouldCheckRevokedTokens({ K_SERVICE: "svc", FIREBASE_CHECK_REVOKED: "false" })).toBe(
      false,
    );
    expect(shouldCheckRevokedTokens({ FIREBASE_CHECK_REVOKED: "true" })).toBe(true);
  });

  it("reports the store kind on health checks", async () => {
    const { baseUrl } = await start();
    await expect((await fetch(`${baseUrl}/api/health`)).json()).resolves.toMatchObject({
      store: "memory",
    });
  });
});
