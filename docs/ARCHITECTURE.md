# Fantasy Fitness — Architecture

- **Status:** `Accepted (v1 MVP)` — see [`ADR-0001`](./adr/0001-tech-stack.md).

## 1. Tech Stack

- **Core Domain / Scoring Engine (`packages/scoring-engine`):** Zero-dependency pure TypeScript + Vitest fail-if-broken tests.
- **Wearable Connectors (`packages/connectors`):** Pure TypeScript normalization adapters (`DailyMetricSnapshot`, `WorkoutEvent`, `WearableConnector`) supporting Apple HealthKit and Android Health Connect (`@fantasy-fitness/connectors/native-health`) for **Apple Watch**, **Garmin**, **Pixel Watch**, and **WHOOP**, plus a deterministic mock-week generator used only by staging sample data (`ENABLE_MOCK_WATCH`). Manual activity logging, CSV/JSON file import, webhooks, and direct Strava/Fitbit OAuth are retired (`ADR-0005`).
- **Backend API (`apps/api`):** Node.js 26 HTTP server (`node apps/api/dist/server.js`, Cloud Run `--no-build` compatible—no `Dockerfile`), verifying Firebase Auth ID tokens (`firebase-admin`), running `scoring-engine` server-authoritatively, enforcing watch-only ingest (`403 MANUAL_LOGGING_DISABLED`, `403 FORBIDDEN_SOURCE`, `410 WEBHOOK_RETIRED`, `410 OAUTH_PROVIDER_RETIRED`), serving `/api/sync/status` (`latestPull` receipt + WHOOP 0-step day support), strict exact-origin CORS for HTTPS/`capacitor:` clients, runtime `/app-config.js` with optional App Store / Google Play URLs, and unauthenticated static `GET/HEAD /privacy` & `/terms`.
- **Frontend (`apps/web`):** Shared React + Vite client serving both the hybrid Capacitor 9 mobile app (`isNative === true`: full setup, 2x2 4-watch onboarding, automatic syncs + anytime **Sync Now**, league creation/management, Ally Flex, IR Pass, Locker Room chat, and viewing) and the read-only **Web Scoreboard** (`app.playscrimmage.com`, `isWebViewer`: Matchups, Standings, 7-Day Watch Ledger + Check Data Pull, read-only chat/roster/rules, Privacy & Data Control, Sign Out, plus `Finish Setup in the Mobile App` handoff for unverified/0-league web users).
- **Mobile Shell (`apps/mobile`):** Isolated Capacitor 9 iOS (iOS 16.0+, built with Xcode 27+, SwiftUI entry point, Swift Package Manager, `swift-tools-version: 6.1`, `Google`-only trait excluding Facebook SDK, read-only HealthKit entitlements + `PrivacyInfo.xcprivacy`) and Android (`minSdkVersion = 26`, compile/target SDK 37, `rgcfaIncludeGoogle = true`, `allowBackup="false"`, strictly 6 read-only Health Connect permissions) packaging project.
- **Database & Auth:** Firebase Authentication (Google Sign-In + Sign in with Apple on native iOS; `skipNativeAuth: true` so JS SDK owns session state) + named Firestore Enterprise database (Starter Tier) guarded by audited `firestore.rules`.
- **Tooling & Native CI:** `bun` workspaces (`packages/*`, `apps/api`, `apps/web`, `apps/marketing`) locally + Node 26 runtime, Biome (`lint`), TypeScript (`typecheck`), Vitest (`test`), [`.github/workflows/ci.yml`](../.github/workflows/ci.yml), and [`.github/workflows/mobile-build.yml`](../.github/workflows/mobile-build.yml) (Android debug APK + iOS Simulator unsigned build).

## 2. Repository Layout

