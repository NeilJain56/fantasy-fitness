# Feature Mini-Specs

Each non-trivial feature or behavioral change starts with a concise 1-page mini-spec at `docs/specs/<slug>.md` before implementation begins.

## Conventions

- **Naming:** lowercase kebab-case matching the feature slug, e.g., `docs/specs/weekly-matchup-scoring.md`.
- **Template:** Copy from [`.agents/plugins/dev-lifecycle/skills/spec-and-docs/resources/feature-spec-template.md`](../../.agents/plugins/dev-lifecycle/skills/spec-and-docs/resources/feature-spec-template.md).
- **Lifecycle:** Mark `Status: Draft` -> `In Progress` -> `Implemented` (or `Superseded`), and keep acceptance criteria synchronized with tests.

Specs are a historical record of each change. Specs written before the rename say "Fantasy Fitness"; the product is now **Scrimmage**. For current behavior see [`../ARCHITECTURE.md`](../ARCHITECTURE.md).

## Index

- [`fantasy-fitness-mvp.md`](./fantasy-fitness-mvp.md) — MVP v1 (`Implemented`)
- [`usable-mvp.md`](./usable-mvp.md) — Real-World Usable MVP (`Implemented`)
- [`beta-pmf-v2.md`](./beta-pmf-v2.md) — Beta-Ready PMF v2 (`Implemented`)
- [`seamless-watch-onboarding.md`](./seamless-watch-onboarding.md) — Milestone 7: Seamless 3-Watch Onboarding (`Implemented`; fallback rails retired by ADR-0005)
- [`marketing-frontsite.md`](./marketing-frontsite.md) — Milestone 9: Standalone Broadcast Marketing Front-Site (`Implemented`)
- [`league-page-two-tabs.md`](./league-page-two-tabs.md) — Two tabs (Leagues · Settings) + league page sub-tabs (`Implemented`)
- [`four-watch-health-hub-onboarding.md`](./four-watch-health-hub-onboarding.md) — 4-Watch Native Health Hub Onboarding (`Implemented`)
- [`league-aware-navigation.md`](./league-aware-navigation.md) — League-Aware Navigation (`Implemented`; tab bar superseded by `league-page-two-tabs`)
- [`simplified-league-and-settings.md`](./simplified-league-and-settings.md) — Simplified League Tab & Settings Profile (`Implemented`)
- [`mobile-walkthrough-and-modern-ui.md`](./mobile-walkthrough-and-modern-ui.md) — Skippable Setup Walkthrough + Modern App UI (`Implemented`)
- [`remove-demo.md`](./remove-demo.md) — Remove the Public Demo (`Done`)
