# Feature Spec: Broadcast Marketing Front-Site (`apps/marketing/`)

- **Slug:** `marketing-frontsite`
- **Status:** `In Progress`
- **Milestone:** `Milestone 8 — Broadcast Marketing Front-Site`
- **PR Strategy:** `Stacked PRs` (`2` slices)
- **ADR:** [ADR-0004](../adr/0004-standalone-marketing-site-architecture.md)
- **Owner / PR(s):** Slice 01 (`stack/marketing-site/01-deep-links-and-marketing-foundation`), Slice 02 (`stack/marketing-site/02-broadcast-frontsite-and-user-testing`)

## 1. Problem & Goal

Friends discovering Fantasy Fitness need a fast, plain-English, non-AI-looking public front-site they can open from a group chat, understand in under 5 seconds ("fantasy football for real workouts"), explore real scoring fairness, and click straight into the live app (`https://fantasy-fitness.cloud.run`).

This initiative adds `apps/marketing/` inside the monorepo, deployed separately on Google Cloud Run as `fantasy-fitness-site` (`https://join-fantasy-fitness.cloud.run`, fallback `https://get-fantasy-fitness.cloud.run`), sharing the official ESPN/NFL Fantasy Broadcast Design System ([`docs/DESIGN.md`](../DESIGN.md)).

## 2. Scope & Non-Goals

