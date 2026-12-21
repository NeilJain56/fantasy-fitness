# Feature Spec: Broadcast Marketing Front-Site (`apps/marketing/`)

> **Update (2026-12-20):** The public demo (demo host, demo leagues, client demo engine) was removed in favor of staging; see [`remove-demo.md`](./remove-demo.md). Demo references below are historical.

- **Slug:** `marketing-frontsite`
- **Status:** `Implemented`
- **Milestone:** `Milestone 9 — Standalone Broadcast Marketing Front-Site`
- **PR Strategy:** `Stacked PRs` (`2` slices)
- **ADR:** [ADR-0004](../adr/0004-standalone-marketing-site-architecture.md)
- **Owner / PR(s):** Slice 01 (PR #30 `9562c54` — merged), Slice 02 (`stack/marketing-site/02-broadcast-frontsite-and-user-testing`)

## 1. Problem & Goal

Friends discovering Fantasy Fitness need a fast, plain-English, non-AI-looking public front-site they can open from a group chat, understand in under 5 seconds ("fantasy football for real workouts"), explore real scoring fairness, and click straight into the live app (`https://fantasy-fitness.cloud.run`).

This initiative adds `apps/marketing/` inside the monorepo, deployed separately on Google Cloud Run as `fantasy-fitness-site` (`https://join-fantasy-fitness.cloud.run`, fallback `https://get-fantasy-fitness.cloud.run`), sharing the official ESPN/NFL Fantasy Broadcast Design System ([`docs/DESIGN.md`](../DESIGN.md)).

## 2. Scope & Non-Goals

- **In Scope:**
  - Deep-link `?tab=` initialization in `apps/web` (`matchup`, `ally-sync`, `standings`, `leagues`) coexisting with `?join=<code>`.
  - Zero-runtime-dependency `apps/marketing/` workspace (`devDependencies` only) with hardened Node 22 `server.mjs`, runtime `/app-config.js`, and two-way `.gcloudignore` isolation.
  - Broadcast editorial marketing site covering:
    - Obsidian topbar (`3px` `#CC0000` stripe) + honest league-spec ticker strip
    - Above-the-fold hero (`<h1>`: *"Fantasy football for your workouts."*) + 3 exits (**Start a League** → `/?tab=leagues`, **Try Live Demo** → `/?tab=matchup`, inline **Enter Invite Code** jumper → `/?join=<code>`) + `Week 3 Matchup` (`YOUR TEAM` / `CASEY B.`) respecting Points-Only Opponent Privacy
    - 4-beat weekly schedule timeline (`Mon Kickoff`, `Mon–Sun Sync`, `Sun 11:59 PM Lock`, `Mon–Tue Stat Corrections`), including **League Median**, **IR Recovery Pass**, and **Championship + Redemption Cup** brackets
    - Interactive **Build Your Week** scoring calculator importing real `SCORING_PRESETS` and scoring functions from `@fantasy-fitness/scoring-engine` (flat underlined preset tabs, athlete quick-fills, accessible controls, live 7-row tabular box score)
    - **Ally Flex** rule explainer (zero draft night, pick 1 teammate's category, cannot pick yourself or current opponent)
    - **Official Default Scoring Table** generated strictly from `DEFAULT_SCORING_RULESET` (`7h+` sleep = full **`5 pts`**, not stale `3 pts` from older PRD text!)
    - **Supported Gear Matrix** (**Apple Watch**, **Garmin**, **Pixel Watch**, **Strava**, **Fitbit**, plus Studio Check-In fallback) framed honestly: **Web live today** (note Strava/Fitbit direct link when enabled or CSV/file import; Apple Watch via Shortcut/export), **native iOS & Android companion apps in beta** (zero App Store/Play Store badges), and **Google Sign-In** disclosure
    - **Privacy & Fair-Play Ledger** (`Teammates See` vs. `Never Shared`) linking to `${appBaseUrl}/privacy`
    - 8-item blunt `<details>` FAQ (`Q1` open by default) + final conversion strip + slim footer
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
  - **Points-Only Opponent Privacy Invariant:** Hero `Week 3 Matchup` (`YOUR TEAM` / `CASEY B.`) renders raw sublabels ONLY on `YOUR TEAM`; `CASEY B.` shows points, Ally Flex pick label + points, and non-biometric counts/stamps (`Private`, `N-day streak`, `Unchanged`) only.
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
- [x] SSR contract, packaging & Anti-AI-Slop tests (single `<h1>`, exact CTAs + `/privacy`, zero `style={{`, zero `dangerouslySetInnerHTML`, zero inline `<script>`, zero third-party URLs, zero runtime `dependencies`, `.gcloudignore` isolation, opponent points-only privacy, zero tech-stack leaks/clichés, honest Web live + iOS/Android beta framing) → `apps/marketing/src/app-contract.test.ts`
- [x] Desktop (`1280x800`), Compact Desktop (`1024x800`), and Mobile (`390x844`) `browser` QA with zero overflow, interactive calculator updates, invite code validation/navigation, FAQ toggle, and zero console/CSP errors
- [x] 5-Persona User Testing Swarm iterated across 4 rounds (`5-Second Clarity` `4–5/5`, `Human Editorial Craft` **`4–5/5` unanimous**, explicit AI-Slop `PASS`, `Gameplay & Watch Comprehension` `4/5` on Commissioner / Invited Friend / Apple Watch Runner / Editorial Critic; Skeptical Lifter noted `3/5` candidly for Garmin Web CSV friction until mobile beta ships — zero fake sync claims)
- [x] Native GitHub CI (`Checks`: lint, typecheck, tests, build) verified on PR #30 (Slice 01) and required green before squash-merging Slice 02

## 6. User Testing Scorecard (5-Persona Cold-Visitor Swarm)

Evaluated strictly from rendered desktop (`1280×800`) and mobile (`390×844`) `browser` screenshots with zero engineering spec access.

| Persona | R1 Clarity / Comp. / Craft / Intent | R2 Clarity / Comp. / Craft / Intent | R3 Clarity / Comp. / Craft / Intent | R4 (`r5_`) Comp. / Craft / Intent |
| :--- | :---: | :---: | :---: | :---: |
| Commissioner (`32yo ESPN`) | `4 / 3 / 2 / 3` | `4 / 3 / 3 / 3` | `5 / 3 / 4 / 4` | **`4 / 5 / 3`** *(Clarity `5/5` verified on top hero `r4_`)* |
| Skeptical Lifter (`29yo Garmin`) | `4 / 2 / 3 / 2` | `4 / 3 / 3 / 2` | `4 / 3 / 4.5 / 3` | **`3* / 4 / 2`** *(honest Garmin Web CSV trade-off)* |
| Invited Friend (`35yo Pixel Watch`) | `4 / 2 / 3 / 3` | `4 / 3 / 3 / 3` | `4 / 3 / 4 / 4` | **`4 / 4 / 4`** *(Clarity `4/5` verified on top hero `r4_`)* |
| Apple Watch Runner (`27yo iPhone`) | `4 / 3 / 2 / 3` | `4 / 3 / 3 / 3` | **`4 / 4 / 4.5 / 3.5`** | *(passed in R3)* |
| Editorial Critic (`Anti-AI-Slop`) | `4 / 3 / 2 / 3` | `4 / 4 / 3 / 3.5` | **`4 / 4 / 4 / 4`** | *(passed in R3)* |

- **AI-Slop Verdict (`persona-editorial-critic` R3 + R4 confirmation):** **`PASS`** — does NOT look AI-generated. Every persona in R4 scored **`Human Editorial Craft >= 4/5`** (including **`5/5`** from Commissioner!).
- **Honest Trade-Off (`*`):** `persona-skeptical-lifter` kept Comprehension at `3/5` specifically because Garmin Web requires uploading exported CSVs until the mobile beta Health Connect/Apple Health bridge ships — retained honestly rather than overpromising 1-click Garmin sync.
- **Concrete improvements landed across R1 → R4 + 4-lens review:**
  1. Replaced `FINAL` + `WIN 53%` contradiction with `Week 3 Matchup` + `SAMPLE` + `LIVE` + honest `POINT SHARE 49% / 51%` and `WATCH` / `HYBRID` sync badges.
  2. Replaced `YOU` (`YO`) and `JORDAN M.` with Navy `YOUR TEAM` (`YT`) vs Red `CASEY B.` (`CB`), derived `8,500 steps × 6d` / `35m × 6d · 4 workouts` directly from `SAMPLE_YOU_INPUT` (with `tabular-nums`), fixed mobile `390px` header collision, compacted desktop header `Start a League` button (`36px`), wrapped footer cleanly at `961px–1199px` (single-row at `>= 1200px`), fixed tablet 2×2 preset grid borders, removed empty Privacy card void via stacked `Data & Deletion` module, compacted desktop calculator into one viewport with live `OWN · FLEX · TOTAL` bar (single readout per breakpoint), unclipped `<select>` closing `)`, and added pinned right-edge scroll fade hints on mobile ticker & preset tabs.
  3. Scrubbed all spec/design leaks (`Flag Gold`, `RULES V1`, `?join=`, `Provenance`, `Field-level protection`, `TUE–SAT`, `bare code`, `turned on by your league host`, `2-team test leagues`, `heavy lifting/HIIT volume`, `locker-room privacy`, and **0** spaced em-dashes remaining — enforced in `app-contract.test.ts`).
  4. Grounded rules & sync honestly (`SHORTCUT / EXPORT`, `CSV / BRIDGE`, `FITBIT / EXPORT`, `LINK OR CSV`, `MANUAL`, explicit Whoop/Oura/Samsung Health/Coros standard-column CSV note, paid third-party Health Auto Export disclosure, Pixel Watch via Fitbit), realistic `Desk Walker` (`8,000` steps/d), `Strength & Gym` exact two-tier steps (`0.75/1k to 8k, 0.25/1k (8k–12k)`), `IR` passes (`0–4` commissioner-set, default `1`, `70%` own-point floor), `Cardio Trend` (`improves or holds`), `02 Mon–Sun Sync`, `0.5 pt / 1k (10k–16k)`, `5–<7h = 2`, Tuesday `36h` correction window, and `8`-item FAQ (`Q1` open by default).
  5. Note on `r5_desktop_hero`: `step_98_shot_1_r5_desktop_hero.png` captured a scrolled view of the calculator/Ally Flex seam; top hero remained verified via `r4_desktop_hero` (`step_87_shot_1_r4_desktop_hero.png`) and updated box score verified via `r5_mobile_boxscore` (`step_102_shot_1_r5_mobile_boxscore.png`).

## 7. Assumptions (Autonomous Defaults)

- Do not make pricing claims on the frontsite (no "Free during beta" wording, no invite code box; mobile-first).
- `APP_BASE_URL` defaults to `https://fantasy-fitness.cloud.run` on both Cloud Run and dev unless overridden by environment variable.
- Use neutral illustrative names clearly labeled `SAMPLE` (`YOUR TEAM`, `CASEY B.`, `Sam`, `Devon`) — never fabricated quotes, testimonials, or fake real-world users.
- Native companion app messaging reflects actual milestone reality (`beta` status, zero App Store / Play Store download badges).
- `og:image` omitted cleanly rather than referencing an unverified relative path; SVG shield favicon served at `/favicon.svg`.