```text
.
├── .agents/plugins/dev-lifecycle/   # Prompt-first Antigravity rules, skills, & team personas
├── .github/                         # PR template, Dependabot config, CI & Mobile Build workflows
├── docs/                            # PRD, Architecture, Milestones, Metrics, Mobile Guide, specs/, adr/
├── packages/
│   ├── scoring-engine/              # Pure TS scoring curves, Ally Flex rules, schedules, playoffs
│   └── connectors/                  # WearableConnector adapters, CSV/JSON & native health normalizers
└── apps/
    ├── api/                         # Server-authoritative ingestion, league API, /privacy & scoring runner
    ├── web/                         # Broadcast React + Vite PWA (index.html) & Capacitor bridge
    ├── mobile/                      # Isolated Capacitor 9 iOS (SPM) & Android (Gradle) shell
    └── marketing/                   # Standalone zero-runtime-dep broadcast marketing front-site (ADR-0004)
```

## 3. Data Model (Flat Top-Level Firestore Collections)

- `leagues/{leagueId}`: `leagueId`, `name`, `commissionerUid`, `memberUids[]`, `memberProfiles`, `timezone` (IANA), `seasonStartDate`, `totalWeeks`, `regularSeasonWeeks`, `statCorrectionHours`, `activeRulesetVersion`, `useLeagueMedian`, `irPassesPerSeason`, `irUsageByUser` (no invite hashes stored here).
- `leagueInvites/{tokenHash}`: server-only revocable invites (`inviteId`, `tokenHash`, `leagueId`, `createdByUid`, `createdAt`, `expiresAt`, `maxUses`, `usedCount`, `revokedAt?`). Each league has one shared invite: an 8-character code (no look-alike characters, shown as `K7QX-2MXP`) that the commissioner shares as a code or `/?join=` link, kept in `shareCode` so it can be shown again. It works until the league is full or the Week 1 schedule locks; `POST /api/leagues/{id}/share-invite` returns it (creating it if needed) and `…/share-invite/reset` replaces it. Join and preview accept the code in any case or spacing, or the whole link. Older `ff_inv_` codes keep working.
- `rulesets/{rulesetId}`: `rulesetId`, `leagueId`, `version`, `effectiveFromWeek`, `memberUids[]`, immutable copy of metric caps/weights/bell curves (`ruleset`), `createdByUid`, `createdAt`.
- `dailySnapshots/{snapshotId}`: keyed deterministically using delimiter-safe SHA-256 hex key `sha256("${uid}\0${source}\0${localDate}")` — `idempotencyKey`, `userId`, `localDate` (`YYYY-MM-DD`), `source`, `provenance` (`oauth` | `watch` | `shortcut` | `manual` | `simulator`), `steps`, `sleepMinutes`, `zone2Minutes`, `activeMinutes`, `workoutCount`, `vo2Max?`, `restingHr?`.
- `workouts/{workoutId}`: keyed deterministically via `sha256("${uid}\0${source}\0${externalId}")` (prevents `/` or `_` delimiter/path collisions on untrusted `externalId`) for deduplicated workout events.
- `allyPicks/{pickId}`: keyed `${leagueId}_w${weekNumber}_${pickerId}` — `pickId`, `leagueId`, `weekNumber`, `pickerId`, `targetUserId`, `opponentUserId`, `metricCategory`, `memberUids[]`, `lockedAt`, `updatedAt` (server validates `targetUserId !== pickerId` and `targetUserId !== opponentUserId`, served solely via backend API).
- `weeklyMatchups/{matchupId}`: server-owned — `matchupId`, `leagueId`, `weekNumber`, `memberUids[]`, `status` (`upcoming` | `live` | `correcting` | `final`), `homeUserId`, `awayUserId`, `homePoints`, `awayPoints`, `finalWinnerId?`, `updatedAt`.
- `ingestTokens/{tokenId}`: revocable personal webhook / native device sync tokens (max 10 active per user, supports `replaceExistingWithLabel` rotation) — `tokenId`, `tokenHash`, `userId`, `label`, `createdAt`, `lastUsedAt?`, `revokedAt?`.
- `oauthConnections/{connectionId}`: server-only AES-256-GCM encrypted Strava/Fitbit OAuth credentials (`connectionId`, `userId`, `provider`, `externalAthleteId`, `accessTokenEnc`, `refreshTokenEnc`, `expiresAtUtc`, `scopes[]`, `connectedAt`, `lastSyncedAt?`, `lastSyncStatus?`).
- `oauthStateNonces/{nonceId}`: server-only single-use PKCE/CSRF OAuth state nonces (`nonce`, `userId`, `provider`, `redirectUri`, `expiresAt`, `createdAt`, `usedAt?`).
- `leagueMessages/{messageId}`: private in-league locker room chat messages (`messageId`, `leagueId`, `memberUids[]`, `authorUid`, `authorName`, `weekNumber?`, `body`, `reactions`, `createdAt`).

