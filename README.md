# Scrimmage

A weekly-matchup fantasy sports league scored by real workouts. Prod lives at [playscrimmage.com](https://playscrimmage.com) (app at `app.playscrimmage.com`); internal staging runs on `fantasyfitness.club`. The product was formerly called Fantasy Fitness, which survives only in internal identifiers (`club.fantasyfitness.app`, `@fantasy-fitness/*`, Cloud Run services, Firestore databases).

This repository is organized in two parts:
1. **Prompt-First Antigravity Dev Lifecycle** ([`.agents/plugins/dev-lifecycle/`](./.agents/plugins/dev-lifecycle/plugin.json)): Native Antigravity rules, skills, and specialized AI teams (`product-architect`, `design-director`, `dev-engineer`, `qa-tester`, `code-reviewer`, `metrics-analyst`) that take ideas through Think Tank deliberation, Broadcast Design blueprints/audits, Stacked PRs, fail-if-broken tests, 3/4-lens review, native CI, and automatic merge.
2. **Application Codebase** *(Milestone 7 & Milestone 9 complete — Milestone 8 domain migration in progress — see [`docs/specs/marketing-frontsite.md`](./docs/specs/marketing-frontsite.md) & [`docs/DESIGN.md`](./docs/DESIGN.md))*:
   - [`packages/scoring-engine`](./packages/scoring-engine/package.json): Pure TypeScript scoring rules, Ally Flex anti-manipulation invariants, and weekly schedule math
   - [`packages/connectors`](./packages/connectors/package.json): Wearable ingestion adapter contracts (Apple Watch, Garmin, Pixel Watch, Strava, Fitbit, Shortcuts beta, Manual, Simulator)
   - [`apps/api`](./apps/api/package.json): Cloud Run Node 26 HTTP API
   - [`apps/web`](./apps/web/package.json): ESPN-inspired mobile-first PWA
   - [`apps/mobile`](./apps/mobile/package.json): Capacitor 9 iOS & Android companion shell (beta)
   - [`apps/marketing`](./apps/marketing/package.json): Zero-runtime-dependency broadcast marketing front-site (live on Cloud Run as `fantasy-fitness-site` at [`https://get-fantasy-fitness.cloud.run`](https://get-fantasy-fitness.cloud.run), pointing to `https://fantasy-fitness.cloud.run`; `join-fantasy-fitness.cloud.run` was rejected because `join` is prohibited in `.cloud.run` subdomains; switchable via `APP_BASE_URL` with zero rebuild; defaults to `https://app.playscrimmage.com`)

## Living Documentation

- [Product Requirements (`docs/PRD.md`)](./docs/PRD.md)
- [Broadcast Design System (`docs/DESIGN.md`)](./docs/DESIGN.md)
- [Architecture (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)
- [ADRs Index (`docs/adr/README.md`)](./docs/adr/README.md)
- [ADR-0001: Tech Stack (`docs/adr/0001-tech-stack.md`)](./docs/adr/0001-tech-stack.md)
- [ADR-0002: Web PWA Canonical Strategy & Native Companion Blueprint (`docs/adr/0002-web-pwa-canonical-and-native-companion-blueprint.md`)](./docs/adr/0002-web-pwa-canonical-and-native-companion-blueprint.md)
- [ADR-0003: Seamless Native Watch Onboarding via Capacitor (`docs/adr/0003-seamless-native-watch-onboarding-capacitor.md`)](./docs/adr/0003-seamless-native-watch-onboarding-capacitor.md)
- [ADR-0004: Standalone Broadcast Marketing Site Architecture (`docs/adr/0004-standalone-marketing-site-architecture.md`)](./docs/adr/0004-standalone-marketing-site-architecture.md)
- [Specs Index (`docs/specs/README.md`)](./docs/specs/README.md)
- [Broadcast Marketing Front-Site Spec (`docs/specs/marketing-frontsite.md`)](./docs/specs/marketing-frontsite.md)
- [Seamless 3-Watch Onboarding Spec (`docs/specs/seamless-watch-onboarding.md`)](./docs/specs/seamless-watch-onboarding.md)
- [Beta-Ready PMF v2 Spec & 4-PR Stack (`docs/specs/beta-pmf-v2.md`)](./docs/specs/beta-pmf-v2.md)
- [MVP Feature Spec & 5-PR Stack (`docs/specs/fantasy-fitness-mvp.md`)](./docs/specs/fantasy-fitness-mvp.md)
- [Milestones & Focus (`docs/MILESTONES.md`)](./docs/MILESTONES.md)
- [Flow Metrics & Workflow Evolution (`docs/METRICS.md`)](./docs/METRICS.md)