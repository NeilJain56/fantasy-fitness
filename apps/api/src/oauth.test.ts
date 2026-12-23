import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthVerifier } from "./auth.js";
import { InMemoryAppStore } from "./memory-store.js";
import { createAppServer } from "./server.js";

const fakeAuthVerifier: AuthVerifier = {
  async verifyUserToken(idToken: string) {
    return idToken === "tok-alice" ? { uid: "u-alice" } : null;
  },
};

describe("Retired Wearable OAuth API", () => {
  const servers: ReturnType<typeof createAppServer>[] = [];

  afterEach(async () => {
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

  async function startServer(env: NodeJS.ProcessEnv = {}) {
    const server = createAppServer({
      store: new InMemoryAppStore(),
      authVerifier: fakeAuthVerifier,
      now: () => new Date("2026-04-08T14:00:00.000Z"),
      env,
    });
    servers.push(server);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const addr = server.address() as AddressInfo;
    return `http://127.0.0.1:${addr.port}`;
  }

  it("does not advertise OAuth or shortcuts in /api/config/public even when legacy env vars are present", async () => {
    const baseUrl = await startServer({
      PUBLIC_APPLE_SHORTCUT_URL: "https://www.icloud.com/shortcuts/abc123DEF456",
      STRAVA_CLIENT_ID: "strava-cid",
      FITBIT_CLIENT_ID: "fitbit-cid",
    });
    const cfgRes = await fetch(`${baseUrl}/api/config/public`);
    expect(cfgRes.status).toBe(200);
    const cfg = (await cfgRes.json()) as { features: Record<string, unknown> };
    expect(cfg.features).toMatchObject({ appleWatchShortcuts: false, appleShortcutUrl: null });
    expect(cfg.features).not.toHaveProperty("oauth");
  });

  it("answers every retired OAuth route with 410 OAUTH_PROVIDER_RETIRED, signed in or not", async () => {
    const baseUrl = await startServer();
    const routes: [string, string][] = [
      ["GET", "/api/oauth/connections"],
      ["POST", "/api/oauth/strava/start"],
      ["POST", "/api/oauth/fitbit/exchange"],
      ["POST", "/api/oauth/exchange"],
      ["POST", "/api/oauth/strava/sync"],
      ["DELETE", "/api/oauth/strava"],
    ];
    for (const [method, path] of routes) {
      for (const headers of [{}, { authorization: "Bearer tok-alice" }]) {
        const res = await fetch(`${baseUrl}${path}`, { method, headers });
        expect(res.status, `${method} ${path}`).toBe(410);
        await expect(res.json()).resolves.toMatchObject({ code: "OAUTH_PROVIDER_RETIRED" });
      }
    }
  });
});
