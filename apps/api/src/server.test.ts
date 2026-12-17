import type { AddressInfo } from "node:net";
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

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (srv) =>
          new Promise<void>((resolveClose) => {
            srv.close(() => resolveClose());
          }),
      ),
    );
  });

  async function startEphemeral(): Promise<string> {
    const server = createAppServer();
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
});
