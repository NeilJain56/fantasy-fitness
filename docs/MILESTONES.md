# Scrimmage — Milestones

## Current Focus

- **Active milestone:** Store launch readiness: App Store and Google Play submission (see [`MOBILE_RELEASE_GUIDE.md`](./MOBILE_RELEASE_GUIDE.md)).
- **2026-12-22:** Renamed to **Scrimmage** (PR #63). Production moved to `playscrimmage.com` (apex marketing, `app.`, `api.`); `fantasyfitness.club` is now internal staging. Pre-launch fixes (PR #64), automated backend deploys and mobile releases plus the edge router source (PR #65), and API/web hardening that removed league chat, mute and notification settings (PR #66).
- **2026-12-20:** The public demo sandbox was removed; staging (sample data) and production replace it ([`specs/remove-demo.md`](./specs/remove-demo.md)).
- **Next release, iOS 1.0.1** (submit once 1.0.0 is approved and live; never swap a build into a pending review):
  - [ ] Home Screen widget: a WidgetKit extension showing this week's matchup score and/or today's progress. Data passes from the app through a shared App Group. Pick which to show before building.
  - [x] Over-the-air web updates: self-hosted `@capgo/capacitor-updater` served by our API (PR pending; see [`MOBILE_RELEASE_GUIDE.md`](./MOBILE_RELEASE_GUIDE.md#7-over-the-air-web-updates)). Ships in the 1.0.1 build; turn on `APP_UPDATES_ENABLED` only once 1.0.1 is live.
- Entries below are a historical log: URLs, service names and features in them describe the state at the time.

---

## Milestone 0: Prompt-First Antigravity Dev Lifecycle Harness (`done` — PR #2)

- [x] Repo baseline (`.gitignore`, `README.md`, living `docs/`, `docs/METRICS.md`)
- [x] Prompt-first Antigravity plugin (`.agents/plugins/dev-lifecycle/`)
  - [x] Always-on workflow & guardrails (`rules/AGENTS.md` — `AUTO_MERGE_ON_GREEN`)
  - [x] 5 Team personas (`product-architect`, `dev-engineer`, `qa-tester`, `code-reviewer`, `metrics-analyst`)
  - [x] 7 Workflow skills (`idea-to-pr`, `think-tank`, `dev-and-qa-flow`, `review-swarm`, `cve-patching`, `workflow-retro`, `spec-and-docs`)
- [x] PR template & native GitHub CI + CVE auto-merge (`.github/workflows/ci.yml`)
- [x] Rebased cleanly onto `main` and squash-merged PR #2 (`78a05e7`)

## Milestone 1: PRD, Stack ADR, & Workspace Scaffold (`done` — PR #5)

- [x] Stage 1 Think Tank deliberation + user decisions locked in `docs/PRD.md`
- [x] Record tech stack decision in `docs/adr/0001-tech-stack.md` and update `docs/ARCHITECTURE.md`
- [x] Scaffold TypeScript workspaces (`bun` + Node 22 + Biome + Vitest) with fail-if-broken tests (`f55ef4f`)

## Milestone 2: Core Scoring & Matchup Engine (`done` — PR #12)

- [x] Implement pure `packages/scoring-engine` (Steps, Sleep bell curve, Zone 2, Active Mins, Streak, Cardio Trend, Weekly Ally Flex, TZ/DST weeks, League Median, Stat Corrections, Playoffs) (`70c09af`)

## Milestone 3: Connectors, Private Leagues, Web PWA & Live Cloud Deploy (`done` — PR #13..#16)

- [x] `stack/mvp/03-connectors-ingest`: Apple Shortcuts webhook + Simulator/Manual + idempotent API ingestion (`d09f796`, PR #13)
- [x] `stack/mvp/04-leagues-rules`: Private leagues, invites, versioned rulesets, audited `firestore.rules` (`5/5`, `23e5bf8`, PR #14)
- [x] `stack/mvp/05-web-mvp-deploy`: React/Vite PWA, hardened static SPA serving, and desktop/mobile `browser` E2E QA (`62e1635`, PR #15)
- [x] `chore/cloud-run-gcloudignore` + Live Google Cloud Run (`us-east1`), Firebase Auth Google Sign-In, `fantasy-fitness-db`, and `https://fantasy-fitness.cloud.run` (`d03e486`, PR #16)

## Milestone 4: Broadcast Design Team & Official Fantasy Football UI (`done`)

- [x] Add `design-director` / `design-studio`, `reviewer-design` lens, and living [`docs/DESIGN.md`](./DESIGN.md) (`feat/design-team-and-spec`, PR #17 `e5bd146`)
- [x] Revamp `apps/web/` to authentic ESPN/NFL Fantasy broadcast UI and verify via `browser` QA + 4-lens Reviewing Swarm (`feat/fantasy-football-ui-revamp`, PR #18)

## Milestone 5: Real-World Usable MVP (`done` — Stacked PRs #19, #20, & Slice 03)

- [x] `stack/usable-mvp/01-connectors-sync` (PR #19 `5559ba8`): Health Auto Export webhook connector (`512 KiB`), CSV/JSON `parseHealthImportText`, `POST /api/ingest/test`, and `clearManualWorkoutDates`
- [x] `stack/usable-mvp/02-league-lifecycle` (PR #20 `c503d96`): Public unauthenticated invite preview, deterministic `lockedSchedule` protection, pre-season team/league editing, leave/delete ACL cleanup, post-lock `cheeringForMe` metadata, and Starter-Tier Firestore write guard
- [x] `stack/usable-mvp/03-web-usable-mvp` (PR #21 `3e213a0`): Mobile redirect auth fallback, `/?join=<code>` invite ticket, 0-league Launchpad, Pre-Season League Lobby, wired `GET /api/me/metrics` 7-day ledger, 3-path Watch onboarding selector (Apple Watch, iPhone Apple Health bridge, Android/Web backfill), Sleep `hrs/min` + VO2/RHR, Ally countdown + Cheer Squad + Scoring Rules modal, Monday start picker + timezone selector, and live Cloud Run redeploy

## Milestone 6: Beta-Ready PMF v2 Upgrade (`done` — PR #22..#25)

- [x] `stack/beta-pmf/01-scoring-v2-merge-and-integrity` (PR #22 `2942175`): `ADR-0002`, `beta-pmf-v2` spec, scoring presets (`balanced`, `strength`, `endurance`, `casual`), humane `>9h` sleep, field-level merge + `SyncTrustSummary`, 28d `CardioBaseline`, shift `dayResetHour`, `autoRolloverAllyFlex`, IR median fallback, mid-season `replaceDepartedMemberInSchedule`
- [x] `stack/beta-pmf/02-oauth-connectors-and-csv-parsers` (PR #23 `6afa42f` + `firestore.rules` `5/5`): Strava & Fitbit OAuth2/PKCE + AES-256-GCM storage, Whoop/Garmin/Fitbit/Strava CSV parsers, browser `apple_shortcut` spoof lock, Sunday-midnight manual lock, `DELETE /api/me/data`
- [x] `stack/beta-pmf/03-league-social-roster-and-scoring-api` (PR #24 `5d6b3a2`): Zero write-on-GET quota hardening, `leagueMessages` chat & reactions API, presets/24-cap/`Redemption Cup`/member TZ/shift API, trailing CRDO baseline, IR Sunday lock + preview + fallback, transactional mid-season drop/replace
- [x] `stack/beta-pmf/04-web-onboarding-social-and-a11y-polish` (PR #25 `e87bd64`): 3-Door Gear Hub + 1-Tap Studio Check-In, Locker Room Chat, 9:16 Share Card PNG, `.ics` Sunday Lock reminders, presets & shift prefs UI, WebView warning, mobile fold compaction, a11y modals/tables/scroll-reset, Privacy modal (`4/4 APPROVE`, `131` tests), deployed live to Cloud Run

## Milestone 7: Seamless 3-Watch Onboarding & Capacitor Mobile Shell (`done` — PR #26..#29)

- [x] `stack/m7-watches/01-native-health-connectors-cors-and-privacy` (PR #26 `8c6fe09`): `ADR-0003`, spec, `watch` provenance (`oauth > watch > shortcut > manual > simulator`), pure native health normalizer + connectors, rolling finalized-week skip, token cap (`10`) + rotation, strict exact-origin CORS, static `GET/HEAD /privacy`, `features.mobileApps` (`141` tests, `3/3 APPROVE`)
- [x] `stack/m7-watches/02-web-native-bridge-and-3-watch-onboarding` (PR #27 `50beb45`): Capacitor 8 runtime plugins, UID-scoped prefs, platform-split scopes & iOS `exerciseTime` `readSamples`, `HKWasUserEntered: "1"`/`"yes"` filtering, aligned 7-day window + per-day descending HR queries, hybrid Google/Apple sign-in, race-safe disconnect/sign-out/purge, Watch Nudge Banner, 3-Watch Selector (`Apple Watch`, `Garmin`, `Pixel Watch`), `/privacy` footer, safe-area polish (`153` tests, `4/4 APPROVE`)
- [x] `stack/m7-watches/03-capacitor-mobile-shell-and-packaging` (PR #28 `c8bd391`): Isolated `apps/mobile/` Capacitor 8 iOS (SPM `swift-tools-version: 6.1`, `Google`-only trait excluding Facebook SDK, read-only HealthKit entitlements + `PrivacyInfo.xcprivacy`) & Android (`minSdkVersion = 26`, `rgcfaIncludeGoogle = true`, `allowBackup="false"`, exact 6 read-only Health Connect permissions via `tools:node="remove"`), `docs/MOBILE_RELEASE_GUIDE.md` (`3/3 APPROVE`)
- [x] `stack/m7-watches/04-mobile-ci-workflow-and-live-deploy` (PR #29 `9bac53b`): `.github/workflows/mobile-build.yml` (Android APK + merged-manifest audit on `ubuntu-latest`, iOS Simulator build + no-Facebook check on `macos-15`), `/privacy` data-URI favicon fix, docs refresh

## Milestone 8: `fantasyfitness.club` Domain, Frontsite & Mobile ID Migration (`done`; superseded by the `playscrimmage.com` move in PR #63)

- [x] Pre-deploy Cloudflare edge router Worker (`fantasy-fitness-edge-router`) and authorize `fantasyfitness.club`, `www.fantasyfitness.club`, and `app.fantasyfitness.club` in Firebase Auth
- [x] Rename permanent iOS Bundle ID & Android Package Name from `run.cloud.fantasyfitness` to `club.fantasyfitness.app` (+ Health Connect privacy URL -> `https://fantasyfitness.club/privacy`)
- [x] Add broadcast-styled public frontsite (`apps/web/frontsite.html`), host-based routing & strict exact-origin CORS (`apps/api/src/server.ts`), and updated web/share-card defaults
- [x] Live domains active (`fantasyfitness.club`, `www.fantasyfitness.club` 301 → apex, `app.fantasyfitness.club`, `api.fantasyfitness.club`, `try-fantasy-fitness.cloud.run` dedicated Demo Mode), `PUBLIC_BASE_URL=https://app.fantasyfitness.club` and `PUBLIC_DEMO_URL=https://try-fantasy-fitness.cloud.run` live on `fantasy-fitness`, `PR #34` & `PR #35` shipped Starter Tier auth fix (`checkRevoked: false` default), full sync verification gates (`POST /api/leagues` + `POST /api/leagues/join`), Login → Verified Sync → My Leagues + Settings flow, `apps/marketing/dist` served on `fantasyfitness.club`, `GET/HEAD /api/health`, and `/favicon.ico` SVG fallback
- [x] ~~Optional: attach `demo.fantasyfitness.club`~~ Dropped: the public demo was removed (2026-12-20); old demo hosts now 302 to the app

## Milestone 9: Standalone Broadcast Marketing Front-Site (`done` — PR #30, #32 & #34)

- [x] `stack/marketing-site/01-deep-links-and-marketing-foundation` (PR #30 `9562c54`): `ADR-0004`, `docs/specs/marketing-frontsite.md`, `apps/web` `?tab=` deep links, zero-runtime-dependency `apps/marketing/` scaffold, `marketing-helpers.ts` (invite parser + real scoring calculator), hardened `server.mjs`, two-way `.gcloudignore` isolation (`3/3 APPROVE`)
- [x] `stack/marketing-site/02-broadcast-frontsite-and-user-testing` (PR #32 `6207248`): `activeDaysPerWeek` calculator hardening, dot-segment `404` defense-in-depth, full Broadcast editorial front-site (`apps/marketing/`), SSR + Anti-AI-Slop contract tests (`197` tests), desktop/tablet/mobile `browser` QA, 4-round 5-Persona User Testing Swarm (`4/4 APPROVE`), live cross-site E2E passed
- [x] Deployed separately on Google Cloud Run as `fantasy-fitness-site` at **`https://get-fantasy-fitness.cloud.run`** (`APP_BASE_URL=https://app.fantasyfitness.club`, `DEMO_BASE_URL=https://try-fantasy-fitness.cloud.run`), and served at **`https://fantasyfitness.club/`**

## Milestone 10: 4-Watch Native Health Hub, Mobile Setup/Play & Web Read-Only Scoreboard (`done` — PR #39, #40 & #41)

- [x] `stack/watch-onboarding/01-api-watch-only-and-pull-check` (PR #39 `6669c5f`): `ADR-0005`, `four-watch-health-hub-onboarding` spec, watch-only `ingest.ts` (`403 MANUAL_LOGGING_DISABLED`, `403 FORBIDDEN_SOURCE`, `410 WEBHOOK_RETIRED`), retired Fitbit/Strava OAuth (`410 OAUTH_PROVIDER_RETIRED`), upgraded `GET /api/me/sync-status` (`latestPull` receipt + WHOOP 0-step day support), updated legal copy & public config (`3/3 APPROVE`, `208` tests)
- [x] `stack/watch-onboarding/02-four-watch-onboarding-and-pull-check-ui` (PR #40 `38425bc`): Deleted 1,605-line `SyncHubPanel.tsx`; added `WatchConnectPanel` (Apple Watch, Garmin, Pixel Watch, WHOOP via Apple Health / Health Connect), `DataPullCheckCard` (`Check Data Pull`), `MobileAppCallout`, once-a-day auto-pull throttle, WHOOP-safe read perms, `no_data` fix, native `appUrlOpen` deep-link handler, and **Web Read-Only Scoreboard (`WEB VIEWER`)** vs **Mobile Full Play** (`216` tests, `CI` + `Mobile Build` green)
- [x] `stack/watch-onboarding/03-frontsite-app-download-and-web-scoreboard` (PR #41): Runtime `/app-config.js` `iosAppUrl` / `androidAppUrl` plumbing in `apps/api` & `apps/marketing/server.mjs`, frontsite App Store / Google Play download CTAs + beta fallback + `Open Web Scoreboard`, `>= 44px` mobile touch targets, updated living docs & metrics (`4/4 APPROVE`, `218` tests)

## Milestone 11: Seamless League-Aware Navigation (`done` — `feat/league-aware-navigation`)

- [x] `docs/specs/league-aware-navigation.md` + `apps/web/src/lib/navigation.ts`, `apps/web/src/lib/last-league.ts`, `apps/web/src/components/LeagueSwitcher.tsx`, `apps/web/src/components/LeaguesView.tsx`, `apps/web/src/App.tsx`: League-count-aware navigation (`0` leagues → `Leagues · Settings` with sync status strip; `1` league → direct entry with return-to-leagues path; `2+` leagues → `LeagueSwitcher` context bar + accessible bottom sheet + per-uid remembered league in `localStorage`), tab coercion & landing rules, and `0 / 1 / many` fail-if-broken tests (`260` tests).
