/**
 * Canonical public hosts for the site, app, and API.
 *
 * Prod runs on playscrimmage.com and staging on fantasyfitness.club, with the
 * same layout on both: apex (site/legal pages), `www.` (301 to apex), `app.`
 * (web app), and `api.` (API landing). The domain is chosen per deployment via
 * the `CANONICAL_SITE_DOMAIN` env var and defaults to the prod domain.
 */

export const DEFAULT_CANONICAL_SITE_DOMAIN = "playscrimmage.com";

/**
 * Support mailbox. Always the prod domain, even on staging, so nobody is
 * pointed at an unmonitored staging inbox.
 */
export const SUPPORT_EMAIL = "support@playscrimmage.com";

export interface CanonicalHosts {
  /** Apex host, e.g. "playscrimmage.com". */
  site: string;
  /** "www." host that redirects to the apex. */
  www: string;
  /** Web app host, e.g. "app.playscrimmage.com". */
  app: string;
  /** API host, e.g. "api.playscrimmage.com". */
  api: string;
  /** "https://" + site */
  siteOrigin: string;
  /** "https://" + app */
  appOrigin: string;
}

const HOSTNAME_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Returns the normalized domain when `raw` is a plain hostname (no scheme,
 * port, path, or wildcard; at least two labels), else null.
 */
export function normalizeCanonicalSiteDomain(raw: string | undefined): string | null {
  if (typeof raw !== "string") return null;
  const candidate = raw.trim().toLowerCase().replace(/\.$/, "");
  if (candidate.length === 0 || candidate.length > 253) return null;
  const labels = candidate.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((label) => HOSTNAME_LABEL.test(label))) return null;
  // The TLD must not be all digits (rules out bare IPv4 addresses).
  if (/^\d+$/.test(labels[labels.length - 1] ?? "")) return null;
  return candidate;
}

export function resolveCanonicalSiteDomain(env: NodeJS.ProcessEnv): string {
  return normalizeCanonicalSiteDomain(env.CANONICAL_SITE_DOMAIN) ?? DEFAULT_CANONICAL_SITE_DOMAIN;
}

export function canonicalHostsForDomain(domain: string): CanonicalHosts {
  return {
    site: domain,
    www: `www.${domain}`,
    app: `app.${domain}`,
    api: `api.${domain}`,
    siteOrigin: `https://${domain}`,
    appOrigin: `https://app.${domain}`,
  };
}

export function resolveCanonicalHosts(env: NodeJS.ProcessEnv): CanonicalHosts {
  return canonicalHostsForDomain(resolveCanonicalSiteDomain(env));
}

/** Default (prod) hosts, used when no environment is supplied. */
export const DEFAULT_CANONICAL_HOSTS: CanonicalHosts = canonicalHostsForDomain(
  DEFAULT_CANONICAL_SITE_DOMAIN,
);
