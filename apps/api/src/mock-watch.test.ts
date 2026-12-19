import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthVerifier } from "./auth.js";
import { InMemoryAppStore } from "./memory-store.js";
import { createAppServer } from "./server.js";

const fakeAuthVerifier: AuthVerifier = {
  async verifyUserToken(idToken: string) {
    return idToken === "tok-alice" ? { uid: "u-alice", email: "alice@example.com" } : null;
  },
};

describe("Mock watch sync (staging/local only)", () => {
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

  async function start(env: Record<string, string>) {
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
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  const post = (baseUrl: string, body: unknown, token = "tok-alice") =>
    fetch(`${baseUrl}/api/dev/mock-watch-sync`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("is a 404 and advertised as off unless ENABLE_MOCK_WATCH=true", async () => {
    const baseUrl = await start({});
    expect((await post(baseUrl, {})).status).toBe(404);

    const cfg = (await (await fetch(`${baseUrl}/api/config/public`)).json()) as {
      features: { mockWatch: boolean };
    };
    expect(cfg.features.mockWatch).toBe(false);

    const status = await fetch(`${baseUrl}/api/me/sync-status`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(((await status.json()) as { verified: boolean }).verified).toBe(false);
  });

  it("when enabled, loads 14 days of watch-provenance data that verifies sync", async () => {
    const baseUrl = await start({ ENABLE_MOCK_WATCH: "true" });

    const cfg = (await (await fetch(`${baseUrl}/api/config/public`)).json()) as {
      features: { mockWatch: boolean };
    };
    expect(cfg.features.mockWatch).toBe(true);

    expect((await post(baseUrl, {}, "tok-nobody")).status).toBe(401);
    expect((await post(baseUrl, { archetype: "wizard" })).status).toBe(400);
    expect((await post(baseUrl, { timeZone: "Not/AZone" })).status).toBe(400);

    const res = await post(baseUrl, { archetype: "runner", timeZone: "America/Los_Angeles" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      mock: boolean;
      snapshotsUpserted: number;
      workoutsUpserted: number;
    };
    expect(body.mock).toBe(true);
    expect(body.snapshotsUpserted).toBe(14);
    expect(body.workoutsUpserted).toBeGreaterThan(0);

    const status = (await (
      await fetch(`${baseUrl}/api/me/sync-status`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { verified: boolean; activeSource: string; watchSnapshotCount: number };
    expect(status.verified).toBe(true);
    expect(status.activeSource).toBe("apple_healthkit");
    expect(status.watchSnapshotCount).toBe(14);

    // Idempotent: re-running does not duplicate rows.
    const again = await post(baseUrl, { archetype: "runner", timeZone: "America/Los_Angeles" });
    expect(again.status).toBe(200);
    const status2 = (await (
      await fetch(`${baseUrl}/api/me/sync-status`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { watchSnapshotCount: number };
    expect(status2.watchSnapshotCount).toBe(14);
  });
});
