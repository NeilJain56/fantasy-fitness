import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createAppServer } from "./server.js";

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

  it("responds with ok health payload on GET /healthz", async () => {
    const baseUrl = await startEphemeral();
    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      service: "fantasy-fitness-api",
      rulesetVersion: 1,
    });
  });

  it("returns 404 JSON for unknown routes", async () => {
    const baseUrl = await startEphemeral();
    const res = await fetch(`${baseUrl}/does-not-exist`);
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: "Not Found" });
  });
});
