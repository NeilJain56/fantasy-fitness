# Scrimmage — Architecture

- **Status:** `Accepted` — see [`ADR-0001`](./adr/0001-tech-stack.md) (stack) and [`ADR-0005`](./adr/0005-universal-native-health-hub-watch-only.md) (watch-only ingestion).
- Scrimmage was formerly called Fantasy Fitness; the app id is `com.playscrimmage.app`; other internal identifiers (`@fantasy-fitness/*` packages, Cloud Run service and Firestore database names) keep the old name.

## 1. Tech Stack

- **Scoring engine (`packages/scoring-engine`):** Zero-dependency TypeScript: scoring curves and caps, Ally Flex draw and invariants, week windows, schedules, playoffs and IR passes. Server-authoritative: the API runs it; the client only displays results.
- **Connectors (`packages/connectors`):** Normalizers and validation for the two supported sources, `apple_healthkit` and `health_connect` (`@fantasy-fitness/connectors/native-health`), covering Apple Watch, Garmin, Pixel Watch and WHOOP. A deterministic mock-week generator feeds staging sample data only (`ENABLE_MOCK_WATCH=true`). Strava/Fitbit OAuth, webhooks, file import and manual logging are retired (`ADR-0005`).
- **API (`apps/api`):** Node 26 HTTP server (`node apps/api/dist/server.js`, no Dockerfile; Cloud Run `--no-build`). Verifies Firebase Auth ID tokens with `firebase-admin` (revocation checks on by default on Cloud Run, cached 5 minutes per uid; `FIREBASE_CHECK_REVOKED=false` turns them off), accepts device sync tokens (`ff_sync_…`) for ingest, and serves by host: the marketing site on the apex, the web app on `app.`, an API landing page on `api.`, plus `/privacy`, `/terms`, `/support`, `/app-config.js` and `/.well-known/*` files.
- **Web client (`apps/web`):** React + Vite. Inside the Capacitor app (`isNative`) it is the full experience: sign-in, watch onboarding, automatic syncs plus **Sync Now**, creating and joining leagues, Ally Flex, IR passes and commissioner tools. In a browser it is a read-only scoreboard (`isWebViewer`): Matchup, Standings, the last 7 days of watch totals, Privacy & Data Control, Sign Out, and a "Finish setup in the mobile app" handoff for users without a verified sync or a league. A root `ErrorBoundary` plus window `error` / `unhandledrejection` handlers report to `POST /api/client-errors` (at most 10 de-duplicated reports per session).
- **Mobile shell (`apps/mobile`):** Capacitor 9. iOS 16.0+, built with Xcode 27+, Swift Package Manager, read-only HealthKit with background delivery, `PrivacyInfo.xcprivacy`. Android `minSdkVersion 26`, compile/target SDK 37, R8 on for release, `allowBackup="false"`, five Health Connect read permissions plus background read. Manually entered health records are dropped on the phone. The device sync token lives in the Keychain / Android Keystore.
- **Auth and data:** Firebase Authentication (Google, plus Sign in with Apple on iOS; `skipNativeAuth: true` so the JS SDK owns the session) and two named Firestore Enterprise databases, `fantasy-fitness-db` (prod) and `fantasy-fitness-staging-db` (staging), both governed by [`firestore.rules`](../firestore.rules) via [`firebase.json`](../firebase.json).
- **Tooling:** Bun workspaces (`packages/*`, `apps/api`, `apps/web`, `apps/marketing`; `apps/mobile` is separate and uses `npm ci`), Biome, TypeScript, Vitest, Firestore emulator rules tests (`bun run test:rules`).

## 2. Repository Layout

```text
.
├── .agents/plugins/dev-lifecycle/   # Prompt files for AI coding agents (personas, skills); not executed by CI
├── .github/workflows/               # ci, deploy, mobile-build, mobile-release, retry-ios-runner
├── docs/                            # PRD, architecture, design, mobile release guide, specs/, adr/
├── infra/cloudflare/edge-router/    # Cloudflare Worker (worker.js, wrangler.jsonc, tests)
├── scripts/                         # build-deploy-dir.sh, smoke-check.sh, generate-mobile-assets.py
├── tests/firestore-rules/           # Emulator tests for firestore.rules
├── packages/
│   ├── scoring-engine/              # Scoring, Ally Flex, schedules, playoffs
│   └── connectors/                  # Apple HealthKit / Health Connect normalizers, staging mock week
└── apps/
    ├── api/                         # HTTP server: API, host routing, legal pages, static apps
    ├── web/                         # React + Vite client (in-app and browser scoreboard)
    ├── mobile/                      # Capacitor 9 iOS (SPM) and Android (Gradle) shell
    └── marketing/                   # Marketing site (ADR-0004), served by apps/api on the apex
```

