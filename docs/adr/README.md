# Architecture Decision Records (ADRs)

Significant technical, architectural, and stack choices are captured as numbered Architecture Decision Records in this directory.

## Conventions

- **Naming:** zero-padded 4-digit sequence + kebab-case slug, e.g., `docs/adr/0001-tech-stack.md`.
- **Template:** Copy from [`.agents/plugins/dev-lifecycle/skills/spec-and-docs/resources/adr-template.md`](../../.agents/plugins/dev-lifecycle/skills/spec-and-docs/resources/adr-template.md).
- **Immutability:** Once `Accepted`, treat an ADR as historical record; if superseded later, create a new ADR and mark the old one `Superseded by ADR-000M`.

ADRs written before the rename say "Fantasy Fitness"; the product is now **Scrimmage**.

## Index

- [`0001-tech-stack.md`](./0001-tech-stack.md) — Core Tech Stack (`Accepted`; ingestion superseded by ADR-0005)
- [`0002-web-pwa-canonical-and-native-companion-blueprint.md`](./0002-web-pwa-canonical-and-native-companion-blueprint.md) — Web PWA Canonical Strategy & Native Companion Blueprint (`Accepted`; partly superseded by ADR-0003 and ADR-0005)
- [`0003-seamless-native-watch-onboarding-capacitor.md`](./0003-seamless-native-watch-onboarding-capacitor.md) — Seamless Native Watch Onboarding via Capacitor (`Accepted`)
- [`0004-standalone-marketing-site-architecture.md`](./0004-standalone-marketing-site-architecture.md) — Standalone Zero-Runtime-Dependency Marketing Site (`Accepted`; now served by the API service on the apex)
- [`0005-universal-native-health-hub-watch-only.md`](./0005-universal-native-health-hub-watch-only.md) — Universal Native Health Hub & Watch-Only Ingestion (`Accepted`)

