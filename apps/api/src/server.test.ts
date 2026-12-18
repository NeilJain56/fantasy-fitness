import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAppServer, resolveServerListenConfig } from "./server.js";

describe("resolveServerListenConfig", () => {
  it("defaults to 127.0.0.1:8080 when env vars are unset", () => {
    expect(resolveServerListenConfig({})).toEqual({
      host: "127.0.0.1",
      port: 8080,
    });
  });

  it("binds 0.0.0.0 when K_SERVICE is set and uses explicit PORT", () => {
    expect(resolveServerListenConfig({ K_SERVICE: "fantasy-fitness-api", PORT: "9090" })).toEqual({
      host: "0.0.0.0",
      port: 9090,
    });
  });

  it.each(["", "abc", "0", "-1", "65536", "80.5"])(
    "throws on invalid PORT=%j instead of binding a random ephemeral port",
    (badPort) => {
      expect(() => resolveServerListenConfig({ PORT: badPort })).toThrow(/Invalid PORT/);
    },
  );
});

describe("createAppServer", () => {
  const servers: ReturnType<typeof createAppServer>[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
    await Promise.all(
      servers.splice(0).map(
        (srv) =>
          new Promise<void>((resolveClose) => {
            srv.close(() => resolveClose());
          }),
      ),
    );
  });

  async function startEphemeral(staticDir?: string): Promise<string> {
    const server = createAppServer(staticDir ? { staticDir } : {});
    servers.push(server);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const addr = server.address() as AddressInfo;
    return `http://127.0.0.1:${addr.port}`;
  }

  it("responds with ok health payload and security headers on GET /healthz?probe=1", async () => {
    const baseUrl = await startEphemeral();
    const res = await fetch(`${baseUrl}/healthz?probe=1`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-store");
    await expect(res.json()).resolves.toEqual({
      ok: true,
      service: "fantasy-fitness-api",
      rulesetVersion: 1,
    });
  });

  it("returns 404 JSON on non-GET requests to /healthz", async () => {
    const baseUrl = await startEphemeral();
    const res = await fetch(`${baseUrl}/healthz`, { method: "POST" });
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: "Not Found" });
  });

  it("returns 404 JSON for unknown routes", async () => {
    const baseUrl = await startEphemeral();
    const res = await fetch(`${baseUrl}/does-not-exist`);
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: "Not Found" });
  });

  it("serves static assets and extensionless SPA fallback safely while blocking traversal, symlinks, missing extensions, and /api/* interception", async () => {
    const parentDir = mkdtempSync(join(tmpdir(), "ff-static-"));
    tempDirs.push(parentDir);
    const distDir = join(parentDir, "dist");
    mkdirSync(join(distDir, "assets"), { recursive: true });
    writeFileSync(join(distDir, "index.html"), "<!doctype html><div id='root'>SPA</div>");
    writeFileSync(join(distDir, "assets", "app.js"), "console.log('ok');");
    writeFileSync(join(distDir, "assets", "app.css"), "body{margin:0}");
    writeFileSync(join(distDir, "assets", "font.woff2"), "wOF2");
    writeFileSync(join(distDir, "assets", "font.woff"), "wOFF");
    writeFileSync(join(parentDir, "secret.txt"), "TOP_SECRET");
    symlinkSync(join(parentDir, "secret.txt"), join(distDir, "evil-link.txt"));

    const baseUrl = await startEphemeral(distDir);

    const rootRes = await fetch(`${baseUrl}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(rootRes.headers.get("cache-control")).toBe("no-cache");
    expect(rootRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await rootRes.text()).toContain("<div id='root'>SPA</div>");

    const headRes = await fetch(`${baseUrl}/`, { method: "HEAD" });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await headRes.text()).toBe("");

    const spaRouteRes = await fetch(`${baseUrl}/standings`);
    expect(spaRouteRes.status).toBe(200);
    expect(spaRouteRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await spaRouteRes.text()).toContain("SPA");

    const assetRes = await fetch(`${baseUrl}/assets/app.js`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
    expect(assetRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await assetRes.text()).toBe("console.log('ok');");

    const cssRes = await fetch(`${baseUrl}/assets/app.css`);
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(cssRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

    const woff2Res = await fetch(`${baseUrl}/assets/font.woff2`);
    expect(woff2Res.status).toBe(200);
    expect(woff2Res.headers.get("content-type")).toBe("font/woff2");
    expect(woff2Res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(woff2Res.headers.get("x-content-type-options")).toBe("nosniff");

    const woffRes = await fetch(`${baseUrl}/assets/font.woff`);
    expect(woffRes.status).toBe(200);
    expect(woffRes.headers.get("content-type")).toBe("font/woff");
    expect(woffRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

    const traversalRes = await fetch(`${baseUrl}/..%2Fsecret.txt`);
    expect(traversalRes.status).toBe(400);

    const symlinkRes = await fetch(`${baseUrl}/evil-link.txt`);
    expect(symlinkRes.status).toBe(400);

    const missingExtRes = await fetch(`${baseUrl}/assets/nope.js`);
    expect(missingExtRes.status).toBe(404);
    await expect(missingExtRes.json()).resolves.toEqual({ error: "Not Found" });

    const missingApiRes = await fetch(`${baseUrl}/api/unknown`);
    expect(missingApiRes.status).toBe(404);
    await expect(missingApiRes.json()).resolves.toEqual({ error: "Not Found" });

    const encodedApiRes = await fetch(`${baseUrl}/api%2Funknown`);
    expect(encodedApiRes.status).toBe(404);
    await expect(encodedApiRes.json()).resolves.toEqual({ error: "Not Found" });

    const encodedAssetRes = await fetch(`${baseUrl}/assets%2Fapp.js`);
    expect(encodedAssetRes.status).toBe(200);
    expect(encodedAssetRes.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );

    // Missing /.well-known/apple-app-site-association (including encoded/double-slash variants) must return 404 JSON, NEVER SPA index.html
    for (const aasaPath of [
      "/.well-known/apple-app-site-association",
      "/%2E/.well-known/apple-app-site-association",
      "//.well-known/apple-app-site-association",
    ]) {
      const missingAasaRes = await fetch(`${baseUrl}${aasaPath}`);
      expect(missingAasaRes.status).toBe(404);
      expect(missingAasaRes.headers.get("content-type")).toBe("application/json; charset=utf-8");
    }

    // When present, /.well-known/apple-app-site-association serves application/json even via encoded dot-segments
    mkdirSync(join(distDir, ".well-known"));
    writeFileSync(
      join(distDir, ".well-known", "apple-app-site-association"),
      JSON.stringify({ applinks: { apps: [], details: [] } }),
    );
    for (const aasaPath of [
      "/.well-known/apple-app-site-association",
      "/%2E/.well-known/apple-app-site-association",
      "/assets/..%2F.well-known%2Fapple-app-site-association",
    ]) {
      const presentAasaRes = await fetch(`${baseUrl}${aasaPath}`);
      expect(presentAasaRes.status).toBe(200);
      expect(presentAasaRes.headers.get("content-type")).toBe("application/json; charset=utf-8");
      expect(presentAasaRes.headers.get("x-content-type-options")).toBe("nosniff");
      await expect(presentAasaRes.json()).resolves.toEqual({
        applinks: { apps: [], details: [] },
      });
    }
  });

  it("enforces strict CORS origins on preflight & error responses, serves unauthenticated /privacy, and exposes mobileApps config", async () => {
    const startWithEnv = async (env: NodeJS.ProcessEnv): Promise<string> => {
      const server = createAppServer({ env });
      servers.push(server);
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve());
      });
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Expected TCP address");
      }
      return `http://127.0.0.1:${address.port}`;
    };

    const prodBase = await startWithEnv({
      K_SERVICE: "fantasy-fitness",
      PUBLIC_BASE_URL: "https://fantasy-fitness.cloud.run/app",
      CORS_ALLOWED_ORIGINS:
        "https://staging.fantasy-fitness.example,http://insecure.example,*,javascript:alert(1)",
      PUBLIC_IOS_APP_URL: "https://apps.apple.com/app/id1234567890",
      PUBLIC_ANDROID_APP_URL: "https://user:pass@play.google.com/store/apps/details?id=ff",
    });

    // Allowed native Capacitor origins & PUBLIC_BASE_URL origin on preflight
    for (const allowedOrigin of [
      "capacitor://localhost",
      "https://localhost",
      "http://localhost",
      "https://fantasy-fitness.cloud.run",
      "https://staging.fantasy-fitness.example",
    ]) {
      const preflight = await fetch(`${prodBase}/api/ingest/metrics`, {
        method: "OPTIONS",
        headers: { origin: allowedOrigin },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe(allowedOrigin);
      expect(preflight.headers.get("access-control-allow-origin")).not.toBe("*");
      expect(preflight.headers.get("access-control-allow-credentials")).toBeNull();
      expect(preflight.headers.get("access-control-allow-headers")).toContain("Authorization");
      expect(preflight.headers.get("access-control-allow-headers")).toContain("Content-Type");
      expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");
      expect(preflight.headers.get("vary")).toBe("Origin");
    }

    // Disallowed origins, wildcard/scheme injections, prod http: origins, and Vite localhost on Cloud Run receive 403 without ACAO
    for (const blockedOrigin of [
      "https://evil.example",
      "http://localhost:5173",
      "http://insecure.example",
      "*",
      "javascript:alert(1)",
      "null",
    ]) {
      const blocked = await fetch(`${prodBase}/api/ingest/metrics`, {
        method: "OPTIONS",
        headers: { origin: blockedOrigin },
      });
      expect(blocked.status).toBe(403);
      expect(blocked.headers.get("access-control-allow-origin")).toBeNull();
      expect(blocked.headers.get("vary")).toBe("Origin");
    }

    // CORS headers are also emitted on HttpError / JSON error responses (e.g., 401/404) for native origins
    const errRes = await fetch(`${prodBase}/api/ingest/metrics`, {
      method: "POST",
      headers: { origin: "capacitor://localhost", "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(errRes.status).toBe(401);
    expect(errRes.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");
    expect(errRes.headers.get("vary")).toBe("Origin");

    const blockedErrRes = await fetch(`${prodBase}/api/ingest/metrics`, {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(blockedErrRes.status).toBe(401);
    expect(blockedErrRes.headers.get("access-control-allow-origin")).toBeNull();
    expect(blockedErrRes.headers.get("vary")).toBe("Origin");

    // Unauthenticated GET /privacy returns HTML mentioning Apple HealthKit, Health Connect Limited Use, retention, and deletion
    const privacyRes = await fetch(`${prodBase}/privacy`);
    expect(privacyRes.status).toBe(200);
    expect(privacyRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(privacyRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(privacyRes.headers.get("vary")).toBe("Origin");
    const privacyHtml = await privacyRes.text();
    expect(privacyHtml).toContain("Apple HealthKit");
    expect(privacyHtml).toContain("Health Connect");
    expect(privacyHtml).toContain("Limited Use");
    expect(privacyHtml).toContain("DELETE /api/me/data");
    expect(privacyHtml).toContain("retained only while your account is active");
    expect(privacyHtml).toContain('<link rel="icon" href="data:," />');

    const privacyHead = await fetch(`${prodBase}/privacy`, { method: "HEAD" });
    expect(privacyHead.status).toBe(200);
    expect(await privacyHead.text()).toBe("");

    // features.mobileApps exposes validated https links and rejects credentialed or non-https URLs
    const configRes = await fetch(`${prodBase}/api/config/public`);
    expect(configRes.status).toBe(200);
    const configJson = (await configRes.json()) as {
      features: { mobileApps: { iosAppUrl: string | null; androidAppUrl: string | null } };
    };
    expect(configJson.features.mobileApps).toEqual({
      iosAppUrl: "https://apps.apple.com/app/id1234567890",
      androidAppUrl: null,
    });

    // Local non-Cloud-Run server allows Vite dev origin http://localhost:5173
    const devBase = await startWithEnv({});
    const devPreflight = await fetch(`${devBase}/api/config/public`, {
      method: "OPTIONS",
      headers: { origin: "http://localhost:5173" },
    });
    expect(devPreflight.status).toBe(204);
    expect(devPreflight.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
  });
});
