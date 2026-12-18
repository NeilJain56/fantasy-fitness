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
  });
});
