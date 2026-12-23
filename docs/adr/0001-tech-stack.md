# ADR-0001: TypeScript Monorepo, Pure Scoring Core, Firebase + Cloud Run, and Apple Watch Shortcuts Beta

> **Update (2026-12-22):** The product is now called **Scrimmage**. The ingestion choices here (Apple Shortcuts beta, simulator, manual logging, Strava/Fitbit) are superseded by [ADR-0005](./0005-universal-native-health-hub-watch-only.md): only Apple Health and Health Connect remain.
>
> **Update (2026-12-20):** The public demo (demo host, demo leagues, client demo engine) was removed in favor of staging; see [`remove-demo.md`](../specs/remove-demo.md). Demo references below are historical.

- **Date:** 2026-12-17
- **Status:** `Accepted`
- **Deciders:** NeilJain56, Think Tank Swarm (`product-architect`, `thinker-product`, `thinker-architect`, `thinker-devil`)

## Context

Fantasy Fitness needs:
1. A responsive ESPN Fantasy Football-style experience on desktop and phones with private invite-only leagues and server-authoritative weekly scoring.
2. Real Apple Watch data for early users without waiting months on Apple App Store / HealthKit / Google Health Connect native app reviews.
3. Strict separation of deterministic scoring/matchup math from persistence, HTTP, and UI so fail-if-broken tests run sub-second locally and in native GitHub Actions CI.

## Decision

1. **Runtime & Language:** TypeScript monorepo using **Node.js 22** (with `bun` for fast local workspace install/dev and standard `node` entrypoint `"start": "node apps/api/dist/server.js"` for Cloud Run `--no-build` compatibility, no `Dockerfile`).
2. **Workspace Layout:**
   - `packages/scoring-engine`: Zero-dependency pure TypeScript scoring curves, anti-manipulation Ally Flex rules, league-TZ week bucketing, schedules, playoffs, and stat corrections.
   - `packages/connectors`: Normalized wearable snapshot/workout contracts and adapters (Apple Shortcuts webhook, Manual fallback, Demo simulator; Fitbit/Strava-ready).
   - `apps/api`: Node HTTP/Express API verifying Firebase ID tokens, running `scoring-engine` server-side, and persisting to Firestore.
   - `apps/web`: Mobile-first React + Vite PWA.
3. **Auth & Database:** **Firebase Authentication (Google Sign-In)** + **Firestore Enterprise (Starter Tier)** with audited `firestore.rules` and server-owned `weeklyMatchups` (`allow write: if false` to clients).
4. **Apple Watch Beta Strategy:** Guided **1-tap iPhone Apple Shortcuts HTTP Webhook** with revocable per-user ingest tokens so real Apple Watch HealthKit metrics sync directly from iPhone in the web beta, alongside badged manual logging and a deterministic simulator.
5. **Tooling:** **Biome** (lint/format) and **Vitest** (fail-if-broken unit/integration tests) wired natively in `.github/workflows/ci.yml`.

## Alternatives Considered

1. **Expo / React Native Mobile First:** Rejected for v1 because native HealthKit/Health Connect builds, TestFlight/App Store approvals, and slow CI feedback delay launching the core league loop; our normalized ingest API allows dropping in a native companion later without rewriting domain or backend logic.
2. **External Postgres / Custom JWT Auth:** Rejected because Firebase Auth + Firestore Starter Tier fits our connected Google Cloud environment cleanly with zero custom password/session auth risk.

## Consequences

- **Positive:** Fast iteration via web PWA, zero App Store gate to test real Apple Watch data via Shortcuts, 100% deterministic unit-testable domain engine, and clean Cloud Run deployment.
- **Trade-offs / Risks:** Apple Watch users perform a one-time ~60-second Shortcut setup during beta (mitigated via guided copy/paste setup inside the web app); automated background sync arrives in v2 native companion.
- **Follow-up Actions:** Update [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) and scaffold workspaces in `stack/mvp/01-docs-scaffold`.
