// Edge router for Scrimmage (playscrimmage.com, production) and fantasyfitness.club (staging).
// Proxies every host of each site to its Cloud Run service, redirects www. to the apex, and marks
// staging noindex. Deployed as the `fantasy-fitness-edge-router` Worker (see wrangler.jsonc).
//
// Secrets: EDGE_SHARED_SECRET (`wrangler secret put EDGE_SHARED_SECRET`), sent upstream as
// `x-edge-auth` so the API can tell requests that came through this Worker.

export const ROUTES = {
  "playscrimmage.com": {
    upstream: "https://fantasy-fitness-wa6mawrkpa-ue.a.run.app",
    noindex: false,
  },
  "fantasyfitness.club": {
    upstream: "https://fantasy-fitness-staging-wa6mawrkpa-ue.a.run.app",
    noindex: true,
  },
};

export function siteFor(hostname) {
  for (const site of Object.keys(ROUTES)) {
    if (hostname === site || hostname.endsWith(`.${site}`)) return site;
  }
  return null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const hostname = url.hostname.toLowerCase();
    const site = siteFor(hostname);
    if (!site) return new Response("Not found", { status: 404 });
    const route = ROUTES[site];

    if (hostname === `www.${site}`) {
      return new Response(null, {
        status: 301,
        headers: {
          location: `https://${site}${url.pathname}${url.search}`,
          "cache-control": "public, max-age=3600",
        },
      });
    }

    const upstreamUrl = new URL(url.pathname + url.search, route.upstream);
    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.set("x-forwarded-host", hostname);
    headers.set("x-forwarded-proto", "https");

    // Never trust a client-supplied edge secret; only this Worker sets it.
    headers.delete("x-edge-auth");
    if (env?.EDGE_SHARED_SECRET) headers.set("x-edge-auth", env.EDGE_SHARED_SECRET);

    // The client IP as Cloudflare saw it. A client-supplied x-forwarded-for is replaced, not
    // appended to, so it cannot be spoofed; cf-connecting-ip passes through unchanged.
    const clientIp = request.headers.get("cf-connecting-ip");
    if (clientIp) headers.set("x-forwarded-for", clientIp);
    else headers.delete("x-forwarded-for");

    const init = { method: request.method, headers, redirect: "manual" };
    if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;

    const upstream = await fetch(upstreamUrl.toString(), init);
    if (!route.noindex) return upstream;

    const response = new Response(upstream.body, upstream);
    response.headers.set("x-robots-tag", "noindex, nofollow");
    return response;
  },
};
