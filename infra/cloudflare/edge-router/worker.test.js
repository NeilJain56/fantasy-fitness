import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./worker.js";

const env = { EDGE_SHARED_SECRET: "edge-secret" };

function mockUpstream() {
  const calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init) => {
      calls.push({ url, init });
      return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("edge router worker", () => {
  it("404s unknown hosts without calling upstream", async () => {
    const calls = mockUpstream();
    const res = await worker.fetch(new Request("https://evil.example/api/health"), env);
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("redirects www to the apex", async () => {
    mockUpstream();
    const res = await worker.fetch(new Request("https://www.playscrimmage.com/a?b=1"), env);
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://playscrimmage.com/a?b=1");
  });

  it("replaces a client-supplied x-edge-auth and x-forwarded-for", async () => {
    const calls = mockUpstream();
    const res = await worker.fetch(
      new Request("https://api.playscrimmage.com/api/health?x=1", {
        headers: {
          "x-edge-auth": "forged",
          "x-forwarded-for": "6.6.6.6",
          "cf-connecting-ip": "203.0.113.7",
        },
      }),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBeNull();
    const { url, init } = calls[0];
    expect(url).toBe("https://fantasy-fitness-wa6mawrkpa-ue.a.run.app/api/health?x=1");
    expect(init.headers.get("x-edge-auth")).toBe("edge-secret");
    expect(init.headers.get("x-forwarded-for")).toBe("203.0.113.7");
    expect(init.headers.get("cf-connecting-ip")).toBe("203.0.113.7");
    expect(init.headers.get("x-forwarded-host")).toBe("api.playscrimmage.com");
    expect(init.redirect).toBe("manual");
  });

  it("never forwards a client x-edge-auth when the secret is unset", async () => {
    const calls = mockUpstream();
    await worker.fetch(
      new Request("https://app.playscrimmage.com/", { headers: { "x-edge-auth": "forged" } }),
      {},
    );
    expect(calls[0].init.headers.has("x-edge-auth")).toBe(false);
    expect(calls[0].init.headers.has("x-forwarded-for")).toBe(false);
  });

  it("routes staging to the staging service and marks it noindex", async () => {
    const calls = mockUpstream();
    const res = await worker.fetch(new Request("https://app.fantasyfitness.club/"), env);
    expect(calls[0].url).toBe("https://fantasy-fitness-staging-wa6mawrkpa-ue.a.run.app/");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});
