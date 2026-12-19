import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import {
  createMarketingServer,
  escapeJsonForScript,
  resolveServerListenConfig,
  sanitizeOptionalStoreUrl,
  sanitizeServerAppBaseUrl,
} from "../server.mjs";

const BASE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; manifest-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'";

function assertSecurityHeaders(res: Response, expectCloudRun: boolean): void {
  const expectedCsp = expectCloudRun ? `${BASE_CSP}; upgrade-insecure-requests` : BASE_CSP;
  expect(res.headers.get("content-security-policy")).toBe(expectedCsp);
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("x-frame-options")).toBe("DENY");
  expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(res.headers.get("permissions-policy")).toBe(
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  );
  expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
  expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
  expect(res.headers.get("access-control-allow-origin")).toBeNull();
  if (expectCloudRun) {
    expect(res.headers.get("strict-transport-security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
  } else {
    expect(res.headers.get("strict-transport-security")).toBeNull();
  }
}

describe("resolveServerListenConfig", () => {
  it("defaults to 127.0.0.1:8080 locally and binds 0.0.0.0 on Cloud Run", () => {
    expect(resolveServerListenConfig({})).toEqual({ host: "127.0.0.1", port: 8080 });
    expect(resolveServerListenConfig({ K_SERVICE: "fantasy-fitness-site", PORT: "9090" })).toEqual({
      host: "0.0.0.0",
      port: 9090,
    });
  });

  it("treats empty K_SERVICE as local and rejects whitespace-padded PORT", () => {
    expect(resolveServerListenConfig({ K_SERVICE: "" })).toEqual({ host: "127.0.0.1", port: 8080 });
    expect(() => resolveServerListenConfig({ PORT: " 8080 " })).toThrow(/Invalid PORT/);
  });

  it.each(["", "abc", "0", "-1", "65536", "80.5"])("throws on invalid PORT=%j", (badPort) => {
    expect(() => resolveServerListenConfig({ PORT: badPort })).toThrow(/Invalid PORT/);
  });
});

describe("sanitizeServerAppBaseUrl & escapeJsonForScript", () => {
  it("allows https always, http only without K_SERVICE, and rejects unsafe values", () => {
    expect(sanitizeServerAppBaseUrl(undefined, {})).toBe("https://app.fantasyfitness.club");
    expect(sanitizeServerAppBaseUrl("https://app.example.com/foo?bar=1", {})).toBe(
      "https://app.example.com",
    );
    expect(sanitizeServerAppBaseUrl("https://app.example.com/", {})).toBe(
      "https://app.example.com",
    );
    expect(sanitizeServerAppBaseUrl("https://app.example.com:8443/foo?bar=1#frag", {})).toBe(
      "https://app.example.com:8443",
    );
    expect(sanitizeServerAppBaseUrl("http://127.0.0.1:8080/api", {})).toBe("http://127.0.0.1:8080");
    expect(sanitizeServerAppBaseUrl("http://127.0.0.1:8080", { K_SERVICE: "" })).toBe(
      "http://127.0.0.1:8080",
    );
    expect(
      sanitizeServerAppBaseUrl("http://127.0.0.1:8080", { K_SERVICE: "fantasy-fitness-site" }),
    ).toBe("https://app.fantasyfitness.club");
    expect(
      sanitizeServerAppBaseUrl("http://localhost:5173", { K_SERVICE: "fantasy-fitness-site" }),
    ).toBe("https://app.fantasyfitness.club");

    for (const bad of [
      "javascript:alert(1)",
      "https://*.example.com",
      "https://user:pass@app.example.com",
      "https://user@app.example.com",
      "https://:pass@app.example.com",
      "http://staging.example",
      "https://a.test\nb",
      "not-a-url",
      "ftp://app.example.com",
    ]) {
      expect(sanitizeServerAppBaseUrl(bad, {})).toBe("https://app.fantasyfitness.club");
    }
  });

  it("escapes <, >, /, U+2028, and U+2029 for safe inline JS config serialization", () => {
    const escaped = escapeJsonForScript(
      JSON.stringify({ appBaseUrl: "https://a.test/</script>\u2028\u2029" }),
    );
    expect(escaped).not.toContain("<");
    expect(escaped).not.toContain(">");
    expect(escaped).not.toContain("\u2028");
    expect(escaped).not.toContain("\u2029");
    expect(escaped).toContain("\\u003c\\/script\\u003e\\u2028\\u2029");
    expect(escaped).toContain("https:\\/\\/a.test\\/");
  });

  it("sanitizes optional store URLs preserving full https path/query and rejecting unsafe values", () => {
    expect(sanitizeOptionalStoreUrl(undefined)).toBeNull();
    expect(sanitizeOptionalStoreUrl("")).toBeNull();
    expect(sanitizeOptionalStoreUrl("   ")).toBeNull();
    expect(sanitizeOptionalStoreUrl("https://apps.apple.com/us/app/id1234567890?l=en")).toBe(
      "https://apps.apple.com/us/app/id1234567890?l=en",
    );
    expect(
      sanitizeOptionalStoreUrl(
        "https://play.google.com/store/apps/details?id=club.fantasyfitness.app",
      ),
    ).toBe("https://play.google.com/store/apps/details?id=club.fantasyfitness.app");
    for (const bad of [
      "http://apps.apple.com/app/id123",
      "javascript:alert(1)",
      "https://user:pass@apps.apple.com/app/id123",
      "https://*.apple.com/app/id123",
      "https://apps.apple.com/app/id123\nbad",
      `https://apps.apple.com/${"a".repeat(2050)}`,
    ]) {
      expect(sanitizeOptionalStoreUrl(bad)).toBeNull();
    }
  });
});

describe("createMarketingServer", () => {
  const servers: ReturnType<typeof createMarketingServer>[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (srv) =>
          new Promise<void>((resolveClose) => {
            srv.close(() => resolveClose());
          }),
      ),
    );
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function createFixtureDist(): { parentDir: string; distDir: string } {
    const parentDir = mkdtempSync(join(tmpdir(), "ff-marketing-"));
    tempDirs.push(parentDir);
    const distDir = join(parentDir, "dist");
    mkdirSync(join(distDir, "assets"), { recursive: true });
    mkdirSync(join(distDir, ".well-known"), { recursive: true });
    writeFileSync(join(distDir, "index.html"), "<!doctype html><html><body>HOME</body></html>");
    writeFileSync(join(distDir, "favicon.svg"), "<svg></svg>");
    writeFileSync(join(distDir, "robots.txt"), "User-agent: *\nAllow: /\n");
    writeFileSync(join(distDir, "assets", "app.js"), "console.log('ok');");
    writeFileSync(join(distDir, "assets", "app.js.map"), '{"version":3}');
    writeFileSync(join(distDir, "assets", "app.css"), "body{margin:0}");
    writeFileSync(join(distDir, "assets", "font.woff2"), "wOF2");
    writeFileSync(
      join(distDir, ".well-known", "apple-app-site-association"),
      JSON.stringify({ applinks: {} }),
    );
    writeFileSync(join(distDir, ".well-known", "secret.json"), JSON.stringify({ hidden: true }));
    writeFileSync(join(distDir, ".secret.json"), JSON.stringify({ hidden: true }));
    writeFileSync(join(distDir, "assets", ".hidden.js"), "console.log('hidden');");
    mkdirSync(join(distDir, ".hidden-dir"), { recursive: true });
    writeFileSync(join(distDir, ".hidden-dir", "ok.js"), "console.log('hidden-dir');");
    writeFileSync(join(parentDir, "secret.txt"), "TOP_SECRET");
    mkdirSync(join(parentDir, "outside-dir"), { recursive: true });
    writeFileSync(join(parentDir, "outside-dir", "secret.txt"), "OUTSIDE");
    writeFileSync(join(distDir, "program.exe"), "BIN");
    symlinkSync(join(parentDir, "secret.txt"), join(distDir, "evil-link.txt"));
    symlinkSync(join(parentDir, "outside-dir"), join(distDir, "evil-dir"));
    symlinkSync(join(parentDir, "does-not-exist.txt"), join(distDir, "dangling.txt"));
    symlinkSync(join(parentDir, "secret.txt"), join(distDir, "assets", "evil-asset.js"));
    symlinkSync(join(parentDir, "outside-dir"), join(distDir, "assets", "evil-asset-dir"));
    symlinkSync(join(parentDir, "does-not-exist.txt"), join(distDir, "assets", "dangling.js"));
    symlinkSync(join(distDir, "index.html"), join(distDir, "index-alias.html"));
    mkdirSync(join(parentDir, "dist-outside"), { recursive: true });
    writeFileSync(join(parentDir, "dist-outside", "secret.txt"), "PREFIX_COLLISION");
    symlinkSync(join(parentDir, "dist-outside", "secret.txt"), join(distDir, "prefix-escape.txt"));
    symlinkSync(
      join(distDir, ".well-known", "secret.json"),
      join(distDir, "well-known-alias.json"),
    );
    symlinkSync(join(distDir, ".secret.json"), join(distDir, "dot-alias.json"));
    symlinkSync(join(distDir, ".hidden-dir", "ok.js"), join(distDir, "hidden-dir-link.js"));
    symlinkSync(join(distDir, ".hidden-dir"), join(distDir, "assets", "hidden-dir-alias"));
    return { parentDir, distDir };
  }

  async function startServer(
    staticDir: string | null,
    env: NodeJS.ProcessEnv = {},
  ): Promise<string> {
    const server = createMarketingServer({ staticDir, env });
    servers.push(server);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const addr = server.address() as AddressInfo;
    return `http://127.0.0.1:${addr.port}`;
  }

  async function sendRawRequest(
    baseUrl: string,
    rawPath: string,
    method = "GET",
  ): Promise<{
    status: number;
    body: string;
    headers: Record<string, string | string[] | undefined>;
  }> {
    const url = new URL(baseUrl);
    return new Promise((resolveReq, rejectReq) => {
      const req = httpRequest(
        { host: url.hostname, port: Number(url.port), path: rawPath, method },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            body += chunk;
          });
          res.on("end", () => {
            resolveReq({
              status: res.statusCode ?? 0,
              body,
              headers: res.headers,
            });
          });
        },
      );
      req.on("error", rejectReq);
      req.end();
    });
  }

  it("serves /healthz, /app-config.js, /, /index.html, and static assets with HEAD parity and strict security headers", async () => {
    const { distDir } = createFixtureDist();
    const baseUrl = await startServer(distDir, {
      APP_BASE_URL: "https://staging.fantasy-fitness.cloud.run/extra?q=1",
      DEMO_BASE_URL: "https://demo.staging.example/extra?x=2",
    });

    const healthGet = await fetch(`${baseUrl}/healthz`);
    expect(healthGet.status).toBe(200);
    expect(healthGet.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(healthGet.headers.get("cache-control")).toBe("no-store");
    assertSecurityHeaders(healthGet, false);
    const healthText = await healthGet.text();
    expect(JSON.parse(healthText)).toEqual({ ok: true, service: "fantasy-fitness-site" });

    const healthHead = await fetch(`${baseUrl}/healthz`, { method: "HEAD" });
    expect(healthHead.status).toBe(200);
    expect(healthHead.headers.get("content-length")).toBe(String(Buffer.byteLength(healthText)));
    assertSecurityHeaders(healthHead, false);
    expect(await healthHead.text()).toBe("");

    const cfgGet = await fetch(`${baseUrl}/app-config.js`);
    expect(cfgGet.status).toBe(200);
    expect(cfgGet.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
    expect(cfgGet.headers.get("cache-control")).toBe("no-store");
    assertSecurityHeaders(cfgGet, false);
    const cfgBody = await cfgGet.text();
    expect(cfgBody).toContain("https:\\/\\/staging.fantasy-fitness.cloud.run");
    const sandbox: { window: Record<string, unknown> } = { window: {} };
    vm.runInNewContext(cfgBody, sandbox);
    const cfgObj = sandbox.window.__FF_MARKETING_CONFIG__ as {
      appBaseUrl: string;
      demoBaseUrl: string;
      iosAppUrl: string | null;
      androidAppUrl: string | null;
    };
    expect(cfgObj).toEqual({
      appBaseUrl: "https://staging.fantasy-fitness.cloud.run",
      demoBaseUrl: "https://demo.staging.example",
      iosAppUrl: null,
      androidAppUrl: null,
    });
    expect(Object.isFrozen(cfgObj)).toBe(true);

    const cfgHead = await fetch(`${baseUrl}/app-config.js`, { method: "HEAD" });
    expect(cfgHead.status).toBe(200);
    expect(cfgHead.headers.get("content-length")).toBe(String(Buffer.byteLength(cfgBody)));
    assertSecurityHeaders(cfgHead, false);
    expect(await cfgHead.text()).toBe("");

    for (const htmlPath of ["/", "/index.html"]) {
      const res = await fetch(`${baseUrl}${htmlPath}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("no-cache");
      assertSecurityHeaders(res, false);
      const body = await res.text();
      expect(body).toContain("HOME");

      const head = await fetch(`${baseUrl}${htmlPath}`, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.headers.get("content-length")).toBe(String(Buffer.byteLength(body)));
      assertSecurityHeaders(head, false);
      expect(await head.text()).toBe("");
    }

    const jsRes = await fetch(`${baseUrl}/assets/app.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
    expect(jsRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    assertSecurityHeaders(jsRes, false);

    const cssRes = await fetch(`${baseUrl}/assets/app.css`);
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(cssRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    assertSecurityHeaders(cssRes, false);

    const woff2Res = await fetch(`${baseUrl}/assets/font.woff2`);
    expect(woff2Res.status).toBe(200);
    expect(woff2Res.headers.get("content-type")).toBe("font/woff2");
    expect(woff2Res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    assertSecurityHeaders(woff2Res, false);

    const svgRes = await fetch(`${baseUrl}/favicon.svg`);
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("content-type")).toBe("image/svg+xml");
    expect(svgRes.headers.get("cache-control")).toBe("public, max-age=300");
    assertSecurityHeaders(svgRes, false);

    const txtRes = await fetch(`${baseUrl}/robots.txt`);
    expect(txtRes.status).toBe(200);
    expect(txtRes.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(txtRes.headers.get("cache-control")).toBe("public, max-age=300");
    assertSecurityHeaders(txtRes, false);

    const doubleSlashRes = await fetch(`${baseUrl}//healthz`);
    expect(doubleSlashRes.status).toBe(200);
    assertSecurityHeaders(doubleSlashRes, false);
  });

  it("gates HSTS and upgrade-insecure-requests strictly on K_SERVICE and enforces https APP_BASE_URL", async () => {
    const { distDir } = createFixtureDist();
    const baseUrl = await startServer(distDir, {
      K_SERVICE: "fantasy-fitness-site",
      APP_BASE_URL: "http://127.0.0.1:8080",
      DEMO_BASE_URL: "http://127.0.0.1:8081",
      IOS_APP_URL: "https://apps.apple.com/app/id1234567890",
      ANDROID_APP_URL: "http://insecure.example/app",
    });

    const homeRes = await fetch(`${baseUrl}/`);
    expect(homeRes.status).toBe(200);
    assertSecurityHeaders(homeRes, true);

    const cfgRes = await fetch(`${baseUrl}/app-config.js`);
    expect(cfgRes.status).toBe(200);
    assertSecurityHeaders(cfgRes, true);
    const sandbox: { window: Record<string, unknown> } = { window: {} };
    vm.runInNewContext(await cfgRes.text(), sandbox);
    expect(sandbox.window.__FF_MARKETING_CONFIG__).toEqual({
      appBaseUrl: "https://app.fantasyfitness.club",
      demoBaseUrl: "https://demo.fantasyfitness.club",
      iosAppUrl: "https://apps.apple.com/app/id1234567890",
      androidAppUrl: null,
    });
  });

  it("returns 405 with Allow: GET, HEAD on non-GET/HEAD methods with full security headers", async () => {
    const { distDir } = createFixtureDist();
    const baseUrl = await startServer(distDir);

    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const res = await fetch(`${baseUrl}/healthz`, { method });
      expect(res.status, method).toBe(405);
      expect(res.headers.get("allow")).toBe("GET, HEAD");
      expect(res.headers.get("cache-control")).toBe("no-store");
      assertSecurityHeaders(res, false);
    }
  });

  it("returns strict 404 (no SPA fallback) for unknown routes, directories, sensitive files, /.well-known/*, and .map files", async () => {
    const { distDir } = createFixtureDist();
    const baseUrl = await startServer(distDir);

    for (const missingPath of [
      "/nope",
      "/standings",
      "/package.json",
      "/server.mjs",
      "/.well-known",
      "/.well-known/apple-app-site-association",
      "//.well-known/apple-app-site-association",
      "/.secret.json",
      "//.secret.json",
      "/assets/.hidden.js",
      "/.hidden-dir/ok.js",
      "/hidden-dir-link.js",
      "/assets/hidden-dir-alias/ok.js",
      "/dot-alias.json",
      "/assets",
      "/assets/",
      "/assets/missing.js",
      "/assets/app.js.map",
      "/program.exe",
      "///evil.example/foo",
      "/index.html/",
      "/well-known-alias.json",
    ]) {
      const res = await fetch(`${baseUrl}${missingPath}`);
      expect(res.status, missingPath).toBe(404);
      assertSecurityHeaders(res, false);
    }

    const dotHead = await fetch(`${baseUrl}/.secret.json`, { method: "HEAD" });
    expect(dotHead.status).toBe(404);
    expect(await dotHead.text()).toBe("");
    assertSecurityHeaders(dotHead, false);
  });

  it("returns 400 with security headers for traversal, encoded slash/dot, null byte, malformed URI, escaping symlinks (including inside /assets/), and dangling symlinks", async () => {
    const { distDir } = createFixtureDist();
    const baseUrl = await startServer(distDir);

    for (const badPath of [
      "http://evil.example/healthz",
      "/..%2Fsecret.txt",
      "/assets/..%2F..%2Fsecret.txt",
      "/assets%2Fapp.js",
      "/%2e/favicon.svg",
      "/./index.html",
      "/assets/..%2Findex.html",
      "/%2fhealthz",
      "/../secret.txt",
      "/%2e%2e/secret.txt",
      "/%5Csecret.txt",
      "/index.html%00.png",
      "/%E0%A4%A",
      "/evil-link.txt",
      "/evil-dir/secret.txt",
      "/prefix-escape.txt",
      "/dangling.txt",
      "/assets/evil-asset.js",
      "/assets/evil-asset-dir/secret.txt",
      "/assets/dangling.js",
    ]) {
      const res = await sendRawRequest(baseUrl, badPath);
      expect(res.status, badPath).toBe(400);
      expect(res.headers["content-security-policy"], badPath).toBe(BASE_CSP);
      expect(res.headers["x-content-type-options"], badPath).toBe("nosniff");
      expect(res.headers["strict-transport-security"], badPath).toBeUndefined();
    }
  });

  it("preserves HEAD empty-body parity on static assets and error responses, keeps no-cache on index symlinks, handles query strings, and supports null staticDir", async () => {
    const { distDir } = createFixtureDist();
    const baseUrl = await startServer(distDir, {
      APP_BASE_URL: "javascript:alert(1)",
      K_SERVICE: "",
    });

    const cfgFallback = await fetch(`${baseUrl}/app-config.js?v=1`);
    expect(cfgFallback.status).toBe(200);
    assertSecurityHeaders(cfgFallback, false);
    const sandbox: { window: Record<string, unknown> } = { window: {} };
    vm.runInNewContext(await cfgFallback.text(), sandbox);
    expect(sandbox.window.__FF_MARKETING_CONFIG__).toEqual({
      appBaseUrl: "https://app.fantasyfitness.club",
      demoBaseUrl: "https://demo.fantasyfitness.club",
      iosAppUrl: null,
      androidAppUrl: null,
    });

    const healthQuery = await fetch(`${baseUrl}/healthz?v=1`);
    expect(healthQuery.status).toBe(200);
    assertSecurityHeaders(healthQuery, false);

    const indexAlias = await fetch(`${baseUrl}/index-alias.html`);
    expect(indexAlias.status).toBe(200);
    expect(indexAlias.headers.get("cache-control")).toBe("no-cache");

    for (const path of ["/assets/app.js", "/assets/font.woff2", "/favicon.svg"]) {
      const getRes = await fetch(`${baseUrl}${path}`);
      const getBody = await getRes.text();
      const headRes = await fetch(`${baseUrl}${path}`, { method: "HEAD" });
      expect(headRes.status, path).toBe(200);
      expect(headRes.headers.get("content-length"), path).toBe(String(Buffer.byteLength(getBody)));
      expect(await headRes.text(), path).toBe("");
      assertSecurityHeaders(headRes, false);
    }

    for (const [path, expectedStatus] of [
      ["/nope", 404],
      ["/..%2Fsecret.txt", 400],
    ] as const) {
      const headRes = await sendRawRequest(baseUrl, path, "HEAD");
      expect(headRes.status, `HEAD ${path}`).toBe(expectedStatus);
      expect(headRes.body, `HEAD ${path}`).toBe("");
      expect(headRes.headers["content-security-policy"], `HEAD ${path}`).toBe(BASE_CSP);
    }

    const noStaticBaseUrl = await startServer(null);
    expect((await fetch(`${noStaticBaseUrl}/healthz`)).status).toBe(200);
    expect((await fetch(`${noStaticBaseUrl}/app-config.js`)).status).toBe(200);
    expect((await fetch(`${noStaticBaseUrl}/`)).status).toBe(404);
  });

  it("fails fast when executed as CLI without dist/index.html", () => {
    const isolatedDir = mkdtempSync(join(tmpdir(), "ff-marketing-nodist-"));
    tempDirs.push(isolatedDir);
    copyFileSync(resolve(import.meta.dirname, "../server.mjs"), join(isolatedDir, "server.mjs"));

    let caughtStderr = "";
    let threw = false;
    try {
      execFileSync(process.execPath, [join(isolatedDir, "server.mjs")], {
        stdio: "pipe",
        timeout: 5000,
        env: { ...process.env, PORT: "41999" },
      });
    } catch (err) {
      threw = true;
      caughtStderr =
        err && typeof err === "object" && "stderr" in err ? String(err.stderr) : String(err);
    }
    expect(threw).toBe(true);
    expect(caughtStderr).toMatch(/Missing built marketing bundle/);
  });
});