- **In Scope:**
  - Deep-link `?tab=` initialization in `apps/web` (`matchup`, `ally-sync`, `standings`, `leagues`) coexisting with `?join=<code>`.
  - Zero-runtime-dependency `apps/marketing/` workspace (`devDependencies` only) with hardened Node 22 `server.mjs`, runtime `/app-config.js`, and two-way `.gcloudignore` isolation.
  - Broadcast editorial marketing site covering:
    - Obsidian topbar (`3px` `#CC0000` stripe) + honest league-spec ticker strip
    - Above-the-fold hero (`<h1>`: *"Fantasy football for your workouts."*) + 3 exits (**Start a League** → `/?tab=leagues`, **Try Live Demo** → `/?tab=matchup`, inline **Enter Invite Code** jumper → `/?join=<code>`) + `SAMPLE WEEK 3 BOX SCORE` respecting Points-Only Opponent Privacy
    - 4-beat weekly schedule timeline (`Mon Kickoff`, `Tue–Sat Watch Sync`, `Sun 11:59 PM Lock`, `Mon–Tue Stat Corrections`), including **League Median**, **IR Recovery Pass**, and **Championship + Redemption Cup** brackets
    - Interactive **Build Your Week** scoring calculator importing real `SCORING_PRESETS` and scoring functions from `@fantasy-fitness/scoring-engine` (flat underlined preset tabs, athlete quick-fills, accessible controls, live 7-row tabular box score)
    - **Ally Flex** rule explainer (zero draft night, pick 1 teammate's category, cannot pick yourself or current opponent)
    - **Official Default Scoring Table** generated strictly from `DEFAULT_SCORING_RULESET` (`7h+` sleep = full **`5 pts`**, not stale `3 pts` from older PRD text!)
    - **Supported Gear Matrix** (**Apple Watch**, **Garmin**, **Pixel Watch**, **Strava**, **Fitbit**, plus Studio Check-In fallback) framed honestly: **Web live today** (note Strava/Fitbit direct link when enabled or CSV/file import; Apple Watch via Shortcut/export), **native iOS & Android companion apps in beta** (zero App Store/Play Store badges), and **Google Sign-In** disclosure
    - **Privacy & Fair-Play Ledger** (`Teammates See` vs. `Never Shared`) linking to `${appBaseUrl}/privacy`
    - 6-item blunt `<details>` FAQ + final conversion strip + slim footer
    - In-app WebView warning (Instagram/TikTok/Snapchat/LinkedIn/FBAN/FBAV)
  - 5-Persona cold-visitor User Testing Swarm against rendered desktop (`1280x800`) and mobile (`390x844`) `browser` screenshots (`>= 4/5` gate on Clarity, Comprehension, and Human Editorial Craft).
- **Out of Scope:**
  - Fake user counts, fake testimonials, recycled `DEMO_MEMBERS` quotes, or fake live-league tickers
  - Cross-origin API calls from `apps/marketing/` to `apps/api/` (no CORS changes on `apps/api`)
  - Waitlists, newsletters, blogs, pricing commitments, or native App Store / Play Store download badges
  - Modifying `docs/PRD.md` gameplay scope or existing `apps/api` routes

## 3. Behavior, Interfaces & Edge Cases

- **App URL Resolution & Runtime Config (`/app-config.js`):**
  - `server.mjs` reads `process.env.APP_BASE_URL`, validates strictly (`https:` origin always allowed; `http:` allowed only for loopback hostnames when `!env.K_SERVICE`; rejects credentials, wildcards, control chars/whitespace, `javascript:`, and strips path/query/hash by returning `parsed.origin`), defaults to `https://fantasy-fitness.cloud.run`, and JS-escapes `<`, `>`, `/`, `\u2028`, `\u2029`.
  - Browser loads `<script src="/app-config.js"></script>` before Vite's module bundle; client falls back to `https://fantasy-fitness.cloud.run` if global is missing or invalid.
- **Smart Invite Code Parser (`parseInviteCodeInput`):**
  - Accepts raw codes (e.g., `ff_inv_AbC-12_xYz987654` — **case-sensitive**, `-` and `_` preserved!) OR pasted chat messages containing a link (`"Join my league: https://fantasy-fitness.cloud.run/?join=ff_inv_AbC-12_xYz987654!"`).
  - Decodes `&amp;`, strips surrounding quotes/zero-width spaces and trailing punctuation (`. , ! ? ) ] ; : ' "`) **without** stripping `-` or `_`.
  - **Phishing / Open-Redirect Guard:** Never navigates to a pasted URL's origin; extracts only the sanitized code token and builds `${appBaseUrl}/?join=${encodeURIComponent(code)}`.
  - Invalid/empty/multi-word garbage displays inline validation copy without navigating away.
- **Deep-Link `?tab=` in `apps/web`:**
  - `extractTabFromSearch(search)` allows only exact `AppTab` values (`matchup`, `ally-sync`, `standings`, `leagues`), trimmed and lowercased; rejects unknown values and prototype keys (`__proto__`, `constructor`) returning `null`.
  - Coexists cleanly with `?join=<code>` in either order; initializes both `activeTab` and `lastFocusedTabRef` so mount causes no spurious scroll/focus jump.
- **Hardened Static Server (`apps/marketing/server.mjs`):**
  - `GET`/`HEAD /healthz` → `200 {"ok":true,"service":"fantasy-fitness-site"}` (`no-store`).
  - `GET`/`HEAD /app-config.js` → `200 application/javascript; charset=utf-8` (`no-store`).
  - `GET`/`HEAD /` and `/index.html` → `dist/index.html` (`no-cache`).
  - `/assets/*` → `public, max-age=31536000, immutable`; root static assets → `public, max-age=300`.
  - All other paths (`/nope`, `/package.json`, `/server.mjs`, `/.well-known/*`, directories, missing assets) → `404` (no soft-404 SPA fallback).
  - Non-`GET`/`HEAD` methods → `405` with `Allow: GET, HEAD`.
  - Traversal, encoded slash/dot, `\0`, `\\`, malformed URI, and escaping/dangling symlinks → `400`.
  - Strict CSP (`default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; manifest-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'`; append `upgrade-insecure-requests` and `Strict-Transport-Security` only when `Boolean(env.K_SERVICE)`).
  - Zero inline `style={{ ... }}` attributes in JSX and `assetsInlineLimit: 0`, `sourcemap: false` in Vite config.
- **Design & Anti-AI-Slop Rules:**
  - Follows [`docs/DESIGN.md`](../DESIGN.md): `#EDEFF2` canvas, `#121316` obsidian topbar with `3px` `#CC0000` stripe, `#181A1F` dark module bars, `#FFFFFF` `1px solid #D5D9E0` modules, self-hosted `Barlow Condensed` + `Inter` with `tabular-nums`, flat bottom-underlined tabs (never `9999px` pills), WCAG AA `>= 4.5:1`, `>= 44px` mobile touch targets, zero horizontal overflow at `390x844`.
  - **Marketing-page `<h1>` exception:** Topbar wordmark uses `<a>`/`<span>`; the single `<h1>` is the hero editorial headline.
  - **Points-Only Opponent Privacy Invariant:** Hero `SAMPLE WEEK 3 BOX SCORE` renders raw sublabels ONLY on `YOU`; `OPP` shows points, Ally Flex pick label + points, and non-biometric counts/stamps only.
  - **Zero banned tech-stack leaks or AI-slop clichés** (enforced by automated contract test + `reviewer-design` + `persona-editorial-critic`).

## 4. PR Stack Breakdown

| Slice | Branch | Base Branch | Focused Scope | Independent Acceptance Check |
| :--- | :--- | :--- | :--- | :--- |
| `01` | `stack/marketing-site/01-deep-links-and-marketing-foundation` | `main` | `ADR-0004`, this spec, living doc updates, `apps/web` `?tab=` deep-link support, `apps/marketing/` scaffold (zero runtime deps), `marketing-helpers.ts` (invite parser + real scoring calculator), hardened `server.mjs`, `.gcloudignore` isolation, minimal placeholder React shell + fail-if-broken tests | `bun run lint && bun run typecheck && bun run test && bun run build` green; 3-lens review `APPROVE` |
| `02` | `stack/marketing-site/02-broadcast-frontsite-and-user-testing` | `main` (post-Slice 01 merge) | `designer-lead` Phase A blueprint, full Broadcast editorial front-site UI & self-hosted fonts, SSR + Anti-AI-Slop contract tests, desktop/mobile `browser` QA, **5-Persona User Testing Swarm (`>= 4/5` gate)**, Phase B `reviewer-design` + 4-lens Reviewing Swarm, separate Cloud Run deployment & cross-site live verification | All 5 personas `>= 4/5`, `4/4 APPROVE`, CI green, live `join-fantasy-fitness.cloud.run` (or fallback) verified |

## 5. Fail-if-Broken Test Plan & Acceptance Criteria

- [x] `extractTabFromSearch` parses exact valid `AppTab` values, handles case/trim & `?join=` coexistence, rejects unknown/prototype keys → `apps/web/src/lib/mvp-helpers.test.ts`
- [x] `parseInviteCodeInput`, `buildInviteRedeemUrl`, `sanitizeAppBaseUrl`, and `computeInteractiveWeekPreview` (matching real `DEFAULT_SCORING_RULESET` / `SCORING_PRESETS`, including `7h+` sleep = `5 pts`, `base64url` `-`/`_` preservation, chat-snippet extraction, phishing origin stripping, invalid input rejection) → `apps/marketing/src/lib/marketing-helpers.test.ts`
- [x] `server.mjs` ephemeral HTTP tests (`/healthz`, `/app-config.js` escaping/fallback, `GET`/`HEAD` parity, strict CSP + `K_SERVICE`-gated HSTS/upgrade-insecure-requests, `405` on non-`GET`/`HEAD`, `404` on unknown/sensitive paths & missing assets, `400` on traversal/`\0`/`\\`/escaping & dangling symlinks, `.woff2` immutable cache headers) → `apps/marketing/src/server.test.ts`
- [ ] SSR contract, packaging & Anti-AI-Slop tests (single `<h1>`, exact CTAs + `/privacy`, zero `style={{`, zero `dangerouslySetInnerHTML`, zero inline `<script>`, zero third-party URLs, zero runtime `dependencies`, `.gcloudignore` isolation, opponent points-only privacy, zero tech-stack leaks/clichés, honest Web live + iOS/Android beta framing) → `apps/marketing/src/app-contract.test.ts`
- [ ] Desktop (`1280x800`) and Mobile (`390x844`) `browser` QA with zero overflow, interactive calculator updates, invite code validation/navigation, FAQ toggle, and zero console/CSP errors
- [ ] 5-Persona User Testing Swarm achieves `>= 4/5` on `5-Second Clarity`, `Gameplay & Watch Comprehension`, and `Human Editorial Craft` across all 5 personas
- [ ] Native GitHub CI (`Checks`: lint, typecheck, tests, build) passes cleanly on both PRs

## 6. User Testing Scorecard (Populated in Slice 02)

*Pending Slice 02 rendered desktop/mobile screenshot evaluation.*

## 7. Assumptions (Autonomous Defaults)

- Do not make pricing guarantees beyond saying leagues are invite-only and run in the browser (no credit card prompt or fake "free forever" claims).
- `APP_BASE_URL` defaults to `https://fantasy-fitness.cloud.run` on both Cloud Run and dev unless overridden by environment variable.
- Use neutral illustrative names clearly labeled `SAMPLE WEEK 3 BOX SCORE` (never fabricated quotes or testimonials, never asserting fake real-world users).
- Native companion app messaging reflects actual milestone reality (`beta` status, zero App Store / Play Store download badges).
- `og:image` uses an absolute `https://` URL pointing to a static broadcast card or omitted/clean SVG favicon — if generating a raster PNG OG card, verify `200 image/png` on the live domain.
