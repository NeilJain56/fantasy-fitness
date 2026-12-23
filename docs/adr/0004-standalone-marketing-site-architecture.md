# ADR-0004: Standalone Zero-Runtime-Dependency Marketing Site (`apps/marketing/`)

> **Update (2026-12-22):** The marketing build (`apps/marketing/dist`) is now served by the main API service on the apex `playscrimmage.com` (staging: `fantasyfitness.club`), behind the Cloudflare edge router. The separate `fantasy-fitness-site` service and the `*.cloud.run` URLs below are historical; the service was deleted and `apps/marketing/server.mjs` removed on 2026-12-23.
>
> **Update (2026-12-20):** The public demo (demo host, demo leagues, client demo engine) was removed in favor of staging; see [`remove-demo.md`](../specs/remove-demo.md). Demo references below are historical.

- **Date:** 2026-12-18
- **Status:** `Accepted`
- **Deciders:** NeilJain56, Stage 1 Think Tank Swarm (`thinker-product`, `thinker-architect`, `thinker-devil`)

## Context

Fantasy Fitness needs a clear, public, non-AI-looking marketing front-site that explains the weekly league concept, scoring rules, Ally Flex hook, privacy posture, and wearable compatibility before sending visitors to the live application (`https://fantasy-fitness.cloud.run`). The owner requested:

1. Deploy the marketing site **separately** from the live app service (`fantasy-fitness`).
2. Keep it in the **same monorepo** under its own folder sharing the Broadcast Design System ([`docs/DESIGN.md`](../DESIGN.md)).
3. Keep `https://fantasy-fitness.cloud.run` on the live app and map a new free `.cloud.run` URL (`join-fantasy-fitness.cloud.run`, fallback `get-fantasy-fitness.cloud.run`) to the marketing site.
4. Provide three click-through exits into the live app: **Start a League** (`/?tab=leagues`), **Try Live Demo** (`/?tab=matchup`), and an **Enter Invite Code** jumper (`/?join=<code>`).

## Decision

1. **Workspace Location (`apps/marketing/`):** Add `apps/marketing` to root `package.json` `"workspaces"`, root `typecheck`, root `build`, and Vitest auto-discovery (`apps/*/src/**/*.test.ts`). Keep `biome.json` covering `apps/marketing/src/**` and `server.mjs`.
2. **Zero Runtime NPM Dependencies (`devDependencies` only):** Place all build/UI/font dependencies (`@fantasy-fitness/scoring-engine`, `react`, `react-dom`, `@fontsource/barlow-condensed`, `@fontsource/inter`, `lucide-react`, `vite`, `@vitejs/plugin-react`, `@types/react*`) under `devDependencies` and omit `dependencies`. Ship a pure Node 22 ESM static server (`apps/marketing/server.mjs`) using only `node:http`, `node:fs`, `node:path`, and `node:url`.
3. **Build-Time Scoring Reuse:** Import real scoring rules and presets from `@fantasy-fitness/scoring-engine` at Vite build time so the interactive weekly calculator and scoring reference table can never drift from live league math.
4. **Runtime App URL Injection (`/app-config.js`):** Serve a dynamic, non-cached `/app-config.js` setting `window.__FF_MARKETING_CONFIG__ = Object.freeze({ appBaseUrl: "..." })` validated from `process.env.APP_BASE_URL` (strict `https:` origin in Cloud Run, `http:` allowed only when `K_SERVICE` is unset; default `https://fantasy-fitness.cloud.run`). Do **not** call `apps/api` cross-origin (`CORS` stays closed to marketing traffic); all click-throughs are plain top-level navigations.
5. **Two-Way `.gcloudignore` Isolation & Hardened Static Serving:**
   - Root `.gcloudignore` ignores `apps/marketing/`.
   - `apps/marketing/.gcloudignore` uses an explicit allowlist (`*`, `!package.json`, `!server.mjs`, `!dist/`, `!dist/**`, excluding `dist/**/*.map` and `**/*.test.*`).
   - `server.mjs` enforces strict CSP (`default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; ...`, with `upgrade-insecure-requests` and `Strict-Transport-Security` gated on `K_SERVICE`), `assetsInlineLimit: 0` + `sourcemap: false`, `405` on non-`GET`/`HEAD`, `HEAD` empty-body parity, `realpathSync` + `lstatSync` symlink/traversal confinement, and strict `404` (no blind SPA fallback).
6. **App Deep-Link Support (`?tab=`):** Add strict allowlisted `extractTabFromSearch` in `apps/web/src/lib/mvp-helpers.ts` and initialize both `activeTab` and `lastFocusedTabRef` from it in `apps/web/src/App.tsx`, without interfering with `?join=<code>`.

## Alternatives Considered

1. **Serve marketing page inside `apps/api` / `apps/web`:** Rejected because the owner explicitly requested a separate deployment (`fantasy-fitness-site`) with independent rollout and zero blast radius on live leagues.
2. **Separate Git repository:** Rejected because it would sever build-time imports of `@fantasy-fitness/scoring-engine`, fragment `docs/DESIGN.md` governance, and split CI/review workflows.
3. **Copy runtime `node_modules` (Express/Fastify) into Cloud Run deploy:** Rejected because pure Node 22 `node:http` eliminates runtime dependency bloat, CVE surface, and Starter Tier `--no-build` workspace symlink risks.

## Consequences

- **Positive:** Tiny Cloud Run upload (`package.json`, `server.mjs`, `dist/`), zero runtime CVEs, zero CORS expansion on `apps/api`, live scoring fidelity via `@fantasy-fitness/scoring-engine`, and independent deployments (`fantasy-fitness` vs. `fantasy-fitness-site`).
- **Trade-offs / Risks:** `apps/marketing/dist` must be built before running `gcloud alpha run deploy --source apps/marketing`; mitigated by `server.mjs` failing fast when `dist/index.html` is absent. Strict `style-src 'self'` requires zero React `style={{ ... }}` props.
- **Follow-up Actions:** Updated `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/specs/marketing-frontsite.md`, `docs/specs/README.md`, and `docs/adr/README.md`.
