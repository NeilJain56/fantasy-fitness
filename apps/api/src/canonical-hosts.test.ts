import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_CANONICAL_SITE_DOMAIN,
  normalizeCanonicalSiteDomain,
  resolveCanonicalHosts,
  SUPPORT_EMAIL,
} from "./canonical-hosts.js";
import { SUPPORT_HTML, TERMS_HTML } from "./legal-pages.js";
import {
  CANONICAL_API_HOST,
  CANONICAL_APP_HOST,
  CANONICAL_SITE_HOST,
  CANONICAL_WWW_HOST,
  createAppServer,
} from "./server.js";

describe("canonical hosts", () => {
  it("defaults to playscrimmage.com when CANONICAL_SITE_DOMAIN is unset", () => {
    expect(DEFAULT_CANONICAL_SITE_DOMAIN).toBe("playscrimmage.com");
    expect(resolveCanonicalHosts({})).toEqual({
      site: "playscrimmage.com",
      www: "www.playscrimmage.com",
      app: "app.playscrimmage.com",
      api: "api.playscrimmage.com",
      siteOrigin: "https://playscrimmage.com",
      appOrigin: "https://app.playscrimmage.com",
    });
    expect([
      CANONICAL_SITE_HOST,
      CANONICAL_WWW_HOST,
      CANONICAL_APP_HOST,
      CANONICAL_API_HOST,
    ]).toEqual([
      "playscrimmage.com",
      "www.playscrimmage.com",
      "app.playscrimmage.com",
      "api.playscrimmage.com",
    ]);
  });

  it("derives www/app/api hosts from CANONICAL_SITE_DOMAIN", () => {
    const hosts = resolveCanonicalHosts({ CANONICAL_SITE_DOMAIN: " FantasyFitness.Club " });
    expect(hosts.site).toBe("fantasyfitness.club");
    expect(hosts.www).toBe("www.fantasyfitness.club");
    expect(hosts.app).toBe("app.fantasyfitness.club");
    expect(hosts.api).toBe("api.fantasyfitness.club");
    expect(hosts.appOrigin).toBe("https://app.fantasyfitness.club");
  });

  it.each([
    "",
    "   ",
    "localhost",
    "https://fantasyfitness.club",
    "fantasyfitness.club/path",
    "fantasyfitness.club:8080",
    "*.fantasyfitness.club",
    "-bad.example.com",
    "bad_.example.com",
    "127.0.0.1",
    "evil.com, fantasyfitness.club",
  ])("rejects invalid CANONICAL_SITE_DOMAIN=%j and falls back to the default", (raw) => {
    expect(normalizeCanonicalSiteDomain(raw)).toBeNull();
    expect(resolveCanonicalHosts({ CANONICAL_SITE_DOMAIN: raw }).site).toBe("playscrimmage.com");
  });

  it("always uses the prod support mailbox", () => {
    expect(SUPPORT_EMAIL).toBe("support@playscrimmage.com");
  });
});