## 3. API Surface

All routes live in `apps/api/src/server.ts` and `apps/api/src/routes/{leagues,ingest,oauth}.ts`.

- **Public:** `GET/HEAD /api/health` (also `/healthz`; reports `store`), `GET/HEAD /api/config/public`, `POST /api/client-errors`, `POST /api/leagues/invites/preview`, `POST /api/app-updates` and `GET /api/app-updates/bundles/{version}.zip` (over-the-air web bundles for the native apps; off unless `APP_UPDATES_ENABLED=true`, see [`MOBILE_RELEASE_GUIDE.md`](./MOBILE_RELEASE_GUIDE.md#7-over-the-air-web-updates)).
- **Profile and account:** `GET/PATCH /api/me/profile`, `GET /api/me/sync-status`, `GET /api/me/metrics`, `DELETE /api/me/data` (body `{ "confirm": "DELETE_MY_DATA" }`), `DELETE /api/me/account` (body `{ "confirm": "DELETE_MY_ACCOUNT" }`).
- **Ingest:** `POST /api/ingest/metrics`, `POST /api/ingest/native-raw`; sync tokens via `GET/POST /api/tokens/ingest` and `DELETE /api/tokens/ingest/{tokenId}` (max 10 active per user, rotation by label). `POST /api/dev/mock-watch-sync` exists only when `ENABLE_MOCK_WATCH=true` (staging).
- **Leagues:** `GET/POST /api/leagues`, `POST /api/leagues/join`, `GET/PATCH/DELETE /api/leagues/{id}`, `PATCH …/members/me`, `POST …/members/{uid}/drop`, `POST …/lock-schedule`, `POST …/leave`, `POST …/share-invite` and `…/share-invite/reset`, `GET/POST …/invites`, `DELETE …/invites/{inviteId}`, `POST …/rulesets`, `PUT …/weeks/{n}/ally-pick`, `POST …/weeks/{n}/ir-pass`, `GET …/ir-preview`, `GET …/weeks/{n}/matchups`, `GET …/standings`.
- **Retired (kept so old clients get a clear answer):** `/api/oauth/*` → `410 OAUTH_PROVIDER_RETIRED`; `POST /api/ingest/health-auto-export` and `POST /api/ingest/test` → `410 WEBHOOK_RETIRED`; manual or browser-submitted watch data on `/api/ingest/metrics` → `403 MANUAL_LOGGING_DISABLED` / `403 FORBIDDEN_SOURCE`.

## 4. Data Model (flat top-level Firestore collections)

- `leagues/{leagueId}`: `name`, `commissionerUid`, `memberUids[]`, `memberProfiles`, `timezone` (IANA), `seasonStartDate`, `totalWeeks`, `regularSeasonWeeks`, `statCorrectionHours`, `activeRulesetVersion`, `useLeagueMedian`, `irPassesPerSeason`, `irUsageByUser`, `lockedSchedule`. Older documents may still carry an unused `isDemo` field.
- `leagueInvites/{tokenHash}`: server-only invites (`inviteId`, `tokenHash`, `leagueId`, `createdByUid`, `createdAt`, `expiresAt`, `maxUses`, `usedCount`, `revokedAt?`). Each league has one shared invite: an 8-character code (shown as `K7QX-2MXP`) shared as a code or `/?join=` link and kept in `shareCode`. It works until the league is full or the Week 1 schedule locks. Join and preview accept the code in any case or spacing, or the whole link; older `ff_inv_` codes keep working.
- `rulesets/{rulesetId}`: versioned, immutable copies of caps/weights/curves with `effectiveFromWeek`.
- `dailySnapshots/{snapshotId}`: id `sha256("${uid}\0${source}\0${localDate}")`; `userId`, `localDate`, `source`, `provenance`, `steps`, `sleepMinutes`, `zone2Minutes`, `activeMinutes`, `workoutCount`, `restingHr?`. Ingest writes `watch` provenance; staging sample data uses `simulator`.
- `workouts/{workoutId}`: id `sha256("${uid}\0${source}\0${externalId}")`; de-duplicated workout events.
- `allyPicks/{pickId}`: `${leagueId}_w${weekNumber}_${pickerId}`; server validates the target is neither the picker nor this week's opponent.
- `weeklyMatchups/{matchupId}`: server-owned results (`status` `upcoming` | `live` | `correcting` | `final`, points, winner).
- `ingestTokens/{tokenId}`: SHA-256 hashes of device sync tokens (`label`, `createdAt`, `lastUsedAt?`, `revokedAt?`).
- `userProfiles/{uid}`: `teamName`, `timeZone`, `dayResetHour`, `updatedAt`.
- Legacy collections from removed features (`leagueMessages`, `messageReports`, `userBlocks`, `oauthConnections`, `oauthStateNonces`) are no longer written. Account deletion still removes any leftover records in them.

## 5. Security, Fairness and Privacy

- **Server-authoritative writes:** clients cannot write any collection (`allow write: if false`). Clients can read only leagues they belong to and their own `dailySnapshots` / `workouts`; everything else is denied and served through the API after a live membership check. Rules tests: `tests/firestore-rules`.
- **Edge shared secret:** when `EDGE_SHARED_SECRET` is set, the API answers `403` to any request without a matching `x-edge-auth` header (constant-time compare, never logged). The Cloudflare Worker strips any client-supplied value and adds the secret, so the public `*.run.app` URLs cannot bypass Cloudflare.
- **Security headers on every response:** HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive `Permissions-Policy`, COOP, and a CSP per response type. JSON and assets get `default-src 'none'`; the web app's CSP allows `script-src 'self'` plus hashes of its inline scripts and the Firebase / Google / Apple sign-in origins.
- **Rate limits (in memory, per IP from `cf-connecting-ip`):** invite preview 30/min, join 20/min, `POST /api/ingest/*` 120/min, client errors 20/min; over the limit returns `429` with `Retry-After`.
- **CORS:** exact-origin allowlist. Production allows the site and app origins, `PUBLIC_BASE_URL`, `capacitor://localhost`, `https://localhost` and `CORS_ALLOWED_ORIGINS`.
- **Watch-only provenance:** sync tokens may submit only `apple_healthkit` or `health_connect`; browser sessions cannot claim wearable sources. The scoring engine still ranks provenance (`oauth` > `watch` > `shortcut` > `manual` > `simulator`) for older stored records.
- **Week windows:** weeks run Mon 00:00–Sun 23:59 in the league or member timezone (optional `dayResetHour`). Watch corrections are accepted until the stat-correction window closes; later syncs skip finalized dates (`skippedLockedCount`) or return `409 FINALIZED_WEEK_LOCKED`.
- **Account deletion (`DELETE /api/me/account`):** deletes health data, sync tokens and the profile, deletes leagues where the user is the only member, hands the commissioner role to another member elsewhere and leaves those leagues, then deletes the Firebase Auth user. History other members still see (past matchups, Ally picks, invites, rulesets, IR usage, schedules) is pointed at a random `deleted-user-…` id shown as "Former Manager". On iOS the app revokes the Sign in with Apple token first. `DELETE /api/me/data` removes health data and sync tokens only.
- **Client error reports:** `POST /api/client-errors` takes at most 8 KB, redacts emails, JWTs, tokens and query strings, stores no user id or IP, and logs at `WARNING`.
- **No committed credentials:** `.env*`, `GoogleService-Info.plist`, `google-services.json`, keystores and keys are ignored via [`.gitignore`](../.gitignore) and [`.gcloudignore`](../.gcloudignore).

## 6. Deploys

### Environments and domains

| | Prod | Staging (internal only) |
| :--- | :--- | :--- |
| Cloud Run service | `fantasy-fitness` | `fantasy-fitness-staging` |
| Runtime service account | `ff-prod-run@dynamic-arcade-d5zxv.iam.gserviceaccount.com` | `ff-staging-run@dynamic-arcade-d5zxv.iam.gserviceaccount.com` |
| Firestore database | `fantasy-fitness-db` | `fantasy-fitness-staging-db` |
| Site, marketing and legal pages | `https://playscrimmage.com` | `https://fantasyfitness.club` |
| Web app | `https://app.playscrimmage.com` | `https://app.fantasyfitness.club` |
| API | `https://api.playscrimmage.com` | `https://api.fantasyfitness.club` |
| `www.` | 301 → apex | 301 → apex |

- Project `dynamic-arcade-d5zxv`, region `us-east1`. Each service runs as its own service account with Firestore access limited to its own database (prod may still be switching over to `ff-prod-run`).
- One service serves all three hosts. `CANONICAL_SITE_DOMAIN` (a plain hostname) selects the domain; unset means `playscrimmage.com`. Staging sets `CANONICAL_SITE_DOMAIN=fantasyfitness.club` and `ENABLE_MOCK_WATCH=true`.
- Other runtime configuration: `FIREBASE_PROJECT_ID` (required on Cloud Run), `FIRESTORE_DATABASE_ID`, `FIREBASE_WEB_*` (public web config), `EDGE_SHARED_SECRET`, `PUBLIC_BASE_URL`, optional `PUBLIC_IOS_APP_URL` / `PUBLIC_ANDROID_APP_URL` (store links in `/app-config.js`), `APPLE_TEAM_ID` / `ANDROID_SHA256_CERT_FINGERPRINTS` (Universal Links / App Links), `CORS_ALLOWED_ORIGINS`, `APP_UPDATES_ENABLED` (over-the-air web updates; off by default).
- The support email is `support@playscrimmage.com` everywhere. Staging mobile builds set `VITE_API_BASE_URL=https://app.fantasyfitness.club`; prod builds leave it unset.

### Edge router (Cloudflare)

The `fantasy-fitness-edge-router` Worker ([`infra/cloudflare/edge-router`](../infra/cloudflare/edge-router)) owns all eight custom domains (apex, `www.`, `app.`, `api.` on both sites). It redirects `www.` to the apex, proxies everything else to the matching Cloud Run service with `x-forwarded-host`, marks staging `noindex`, and adds `x-edge-auth` from its `EDGE_SHARED_SECRET` secret (`wrangler secret put EDGE_SHARED_SECRET`). Deploy the Worker with the secret before setting `EDGE_SHARED_SECRET` on Cloud Run.

### Deploy workflow

[`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) runs on a `v*` tag or via **Run workflow** with a ref:

1. Builds once (`bun run build`), stages the source with `scripts/build-deploy-dir.sh .deploy`, starts it locally as a check, and uploads it as an artifact.
2. Deploys `fantasy-fitness-staging` and runs `scripts/smoke-check.sh` against the staging hosts (site 200; `/api/health` 200 and unauthenticated `/api/me/profile` 401 on `app.` and `api.`; `app.` serves exactly the built `main-*.js`).
3. Waits for approval on the `production` GitHub environment, deploys the same artifact to `fantasy-fitness`, and smoke-checks production. On failure it prints the rollback commands.

It authenticates with Workload Identity Federation (repository variables `GCP_WIF_PROVIDER` and `GCP_DEPLOY_SA`; no keys). Service env vars, service accounts and scaling are left as they are; the workflow only ships code. Firestore rules are deployed separately (`firebase deploy --only firestore:rules` deploys them to both databases).

### Manual fallback

From a clean checkout of the commit to ship:

```bash
bun install --frozen-lockfile
bun run build
scripts/build-deploy-dir.sh .deploy
gcloud beta run deploy fantasy-fitness-staging --source .deploy --no-build --base-image nodejs26 --region us-east1 --project dynamic-arcade-d5zxv --quiet
scripts/smoke-check.sh <main-*.js> https://fantasyfitness.club https://app.fantasyfitness.club https://api.fantasyfitness.club
gcloud beta run deploy fantasy-fitness --source .deploy --no-build --base-image nodejs26 --region us-east1 --project dynamic-arcade-d5zxv --quiet
scripts/smoke-check.sh <main-*.js> https://playscrimmage.com https://app.playscrimmage.com https://api.playscrimmage.com
```

`<main-*.js>` is the file name in `apps/web/dist/assets/`. Roll back with `gcloud run services update-traffic <service> --to-revisions <revision>=100 --region us-east1 --project dynamic-arcade-d5zxv`.

### Monitoring and backups

- Cloud Monitoring uptime checks: "Scrimmage API health (prod)" on `https://api.playscrimmage.com/api/health`, and a matching staging check.
- API 500s and client error reports are structured Cloud Logging entries.
- The prod Firestore database has point-in-time recovery plus daily backups kept for 7 days.

Native mobile releases are covered in [`MOBILE_RELEASE_GUIDE.md`](./MOBILE_RELEASE_GUIDE.md).