## 4. Security, Fairness & Timezone Invariants

- **Strict Server-Authoritative Writes & User Purge (`DELETE /api/me/data`):** All domain mutations (`leagues`, `leagueInvites`, `rulesets`, `dailySnapshots`, `workouts`, `allyPicks`, `weeklyMatchups`, `ingestTokens`, `oauthConnections`, `oauthStateNonces`, and `leagueMessages`) flow through verified `apps/api` endpoints (`allow write: if false;` on clients in `firestore.rules`; `allow read, write: if false;` on `rulesets`, `weeklyMatchups`, `leagueMessages`, `ingestTokens`, `oauthConnections`, `oauthStateNonces`, `leagueInvites`, and `allyPicks`). Signed-in users can permanently purge their health snapshots, workouts, sync tokens, OAuth connections, and OAuth nonces via `DELETE /api/me/data` with explicit confirmation.
- **Private Health Data ACLs:** Signed-in league members can read `leagues` only when `request.auth.uid in resource.data.memberUids` and can read only their own `dailySnapshots` / `workouts` (`resource.data.userId == request.auth.uid`); all child league records (`rulesets`, `weeklyMatchups`, `leagueMessages`, `allyPicks`) are served strictly through verified `apps/api` endpoints checking live `/leagues/{leagueId}` membership.
- **Field-Level Precedence & Browser Spoof Lock:** Within `(uid, localDate)`, scoring applies deterministic field-level precedence (`oauth (4)` > `watch (3)` > `shortcut (2)` > `manual (1)` > `simulator (0)` for gaps, with non-clobbering `Math.max` rollover on dual-connected OAuth workouts), blocks browser JWTs from claiming automated wearable provenance (`apple_healthkit`/`health_connect`/`apple_shortcut`/`health_auto_export`/`oauth`/`strava`/`fitbit`), and restricts `simulator` provenance strictly to `isDemo: true` leagues.
- **League Timezone, DST Safety & Window Locks:** Weeks anchor to league/member IANA timezones (`Mon 00:00`–`Sun 23:59`, optional shift `dayResetHour`), locking `manual` edits strictly at Sunday night (`409 MANUAL_WINDOW_CLOSED`) while allowing automated `oauth`/`watch`/`shortcut` corrections until `statCorrectionEndsAt` (rolling `ingest_token` syncs skip finalized prior-week dates and report `skippedLockedCount`; manual/JWT writes return `409 FINALIZED_WEEK_LOCKED`), including cross-week workout `externalId` overwrite protection.
- **Strict CORS & Native Store Privacy:** Exact-origin allowlist (`https:` / `capacitor:` in prod `K_SERVICE`, `Vary: Origin`, pre-auth `OPTIONS` preflight, headers on error responses), static unauthenticated `GET/HEAD /privacy` HTML, and `/.well-known/*` serving JSON or `404` (never SPA `index.html`).
- **No Committed Credentials:** `.env*`, `firebase-applet-config.json`, `.firebaserc`, `GoogleService-Info.plist`, `google-services.json`, `*.keystore`, `*.jks`, `keystore.properties`, and private keys remain excluded via [`.gitignore`](../.gitignore) and [`.gcloudignore`](../.gcloudignore).

## 5. Deployment