describe("host routing per CANONICAL_SITE_DOMAIN", () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    await Promise.all(
      servers
        .splice(0)
        .map((srv) => new Promise<void>((resolveClose) => srv.close(() => resolveClose()))),
    );
  });

  async function start(env: NodeJS.ProcessEnv) {
    const server = createAppServer({ env: { K_SERVICE: "fantasy-fitness", ...env } });
    servers.push(server);
    await new Promise<void>((resolveListen) =>
      server.listen(0, "127.0.0.1", () => resolveListen()),
    );
    const { port } = server.address() as AddressInfo;
    return (
      path: string,
      headers: Record<string, string>,
    ): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> =>
      new Promise((resolveReq, rejectReq) => {
        const req = http.request(
          { hostname: "127.0.0.1", port, path, method: "GET", headers },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () =>
              resolveReq({
                status: res.statusCode ?? 0,
                headers: res.headers,
                body: Buffer.concat(chunks).toString("utf8"),
              }),
            );
          },
        );
        req.on("error", rejectReq);
        req.end();
      });
  }

  it("uses playscrimmage.com when no env is set", async () => {
    const request = await start({});

    const www = await request("/privacy?x=1", { "x-forwarded-host": "www.playscrimmage.com" });
    expect(www.status).toBe(301);
    expect(www.headers.location).toBe("https://playscrimmage.com/privacy?x=1");

    const join = await request("/?join=ABCD-1234", { "x-forwarded-host": "playscrimmage.com" });
    expect(join.status).toBe(302);
    expect(join.headers.location).toBe("https://app.playscrimmage.com/?join=ABCD-1234");

    const api = await request("/", { "x-forwarded-host": "api.playscrimmage.com" });
    expect(JSON.parse(api.body)).toMatchObject({
      appUrl: "https://app.playscrimmage.com",
      siteUrl: "https://playscrimmage.com",
    });

    // The staging domain is not routed as canonical in prod
    const stagingWww = await request("/", { "x-forwarded-host": "www.fantasyfitness.club" });
    expect(stagingWww.status).not.toBe(301);

    const cors = await request("/api/health", { origin: "https://app.playscrimmage.com" });
    expect(cors.headers["access-control-allow-origin"]).toBe("https://app.playscrimmage.com");
    const stagingCors = await request("/api/health", { origin: "https://app.fantasyfitness.club" });
    expect(stagingCors.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("serves robots.txt (indexable only on the prod site) and security.txt", async () => {
    const prod = await start({});
    const site = await prod("/robots.txt", { "x-forwarded-host": "playscrimmage.com" });
    expect(site.status).toBe(200);
    expect(site.body).toContain("Allow: /");
    for (const host of ["app.playscrimmage.com", "api.playscrimmage.com"]) {
      const res = await prod("/robots.txt", { "x-forwarded-host": host });
      expect(res.body).toContain("Disallow: /");
    }
    const security = await prod("/.well-known/security.txt", {
      "x-forwarded-host": "playscrimmage.com",
    });
    expect(security.status).toBe(200);
    expect(security.headers["content-type"]).toContain("text/plain");
    expect(security.body).toContain("Contact: mailto:support@playscrimmage.com");
    expect(security.body).toMatch(/Expires: \d{4}-\d{2}-\d{2}T/);

    const staging = await start({ CANONICAL_SITE_DOMAIN: "fantasyfitness.club" });
    const stagingSite = await staging("/robots.txt", { "x-forwarded-host": "fantasyfitness.club" });
    expect(stagingSite.body).toContain("Disallow: /");
  });

  it("uses fantasyfitness.club for redirects, links, and CORS when configured", async () => {
    const request = await start({ CANONICAL_SITE_DOMAIN: "fantasyfitness.club" });

    const www = await request("/terms", { "x-forwarded-host": "www.fantasyfitness.club" });
    expect(www.status).toBe(301);
    expect(www.headers.location).toBe("https://fantasyfitness.club/terms");

    const join = await request("/?join=ABCD-1234", { "x-forwarded-host": "fantasyfitness.club" });
    expect(join.status).toBe(302);
    expect(join.headers.location).toBe("https://app.fantasyfitness.club/?join=ABCD-1234");

    const api = await request("/", { "x-forwarded-host": "api.fantasyfitness.club" });
    expect(api.status).toBe(200);
    expect(JSON.parse(api.body)).toMatchObject({
      appUrl: "https://app.fantasyfitness.club",
      siteUrl: "https://fantasyfitness.club",
    });

    const config = await request("/api/config/public", {
      "x-forwarded-host": "app.fantasyfitness.club",
    });
    expect(JSON.parse(config.body).urls).toEqual({
      appUrl: "https://app.fantasyfitness.club",
      siteUrl: "https://fantasyfitness.club",
    });

    for (const page of ["/privacy", "/terms", "/support"]) {
      const res = await request(page, { "x-forwarded-host": "fantasyfitness.club" });
      expect(res.status).toBe(200);
      expect(res.body).toContain('href="https://app.fantasyfitness.club');
      expect(res.body).not.toContain("playscrimmage.com/");
      expect(res.body).not.toContain('href="https://playscrimmage.com');
    }
    const support = await request("/support", { "x-forwarded-host": "fantasyfitness.club" });
    expect(support.body).toContain("mailto:support@playscrimmage.com");
    expect(support.body).not.toContain("support@fantasyfitness.club");

    const cors = await request("/api/health", { origin: "https://app.fantasyfitness.club" });
    expect(cors.headers["access-control-allow-origin"]).toBe("https://app.fantasyfitness.club");
    const prodCors = await request("/api/health", { origin: "https://app.playscrimmage.com" });
    expect(prodCors.headers["access-control-allow-origin"]).toBeUndefined();

    // The prod www host is not redirected by a staging deployment
    const prodWww = await request("/", { "x-forwarded-host": "www.playscrimmage.com" });
    expect(prodWww.status).not.toBe(301);
  });
});

describe("legal pages branding", () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    await Promise.all(
      servers
        .splice(0)
        .map((srv) => new Promise<void>((resolveClose) => srv.close(() => resolveClose()))),
    );
  });

  it("privacy, terms, and support pages say Scrimmage, not Fantasy Fitness", async () => {
    const server = createAppServer({ env: {} });
    servers.push(server);
    await new Promise<void>((resolveListen) =>
      server.listen(0, "127.0.0.1", () => resolveListen()),
    );
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    for (const page of ["/privacy", "/terms", "/support"]) {
      const html = await (await fetch(`${base}${page}`)).text();
      expect(html).toContain("Scrimmage");
      expect(html).not.toMatch(/Fantasy Fitness/i);
      expect(html).toContain('href="https://playscrimmage.com');
      expect(html).not.toContain("fantasyfitness.club");
    }

    const privacy = await (await fetch(`${base}/privacy`)).text();
    expect(privacy).not.toContain("VO2");
    expect(privacy).not.toContain("OAuth");
    // Store-review and state-law essentials stay in the policy.
    for (const required of [
      "mailto:support@playscrimmage.com",
      "Health Connect Permissions policy",
      "Limited Use",
      "My Health My Data",
      "13 and older",
      "Google Cloud and Firebase",
      "Cloudflare",
      "Delete Account",
      "https://playscrimmage.com/support#delete-account",
    ]) {
      expect(privacy).toContain(required);
    }
    // Retired claims that are no longer true.
    expect(privacy).not.toMatch(/exercise minutes/i);
    expect(privacy).not.toContain("never uploaded");

    expect(TERMS_HTML).toContain("Scrimmage");
    expect(SUPPORT_HTML).toContain("support@playscrimmage.com");
  });
});
