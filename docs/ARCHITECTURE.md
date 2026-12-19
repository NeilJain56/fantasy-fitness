# Fantasy Fitness — Architecture

- **Status:** `Accepted (v1 MVP)` — see [`ADR-0001`](./adr/0001-tech-stack.md).

## 1. Tech Stack

- **Core Domain / Scoring Engine (`packages/scoring-engine`):** Zero-dependency pure TypeScript + Vitest fail-if-broken tests.
- **Wearable Connectors (`packages/connectors`):** Pure TypeScript normalization adapters (`DailyMetricSnapshot`, `WorkoutEvent`, `WearableConnector`) supporting Apple HealthKit, Android Health Connect (`@fantasy-fitness/connectors/native-health`), Apple Watch Shortcuts / Health Auto Export webhooks, CSV/JSON file import, Strava/Fitbit OAuth, Manual fallback, and Demo Simulator.
- **Backend API (`apps/api`):** Node.js 22 HTTP server (`node apps/api/dist/server.js`, Cloud Run `--no-build` compatible—no `Dockerfile`), verifying Firebase Auth ID tokens (`firebase-admin`), running `scoring-engine` server-authoritatively, serving strict exact-origin CORS for HTTPS/`capacitor:` clients, and serving unauthenticated static `GET/HEAD /privacy`.
- **Frontend (`apps/web`):** Mobile-first React + Vite PWA with hybrid Capacitor 8 native bridge (`@capacitor/core`, `@capacitor/app`, `@capacitor/browser`, `@capacitor/preferences`, `@capacitor-firebase/authentication`, `@capgo/capacitor-health`) and brand-first 3-Watch onboarding (**Apple Watch**, **Garmin**, **Pixel Watch**).
- **Mobile Shell (`apps/mobile`):** Isolated Capacitor 8 iOS (Swift Package Manager, `swift-tools-version: 6.1`, `Google`-only trait excluding Facebook SDK, read-only HealthKit entitlements + `PrivacyInfo.xcprivacy`) and Android (`minSdkVersion = 26`, `rgcfaIncludeGoogle = true`, `allowBackup="false"`, strictly 6 read-only Health Connect permissions) packaging project.
- **Database & Auth:** Firebase Authentication (Google Sign-In + Sign in with Apple on native iOS; `skipNativeAuth: true` so JS SDK owns session state) + named Firestore Enterprise database (Starter Tier) guarded by audited `firestore.rules`.
- **Tooling & Native CI:** `bun` workspaces (`packages/*`, `apps/api`, `apps/web`, `apps/marketing`) locally + Node 22 runtime, Biome (`lint`), TypeScript (`typecheck`), Vitest (`test`), [`.github/workflows/ci.yml`](../.github/workflows/ci.yml), and [`.github/workflows/mobile-build.yml`](../.github/workflows/mobile-build.yml) (Android debug APK + iOS Simulator unsigned build).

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
    ├── web/                         # Broadcast React + Vite PWA (index.html), frontsite.html & Capacitor bridge
    ├── mobile/                      # Isolated Capacitor 8 iOS (SPM) & Android (Gradle) shell
    └── marketing/                   # Standalone zero-runtime-dep broadcast marketing front-site (ADR-0004)
```

## 3. Data Model (Flat Top-Level Firestore Collections)

- `leagues/{leagueId}`: `leagueId`, `name`, `commissionerUid`, `memberUids[]`, `memberProfiles`, `isDemo`, `timezone` (IANA), `seasonStartDate`, `totalWeeks`, `regularSeasonWeeks`, `statCorrectionHours`, `activeRulesetVersion`, `useLeagueMedian`, `irPassesPerSeason`, `irUsageByUser` (no invite hashes stored here).
- `leagueInvites/{tokenHash}`: server-only revocable invites (`inviteId`, `tokenHash`, `leagueId`, `createdByUid`, `createdAt`, `expiresAt`, `maxUses`, `usedCount`, `revokedAt?`).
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

- **Main App (`fantasy-fitness`):** Google Cloud Run (`--no-build`, `node apps/api/dist/server.js` serving host-routed `apps/marketing/dist` + runtime `/app-config.js` on `fantasyfitness.club`, dedicated Login → Verified Sync → Multi-League + Settings app on `app.fantasyfitness.club`, dedicated Demo Mode sandbox on `https://try-fantasy-fitness.cloud.run` (and pre-wired for `demo.fantasyfitness.club` if attached in Cloudflare) with `/?join=` 302-redirecting to `app.fantasyfitness.club`, API on `api.fantasyfitness.club` with `GET/HEAD /api/health`, transition URL `fantasy-fitness.cloud.run`, `/favicon.ico` SVG fallback, and `/privacy`; `PUBLIC_BASE_URL=https://app.fantasyfitness.club`, `PUBLIC_DEMO_URL=https://try-fantasy-fitness.cloud.run`; `apps/mobile/` and `apps/marketing/` sources excluded via root `.gcloudignore` while `apps/marketing/dist/` compiled assets are included). Paired with Cloudflare edge routing (`fantasy-fitness-edge-router` Worker + `www` 301 redirect), Firebase Auth, and Firestore Enterprise. Native mobile (`club.fantasyfitness.app`) release steps live in [`MOBILE_RELEASE_GUIDE.md`](./MOBILE_RELEASE_GUIDE.md).
- **Marketing Front-Site (`fantasy-fitness-site`, ADR-0004):** Separate Google Cloud Run service (`--source apps/marketing --no-build`, pure Node 22 `node server.mjs` serving `apps/marketing/dist` with zero runtime npm dependencies and runtime `/app-config.js` configured with `APP_BASE_URL=https://app.fantasyfitness.club` and `DEMO_BASE_URL=https://try-fantasy-fitness.cloud.run`), mapped to `https://get-fantasy-fitness.cloud.run`. All click-throughs are top-level navigations (`https://app.fantasyfitness.club/?tab=leagues`, `https://try-fantasy-fitness.cloud.run/`); zero cross-origin API calls required.
