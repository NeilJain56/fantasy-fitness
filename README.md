# Scrimmage

Scrimmage is a private fantasy league for fitness. Friends play weekly head-to-head matchups scored from what their watches record (steps, sleep, Zone 2 minutes during workouts, workout minutes, resting heart rate), plus a weekly "Ally Flex" pick that borrows half of one category from a randomly drawn leaguemate.

- **Production:** [playscrimmage.com](https://playscrimmage.com) (marketing and legal pages), `app.playscrimmage.com` (web app), `api.playscrimmage.com` (API).
- **Staging (internal only):** `fantasyfitness.club`, with the same `app.` / `api.` layout.
- The product used to be called Fantasy Fitness. The app id is `com.playscrimmage.app` and the deep-link scheme is `scrimmage://`. The old name survives only in internal identifiers: the `@fantasy-fitness/*` packages, the Cloud Run services (`fantasy-fitness`, `fantasy-fitness-staging`) and the Firestore databases.

## Data sources

Health data comes only from **Apple Health** (iOS) and **Health Connect** (Android), read on the phone by the mobile app. Supported watches are Apple Watch, Garmin, Pixel Watch and WHOOP, all through those two hubs. Strava and Fitbit OAuth, Apple Shortcuts / Health Auto Export webhooks, file imports, manual entry and the simulator connector are retired ([ADR-0005](./docs/adr/0005-universal-native-health-hub-watch-only.md)); their old API routes answer `410` or `403`. Manually entered Apple Health / Health Connect records are filtered out on the phone and do not score.

## Repository layout

| Path | What it is |
| :--- | :--- |
| [`packages/scoring-engine`](./packages/scoring-engine) | Pure TypeScript scoring rules, Ally Flex invariants, schedules and playoffs |
| [`packages/connectors`](./packages/connectors) | Normalizers and validation for Apple HealthKit and Health Connect payloads; mock-week generator used only by staging sample data |
| [`apps/api`](./apps/api) | Node 26 HTTP server on Cloud Run. Serves the API, the built web app and marketing site (by host), legal pages and `/.well-known` files |
| [`apps/web`](./apps/web) | React + Vite client. Full experience inside the mobile app; read-only scoreboard in a browser |
| [`apps/mobile`](./apps/mobile) | Capacitor 9 iOS and Android shell around `apps/web/dist` (not a Bun workspace; uses `npm ci`) |
| [`apps/marketing`](./apps/marketing) | Zero-runtime-dependency marketing site, built to `apps/marketing/dist` and served by `apps/api` on the apex host |
| [`infra/cloudflare/edge-router`](./infra/cloudflare/edge-router) | Cloudflare Worker that fronts both domains and proxies to Cloud Run |
| [`firestore.rules`](./firestore.rules), [`firebase.json`](./firebase.json), [`tests/firestore-rules`](./tests/firestore-rules) | Firestore rules for both databases and their emulator tests |
| [`scripts`](./scripts) | `build-deploy-dir.sh` (stages the Cloud Run source), `smoke-check.sh` (post-deploy checks), mobile asset generator |
| [`.agents/plugins/dev-lifecycle`](./.agents/plugins/dev-lifecycle) | Prompt files for AI coding agents (personas such as `dev-engineer` and `code-reviewer`, and workflow skills). They are instructions only: nothing in this folder runs in CI or merges anything |

## Local setup

Requires **Node 26+** and **Bun**.

```bash
bun install
bun run lint        # Biome
bun run typecheck   # tsc for all workspaces and scripts
bun run test        # Vitest
bun run build       # packages, API, web app and marketing site
bun run test:rules  # Firestore rules tests in the emulator (needs Java 21)
```

`bun run start` serves the built app from `apps/api/dist/server.js`. Without Firebase configuration the API uses an in-memory store locally; on Cloud Run it refuses to start without `FIREBASE_PROJECT_ID`.

For the mobile shell (Xcode 27+ for iOS, Java 21 for Android) see [`docs/MOBILE_RELEASE_GUIDE.md`](./docs/MOBILE_RELEASE_GUIDE.md).

## Deploys and releases

- **CI** ([`ci.yml`](./.github/workflows/ci.yml)) runs lint, typecheck, unit tests, build and the Firestore rules tests on every PR. The only automated merge in the repo is its Dependabot job, which merges patch-level dev-dependency updates.
- **Backend deploy** ([`deploy.yml`](./.github/workflows/deploy.yml)) runs on a `v*` tag or by hand. It builds once, deploys `fantasy-fitness-staging`, smoke-tests it, then waits for approval on the `production` environment before deploying the same artifact to `fantasy-fitness`. It authenticates to Google Cloud with Workload Identity Federation (no stored keys).
- **Mobile release** ([`mobile-release.yml`](./.github/workflows/mobile-release.yml)) runs on the same `v*` tags or by hand. It uploads iOS builds to TestFlight and Android bundles to the Play internal track as a draft. Store submission stays manual.
- **Mobile build** ([`mobile-build.yml`](./.github/workflows/mobile-build.yml)) builds an Android debug APK and an unsigned iOS Simulator app on PRs and pushes that touch the mobile shell, the web app or the packages.

Details, including the manual `gcloud` fallback, are in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md#6-deploys).

## Documentation

- [Architecture](./docs/ARCHITECTURE.md)
- [Mobile release guide](./docs/MOBILE_RELEASE_GUIDE.md)
- [Product requirements](./docs/PRD.md)
- [Design system](./docs/DESIGN.md)
- [Balance simulation](./docs/BALANCE_SIM.md)
- [Milestones](./docs/MILESTONES.md) and [flow metrics](./docs/METRICS.md) (historical logs)
- [Feature specs](./docs/specs/README.md)
- [ADRs](./docs/adr/README.md):
  - [ADR-0001: Tech stack](./docs/adr/0001-tech-stack.md)
  - [ADR-0002: Web PWA canonical strategy and native companion blueprint](./docs/adr/0002-web-pwa-canonical-and-native-companion-blueprint.md)
  - [ADR-0003: Native watch onboarding via Capacitor](./docs/adr/0003-seamless-native-watch-onboarding-capacitor.md)
  - [ADR-0004: Standalone marketing site](./docs/adr/0004-standalone-marketing-site-architecture.md)
  - [ADR-0005: Native health hub and watch-only ingestion](./docs/adr/0005-universal-native-health-hub-watch-only.md)

## License

Proprietary: the code is public to read, not to reuse. Copying, modifying, redistributing or deploying it needs written permission. See [LICENSE](./LICENSE).
