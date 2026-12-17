# ADR-0001: Layered TypeScript Architecture, Quality Gates, and Wearable Strategy

- **Status**: Accepted
- **Date**: 2026-12-17

## Context

Fantasy Fitness is an iterative, AI-assisted product whose tech stack and exact game rules will evolve as new ideas are tested. Users want both web access and watch integrations across Apple Watch (majority), Whoop, Garmin, Fitbit, and Oura, without getting locked into a brittle prototype.

## Decision

1. **Layered TypeScript Monolith with Automated Boundary Enforcement**:
   - `src/domain/**`: Zero-dependency pure TypeScript domain logic (scoring invariants, 1v1 schedule generation, standings, playoffs).
   - `src/wearables/**`: Normalized device capability catalog and provider adapters depending only on `src/domain/**`.
   - Future `src/server/**` and `src/client/**` layers will depend strictly inward (`npm run arch:check` enforces boundaries in CI).
2. **High-Signal Automated Quality Pipeline (`npm run verify`)**:
   - Biome formatting & linting + custom architecture/agent-health check + strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`) + Vitest unit & `fast-check` property tests with >= 90% coverage thresholds + TypeScript build.
3. **Pragmatic Multi-Wearable Sync Strategy**:
   - Cloud OAuth APIs for Whoop, Garmin, Fitbit, and Oura.
   - Apple Shortcuts / native iOS HealthKit companion bridge for Apple Watch (since browsers cannot read Apple HealthKit directly).
   - Shared canonical `DailyHealthSnapshot` shape so all wearables compete fairly under one scoring engine.
4. **Incremental Delivery**:
   - Set up the self-sustaining repository foundation first, then ship vertical slices via feature-branch PRs rather than building the entire app in one unverified commit.

## Consequences

- **Positive**: Any future web app, Node API, or React Native/Expo mobile companion can directly import `src/domain` and `src/wearables` with deterministic tests and zero rewrites. AI sessions start with clear invariants and automated guardrails.
- **Trade-offs**: Native background Apple Watch syncing requires a later iOS companion or Shortcut bridge; web-only v1 will rely on cloud OAuth + Shortcut/simulator sync for Apple Watch.

## Verification

- `scripts/check-architecture.mjs` (`npm run arch:check`) enforces import boundaries, skill YAML frontmatter, hook/env JSON validity, and `AGENTS.md` size limits on every commit and PR via `.github/workflows/ci.yml`.
