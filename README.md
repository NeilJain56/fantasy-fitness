# Fantasy Fitness

A weekly-matchup fantasy sports league scored by real workouts.

This repository is organized in two parts:
1. **Prompt-First Antigravity Dev Lifecycle** ([`.agents/plugins/dev-lifecycle/`](./.agents/plugins/dev-lifecycle/plugin.json)): Native Antigravity rules, skills, and specialized AI teams (`product-architect`, `design-director`, `dev-engineer`, `qa-tester`, `code-reviewer`, `metrics-analyst`) that take ideas through Think Tank deliberation, Broadcast Design blueprints/audits, Stacked PRs, fail-if-broken tests, 3/4-lens review, native CI, and automatic merge.
2. **Application Codebase** *(MVP v1 live — Milestone 4 UI Broadcast Revamp active — see [`docs/specs/fantasy-fitness-mvp.md`](./docs/specs/fantasy-fitness-mvp.md) & [`docs/DESIGN.md`](./docs/DESIGN.md))*:
   - [`packages/scoring-engine`](./packages/scoring-engine/package.json): Pure TypeScript scoring rules, Ally Flex anti-manipulation invariants, and weekly schedule math
   - [`packages/connectors`](./packages/connectors/package.json): Wearable ingestion adapter contracts (Apple Watch Shortcuts beta, Manual, Simulator)
   - [`apps/api`](./apps/api/package.json): Cloud Run Node 22 HTTP API
   - [`apps/web`](./apps/web/package.json): ESPN-inspired mobile-first PWA

## Living Documentation

- [Product Requirements (`docs/PRD.md`)](./docs/PRD.md)
- [Broadcast Design System (`docs/DESIGN.md`)](./docs/DESIGN.md)
- [Architecture (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)
- [ADR-0001: Tech Stack (`docs/adr/0001-tech-stack.md`)](./docs/adr/0001-tech-stack.md)
- [MVP Feature Spec & 5-PR Stack (`docs/specs/fantasy-fitness-mvp.md`)](./docs/specs/fantasy-fitness-mvp.md)
- [Milestones & Focus (`docs/MILESTONES.md`)](./docs/MILESTONES.md)
- [Flow Metrics & Workflow Evolution (`docs/METRICS.md`)](./docs/METRICS.md)