import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAppServer, resolveRequestHost, resolveServerListenConfig } from "./server.js";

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
      PUBLIC_BASE_URL: "https://custom-app.fantasy-fitness.example/app",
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
      "https://custom-app.fantasy-fitness.example",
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
    expect(privacyHtml).toContain("Apple Watch, Garmin, Pixel Watch, and WHOOP");
    expect(privacyHtml).not.toMatch(/Fitbit|Strava|Shortcuts/i);
    expect(privacyHtml).toContain('<link rel="icon" href="data:," />');

    const privacyHead = await fetch(`${prodBase}/privacy`, { method: "HEAD" });
    expect(privacyHead.status).toBe(200);
    expect(await privacyHead.text()).toBe("");

    // Unauthenticated GET /terms returns the beta Terms of Service
    const termsRes = await fetch(`${prodBase}/terms`);
    expect(termsRes.status).toBe(200);
    expect(termsRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(termsRes.headers.get("x-content-type-options")).toBe("nosniff");
    const termsHtml = await termsRes.text();
    expect(termsHtml).toContain("Terms of Service");
    expect(termsHtml).toContain("Not medical advice");
    expect(termsHtml).toContain("No prizes or wagering");
    expect(termsHtml).toContain("Apple Watch, Garmin, Pixel Watch, and WHOOP");
    expect(termsHtml).toContain("Apple Health (iOS) and Google Health Connect (Android)");
    expect(termsHtml).not.toMatch(/Fitbit|Strava|Shortcuts/i);
    expect(termsHtml).toContain('href="https://fantasyfitness.club/privacy"');

    const termsHead = await fetch(`${prodBase}/terms`, { method: "HEAD" });
    expect(termsHead.status).toBe(200);
    expect(await termsHead.text()).toBe("");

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

  it("routes www, apex frontsite, api subdomain, and app hosts strictly via x-forwarded-host and host headers", async () => {
    const http = await import("node:http");
    const tempDir = mkdtempSync(join(tmpdir(), "ff-hosts-"));
    tempDirs.push(tempDir);
    writeFileSync(join(tempDir, "index.html"), "<!doctype html><div>APP_SPA</div>");
    const marketingDir = mkdtempSync(join(tmpdir(), "ff-hosts-marketing-"));
    tempDirs.push(marketingDir);
    writeFileSync(join(marketingDir, "index.html"), "<!doctype html><div>PUBLIC_FRONTSITE</div>");
    mkdirSync(join(tempDir, "assets"), { recursive: true });
    writeFileSync(join(tempDir, "assets", "site.js"), "console.log('site');");
    mkdirSync(join(tempDir, ".well-known"), { recursive: true });
    writeFileSync(
      join(tempDir, ".well-known", "apple-app-site-association"),
      JSON.stringify({ applinks: { apps: [], details: [] } }),
    );

    const server = createAppServer({
      staticDir: tempDir,
      marketingStaticDir: marketingDir,
      env: {
        K_SERVICE: "fantasy-fitness",
      },
    });
    servers.push(server);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;

    const rawRequest = (
      path: string,
      headers: Record<string, string>,
      method = "GET",
    ): Promise<{
      status: number;
      headers: Record<string, string | string[] | undefined>;
      body: string;
    }> =>
      new Promise((resolveReq, rejectReq) => {
        const req = http.request(
          { hostname: "127.0.0.1", port: addr.port, path, method, headers },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
              resolveReq({
                status: res.statusCode ?? 0,
                headers: res.headers,
                body: Buffer.concat(chunks).toString("utf8"),
              });
            });
          },
        );
        req.on("error", rejectReq);
        req.end();
      });

    // resolveRequestHost prefers valid x-forwarded-host (including array), strips port, lowercases, and rejects invalid headers
    expect(
      resolveRequestHost({
        headers: {
          "x-forwarded-host": "APP.FANTASYFITNESS.CLUB:443, proxy.internal",
          host: "internal.run.app",
        },
      } as unknown as Parameters<typeof resolveRequestHost>[0]),
    ).toBe("app.fantasyfitness.club");
    expect(
      resolveRequestHost({
        headers: {
          "x-forwarded-host": ["WWW.FANTASYFITNESS.CLUB:443, proxy.internal"],
          host: "internal.run.app",
        },
      } as unknown as Parameters<typeof resolveRequestHost>[0]),
    ).toBe("www.fantasyfitness.club");
    expect(
      resolveRequestHost({
        headers: {
          "x-forwarded-host": "evil.com/path",
          host: "fantasyfitness.club:8080",
        },
      } as unknown as Parameters<typeof resolveRequestHost>[0]),
    ).toBe("fantasyfitness.club");
    expect(
      resolveRequestHost({
        headers: {
          "x-forwarded-host": "bad/host",
          host: "also bad",
        },
      } as unknown as Parameters<typeof resolveRequestHost>[0]),
    ).toBe("");

    // Routing works from the host header alone when x-forwarded-host is absent
    const hostOnlyApi = await rawRequest("/", { host: "api.fantasyfitness.club" });
    expect(hostOnlyApi.status).toBe(200);
    expect(JSON.parse(hostOnlyApi.body)).toMatchObject({
      ok: true,
      service: "fantasy-fitness-api",
    });

    // www redirects 301 to apex preserving path & query (no-store with query, cacheable without), skips /healthz & non-GET/HEAD
    const wwwRoot = await rawRequest("/", {
      "x-forwarded-host": "www.fantasyfitness.club",
    });
    expect(wwwRoot.status).toBe(301);
    expect(wwwRoot.headers.location).toBe("https://fantasyfitness.club/");
    expect(wwwRoot.headers["cache-control"]).toBe("public, max-age=3600");

    const wwwRes = await rawRequest("/privacy?utm=1", {
      "x-forwarded-host": "www.fantasyfitness.club",
    });
    expect(wwwRes.status).toBe(301);
    expect(wwwRes.headers.location).toBe("https://fantasyfitness.club/privacy?utm=1");
    expect(wwwRes.headers["cache-control"]).toBe("no-store");

    const wwwHead = await rawRequest(
      "/privacy",
      { "x-forwarded-host": "www.fantasyfitness.club" },
      "HEAD",
    );
    expect(wwwHead.status).toBe(301);
    expect(wwwHead.headers.location).toBe("https://fantasyfitness.club/privacy");

    const wwwDoubleSlash = await rawRequest("//evil.com/path", {
      "x-forwarded-host": "www.fantasyfitness.club",
    });
    expect(wwwDoubleSlash.status).toBe(301);
    expect(wwwDoubleSlash.headers.location).toBe("https://fantasyfitness.club/evil.com/path");

    const wwwPost = await rawRequest(
      "/unknown-endpoint",
      { "x-forwarded-host": "www.fantasyfitness.club" },
      "POST",
    );
    expect(wwwPost.status).toBe(404);

    const wwwHealth = await rawRequest("/healthz", {
      "x-forwarded-host": "www.fantasyfitness.club",
    });
    expect(wwwHealth.status).toBe(200);

    // Apex serves the marketing index on /, redirects /?join=... to app subdomain, serves assets & /privacy, blocks /index.html & /frontsite & unknown routes
    const apexHome = await rawRequest("/", { "x-forwarded-host": "fantasyfitness.club" });
    expect(apexHome.status).toBe(200);
    expect(apexHome.headers["cache-control"]).toBe("no-cache");
    expect(apexHome.body).toContain("PUBLIC_FRONTSITE");

    const apexJoin = await rawRequest("/?join=ff_inv_123", {
      "x-forwarded-host": "fantasyfitness.club",
    });
    expect(apexJoin.status).toBe(302);
    expect(apexJoin.headers.location).toBe("https://app.fantasyfitness.club/?join=ff_inv_123");

    const apexAsset = await rawRequest("/assets/site.js", {
      "x-forwarded-host": "fantasyfitness.club",
    });
    expect(apexAsset.status).toBe(200);
    expect(apexAsset.body).toContain("console.log('site');");

    const apexPrivacy = await rawRequest("/privacy", {
      "x-forwarded-host": "fantasyfitness.club",
    });
    expect(apexPrivacy.status).toBe(200);
    expect(apexPrivacy.body).toContain("https://app.fantasyfitness.club");

    for (const blockedApexPath of ["/standings", "/index.html", "/frontsite", "/frontsite.html"]) {
      const apexBlocked = await rawRequest(blockedApexPath, {
        "x-forwarded-host": "fantasyfitness.club",
      });
      expect(apexBlocked.status).toBe(404);
      expect(apexBlocked.body).not.toContain("APP_SPA");
    }

    // api subdomain serves JSON metadata on /, /.well-known/* only, blocks encoded ..%2F escape, and never falls back to SPA
    const apiRoot = await rawRequest("/", { "x-forwarded-host": "api.fantasyfitness.club" });
    expect(apiRoot.status).toBe(200);
    expect(JSON.parse(apiRoot.body)).toEqual({
      ok: true,
      service: "fantasy-fitness-api",
      appUrl: "https://app.fantasyfitness.club",
      siteUrl: "https://fantasyfitness.club",
      health: "/api/health",
      healthz: "/healthz",
    });

    const apiHead = await rawRequest(
      "/",
      { "x-forwarded-host": "api.fantasyfitness.club" },
      "HEAD",
    );
    expect(apiHead.status).toBe(200);
    expect(apiHead.headers["cache-control"]).toBe("no-store");
    expect(apiHead.body).toBe("");

    const apiAasa = await rawRequest("/.well-known/apple-app-site-association", {
      "x-forwarded-host": "api.fantasyfitness.club",
    });
    expect(apiAasa.status).toBe(200);
    expect(apiAasa.headers["content-type"]).toBe("application/json; charset=utf-8");

    const apiMissingAasa = await rawRequest("/.well-known/assetlinks.json", {
      "x-forwarded-host": "api.fantasyfitness.club",
    });
    expect(apiMissingAasa.status).toBe(404);
    expect(apiMissingAasa.headers["content-type"]).toBe("application/json; charset=utf-8");

    for (const apiBlockedPath of [
      "/standings",
      "/frontsite",
      "/.well-known/..%2Findex.html",
      "/.well-known/..%2Fassets%2Fsite.js",
    ]) {
      const apiBlocked = await rawRequest(apiBlockedPath, {
        "x-forwarded-host": "api.fantasyfitness.club",
      });
      expect(apiBlocked.status).toBe(404);
      expect(apiBlocked.body).not.toContain("APP_SPA");
      expect(apiBlocked.body).not.toContain("PUBLIC_FRONTSITE");
    }

    // app subdomain & transition fantasy-fitness.cloud.run serve SPA (no /?join= redirect) + /frontsite marketing preview
    for (const appHost of ["app.fantasyfitness.club", "fantasy-fitness.cloud.run"]) {
      const spaRes = await rawRequest("/?join=ff_inv_123", { "x-forwarded-host": appHost });
      expect(spaRes.status).toBe(200);
      expect(spaRes.body).toContain("APP_SPA");

      const previewRes = await rawRequest("/frontsite", { "x-forwarded-host": appHost });
      expect(previewRes.status).toBe(200);
      expect(previewRes.body).toContain("PUBLIC_FRONTSITE");
    }

    // Fallback HTML served when the marketing bundle is missing on apex & /frontsite
    const emptyStaticDir = mkdtempSync(join(tmpdir(), "ff-empty-frontsite-"));
    tempDirs.push(emptyStaticDir);
    const fallbackServer = createAppServer({
      staticDir: emptyStaticDir,
      env: { K_SERVICE: "fantasy-fitness" },
    });
    servers.push(fallbackServer);
    await new Promise<void>((resolve) => {
      fallbackServer.listen(0, "127.0.0.1", () => resolve());
    });
    const fallbackAddr = fallbackServer.address() as AddressInfo;
    const fallbackRes = await new Promise<{ status: number; body: string }>(
      (resolveReq, rejectReq) => {
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port: fallbackAddr.port,
            path: "/",
            method: "GET",
            headers: { "x-forwarded-host": "fantasyfitness.club" },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () =>
              resolveReq({
                status: res.statusCode ?? 0,
                body: Buffer.concat(chunks).toString("utf8"),
              }),
            );
          },
        );
        req.on("error", rejectReq);
        req.end();
      },
    );
    expect(fallbackRes.status).toBe(200);
    expect(fallbackRes.body).toContain("Real Workouts. Official Fantasy Matchups.");
    expect(fallbackRes.body).toContain("https://app.fantasyfitness.club");

    // demo subdomain exposes hostMode: "demo" for API callers but redirects every page (and /?join=) to the app host
    const demoConfigRes = await rawRequest("/api/config/public", {
      "x-forwarded-host": "demo.fantasyfitness.club",
    });
    expect(demoConfigRes.status).toBe(200);
    expect(JSON.parse(demoConfigRes.body)).toMatchObject({
      hostMode: "demo",
      urls: {
        appUrl: "https://app.fantasyfitness.club",
        demoUrl: "https://demo.fantasyfitness.club",
        siteUrl: "https://fantasyfitness.club",
      },
    });
    const appConfigRes = await rawRequest("/api/config/public", {
      "x-forwarded-host": "app.fantasyfitness.club",
    });
    expect(appConfigRes.status).toBe(200);
    expect(JSON.parse(appConfigRes.body)).toMatchObject({ hostMode: "app" });

    const demoRootRes = await rawRequest("/", {
      "x-forwarded-host": "demo.fantasyfitness.club",
    });
    // Demo sandbox is retired: demo host pages redirect to the real app sign-in
    expect(demoRootRes.status).toBe(302);
    expect(demoRootRes.headers.location).toBe("https://app.fantasyfitness.club/");
    expect(demoRootRes.body).not.toContain("APP_SPA");

    const demoDeepRes = await rawRequest("/matchup?tab=standings", {
      "x-forwarded-host": "try-fantasy-fitness.cloud.run",
    });
    expect(demoDeepRes.status).toBe(302);
    expect(demoDeepRes.headers.location).toBe("https://app.fantasyfitness.club/");

    const demoJoinRes = await rawRequest("/?join=ff_inv_999&utm=ignore", {
      "x-forwarded-host": "demo.fantasyfitness.club",
    });
    expect(demoJoinRes.status).toBe(302);
    expect(demoJoinRes.headers.location).toBe("https://app.fantasyfitness.club/?join=ff_inv_999");

    const demoCloudRunCfg = await rawRequest("/api/config/public", {
      "x-forwarded-host": "demo-fantasy-fitness.cloud.run",
    });
    expect(demoCloudRunCfg.status).toBe(200);
    expect(JSON.parse(demoCloudRunCfg.body)).toMatchObject({ hostMode: "demo" });

    // Strict exact-origin CORS allows canonical HTTPS origins (without PUBLIC_BASE_URL set) and blocks lookalikes/subdomains/http
    for (const okOrigin of [
      "https://fantasyfitness.club",
      "https://app.fantasyfitness.club",
      "https://demo.fantasyfitness.club",
      "https://try-fantasy-fitness.cloud.run",
      "https://fantasy-fitness.cloud.run",
    ]) {
      const pre = await rawRequest(
        "/api/config/public",
        { origin: okOrigin, "x-forwarded-host": "api.fantasyfitness.club" },
        "OPTIONS",
      );
      expect(pre.status).toBe(204);
      expect(pre.headers["access-control-allow-origin"]).toBe(okOrigin);
    }

    for (const badOrigin of [
      "https://evil.fantasyfitness.club",
      "https://fantasyfitness.club.evil.com",
      "http://fantasyfitness.club",
      "http://app.fantasyfitness.club",
      "http://demo.fantasyfitness.club",
      "http://try-fantasy-fitness.cloud.run",
    ]) {
      const blocked = await rawRequest(
        "/api/config/public",
        { origin: badOrigin, "x-forwarded-host": "api.fantasyfitness.club" },
        "OPTIONS",
      );
      expect(blocked.status).toBe(403);
      expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
    }
  });

  it("serves marketingStaticDir on apex, /app-config.js, try-fantasy-fitness.cloud.run demo mode, GET/HEAD /api/health, and /favicon.ico fallback", async () => {
    const http = await import("node:http");
    const webDir = mkdtempSync(join(tmpdir(), "ff-web-"));
    const mktDir = mkdtempSync(join(tmpdir(), "ff-mkt-"));
    tempDirs.push(webDir, mktDir);
    writeFileSync(join(webDir, "index.html"), "<!doctype html><div>APP_SPA</div>");
    writeFileSync(join(mktDir, "index.html"), "<!doctype html><div>MARKETING_SITE</div>");
    writeFileSync(join(mktDir, "favicon.svg"), "<svg></svg>");
    mkdirSync(join(mktDir, "assets"), { recursive: true });
    writeFileSync(join(mktDir, "assets", "mkt.js"), "console.log('mkt');");

    const srv = createAppServer({
      staticDir: webDir,
      marketingStaticDir: mktDir,
      env: {
        K_SERVICE: "fantasy-fitness",
        PUBLIC_APP_URL: "https://app.fantasyfitness.club",
        PUBLIC_DEMO_URL: "https://try-fantasy-fitness.cloud.run",
        PUBLIC_IOS_APP_URL: "https://apps.apple.com/app/id1234567890",
        PUBLIC_ANDROID_APP_URL: "http://insecure.example/app",
      },
    });
    servers.push(srv);
    await new Promise<void>((resolve) => {
      srv.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = srv.address() as AddressInfo;

    const req = (path: string, headers: Record<string, string>, method = "GET") =>
      new Promise<{
        status: number;
        headers: Record<string, string | string[] | undefined>;
        body: string;
      }>((resolveReq, rejectReq) => {
        const r = http.request(
          { hostname: "127.0.0.1", port: addr.port, path, method, headers },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () =>
              resolveReq({
                status: res.statusCode ?? 0,
                headers: res.headers,
                body: Buffer.concat(chunks).toString("utf8"),
              }),
            );
          },
        );
        r.on("error", rejectReq);
        r.end();
      });

    // Apex serves marketing dist + assets + blocks /index.html
    const apex = await req("/", { "x-forwarded-host": "fantasyfitness.club" });
    expect(apex.status).toBe(200);
    expect(apex.body).toContain("MARKETING_SITE");
    const mktAsset = await req("/assets/mkt.js", { "x-forwarded-host": "fantasyfitness.club" });
    expect(mktAsset.status).toBe(200);
    expect(mktAsset.body).toContain("console.log('mkt');");
    const blockedIdx = await req("/index.html", { "x-forwarded-host": "fantasyfitness.club" });
    expect(blockedIdx.status).toBe(404);

    // /app-config.js works on apex and is 404 on api host
    const cfgJs = await req("/app-config.js", { "x-forwarded-host": "fantasyfitness.club" });
    expect(cfgJs.status).toBe(200);
    expect(cfgJs.body).toContain("https:\\/\\/try-fantasy-fitness.cloud.run");
    expect(cfgJs.body).toContain("https:\\/\\/app.fantasyfitness.club");
    expect(cfgJs.body).toContain("https:\\/\\/apps.apple.com\\/app\\/id1234567890");
    expect(cfgJs.body).toContain('"androidAppUrl":null');
    const apiCfgJs = await req("/app-config.js", { "x-forwarded-host": "api.fantasyfitness.club" });
    expect(apiCfgJs.status).toBe(404);

    // try-fantasy-fitness.cloud.run behaves as demo host
    const tryCfg = await req("/api/config/public", {
      "x-forwarded-host": "try-fantasy-fitness.cloud.run",
    });
    expect(tryCfg.status).toBe(200);
    expect(JSON.parse(tryCfg.body)).toMatchObject({
      hostMode: "demo",
      urls: {
        appUrl: "https://app.fantasyfitness.club",
        demoUrl: "https://try-fantasy-fitness.cloud.run",
      },
    });
    const tryJoin = await req("/?join=INV99", {
      "x-forwarded-host": "try-fantasy-fitness.cloud.run",
    });
    expect(tryJoin.status).toBe(302);
    expect(tryJoin.headers.location).toBe("https://app.fantasyfitness.club/?join=INV99");

    // GET/HEAD /api/health and HEAD /api/config/public succeed
    expect(
      (await req("/api/health", { "x-forwarded-host": "api.fantasyfitness.club" }, "GET")).status,
    ).toBe(200);
    expect(
      (await req("/api/health", { "x-forwarded-host": "api.fantasyfitness.club" }, "HEAD")).status,
    ).toBe(200);
    expect(
      (await req("/api/config/public", { "x-forwarded-host": "app.fantasyfitness.club" }, "HEAD"))
        .status,
    ).toBe(200);

    // /favicon.ico returns SVG instead of 404
    const fav = await req("/favicon.ico", { "x-forwarded-host": "fantasyfitness.club" });
    expect(fav.status).toBe(200);
    expect(fav.headers["content-type"]).toBe("image/svg+xml");
  });
});