- **Main App (`fantasy-fitness`):** Google Cloud Run (`--no-build`, `node apps/api/dist/server.js` serving host-routed `apps/marketing/dist` + runtime `/app-config.js` with `appBaseUrl`, `iosAppUrl`, and `androidAppUrl` on `playscrimmage.com`, dedicated Login → Verified Sync / Web Viewer Handoff → Multi-League Read-Only Web Scoreboard + Settings app on `app.playscrimmage.com`, no public demo (staging replaces it, see [`specs/remove-demo.md`](./specs/remove-demo.md)), API on `api.playscrimmage.com` with `GET/HEAD /api/health`, transition URL `fantasy-fitness.cloud.run`, `/favicon.ico` SVG fallback, and `/privacy`; `PUBLIC_BASE_URL=https://app.playscrimmage.com`, optional `PUBLIC_IOS_APP_URL` / `PUBLIC_ANDROID_APP_URL`; `apps/mobile/` and `apps/marketing/` sources excluded via root `.gcloudignore` while `apps/marketing/dist/` compiled assets are included). Paired with Cloudflare edge routing (`fantasy-fitness-edge-router` Worker + `www` 301 redirect), Firebase Auth, and Firestore Enterprise. Native mobile (`club.fantasyfitness.app`) release steps live in [`MOBILE_RELEASE_GUIDE.md`](./MOBILE_RELEASE_GUIDE.md).
- **Marketing Front-Site (`fantasy-fitness-site`, ADR-0004):** Separate Google Cloud Run service (`--source apps/marketing --no-build`, pure Node 26 `node server.mjs` serving `apps/marketing/dist` with zero runtime npm dependencies and runtime `/app-config.js` configured with `APP_BASE_URL` (default `https://app.playscrimmage.com`) and optional `IOS_APP_URL` / `ANDROID_APP_URL`), mapped to `https://get-fantasy-fitness.cloud.run`. All click-throughs are top-level navigations (optional App Store / Google Play mobile download links with beta fallback, plus `Open Web Scoreboard` at `https://app.playscrimmage.com/` and invite handoff `/?join=<code>`); zero cross-origin API calls required.

### Domains (prod vs staging)

The product is branded **Scrimmage**. Prod and staging use the same host layout on different domains:

| | Prod (`fantasy-fitness`) | Staging (`fantasy-fitness-staging`, internal only) |
| :--- | :--- | :--- |
| Site, marketing & legal pages | `https://playscrimmage.com` | `https://fantasyfitness.club` |
| Web app | `https://app.playscrimmage.com` | `https://app.fantasyfitness.club` |
| API landing | `https://api.playscrimmage.com` | `https://api.fantasyfitness.club` |
| `www.` | 301 → apex | 301 → apex |

- `apps/api` reads **`CANONICAL_SITE_DOMAIN`** (a plain hostname, e.g. `fantasyfitness.club`) and derives the `www.`, `app.` and `api.` hosts from it for host routing (www→apex redirect, api landing, apex `/?join=` → app redirect), default CORS origins, `appUrl`/`siteUrl` in responses, and the links on the landing, privacy, terms and support pages. Unset or invalid → `playscrimmage.com`. Set `CANONICAL_SITE_DOMAIN=fantasyfitness.club` on the staging service; prod can leave it unset.
- The support email is always `support@playscrimmage.com`, on staging too.
- Staging web/mobile builds use `VITE_API_BASE_URL=https://app.fantasyfitness.club`; native invite links follow it unless `VITE_PUBLIC_APP_ORIGIN` is set. Prod builds leave both unset (default `https://app.playscrimmage.com`).
- Internal identifiers keep the old name: bundle id `club.fantasyfitness.app`, the `fantasyfitness://` scheme, Cloud Run service names, Firestore database ids, and storage keys.

### Deploy commands

Build from a clean `main` with `bun run build`, then deploy from the repo root (Cloud Run uploads the prebuilt `dist/` folders; there is no container build):

```bash
gcloud beta run deploy fantasy-fitness-staging --source . --no-build --base-image nodejs26 --region us-east1 --project dynamic-arcade-d5zxv --quiet
gcloud beta run deploy fantasy-fitness --source . --no-build --base-image nodejs26 --region us-east1 --project dynamic-arcade-d5zxv --quiet
gcloud beta run deploy fantasy-fitness-site --source apps/marketing --no-build --base-image nodejs26 --command node --args server.mjs --region us-east1 --project dynamic-arcade-d5zxv --quiet
```

Deploy staging first and smoke-test (`/api/health`, an unauthenticated `/api/me/profile` returns `401`, the served `assets/main-*.js` matches the local build), then production. Roll back with `gcloud run services update-traffic <service> --to-revisions <revision>=100`.
