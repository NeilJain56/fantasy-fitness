# Fantasy Fitness Engineering & AI Operating Rules

This repository is built to be **idea-driven and self-improving**: you bring product ideas or bug reports, and every change passes through a deterministic spec, test, patch, verification, and learning loop.

## 1. Core Operating Loop

1. **Frame the vertical slice**: Map any new idea or bug report to [docs/VISION.md](docs/VISION.md) and [docs/BACKLOG.md](docs/BACKLOG.md). If the change alters system boundaries, data schemas, or wearable/cloud contracts, write an ADR in `docs/adr/` first using [docs/adr/0000-template.md](docs/adr/0000-template.md).
2. **Test first**: Write failing unit tests—and `fast-check` property tests for scoring, scheduling, or standings math—before implementing the change. Bug fixes require a failing regression test first.
3. **Make minimal, clean patches**: Work on a dedicated feature branch (`feat/...`, `fix/...`, `chore/...`). Keep PRs focused on a single cohesive slice. Never push directly to `main`.
4. **Run the full verification gate**: `npm run verify` must pass (`format:check`, `lint`, `arch:check`, `typecheck`, `test:coverage`, `build`) before committing or opening a PR.
5. **Learn & compound**: When a bug, review comment, or tool pitfall surfaces, follow `.agents/skills/retrospective-learn/SKILL.md`: log it in [docs/LEARNINGS.md](docs/LEARNINGS.md) and convert recurring lessons into automated tests, architecture checks, or skill updates.

## 2. Architecture & Dependency Direction

Keep layers strictly decoupled so domain logic stays pure, fast, and portable across web, API, and future iOS/Android mobile apps (`npm run arch:check` enforces these rules automatically):

- `src/domain/**`: **Pure TypeScript core.** Scoring rules, validation invariants, round-robin 1v1 schedule generation, standings, and playoff bracket progression. **Zero** runtime imports from `src/wearables/`, `src/server/`, `src/client/`, Node built-ins with side effects, or external UI/cloud/HTTP frameworks (`react`, `express`, `firebase`, `firebase-admin`).
- `src/wearables/**`: **Wearable normalization adapters.** Translates provider payloads (Apple Watch / HealthKit / Shortcuts, Whoop, Garmin, Fitbit, Oura) into normalized `src/domain` types. May import only `src/domain/**` and pure validation utilities.
- `src/server/**` (future): **HTTP API, auth verification, OAuth webhooks, and persistence orchestration.** Depends inward on `src/domain/**` and `src/wearables/**`. Never imports `src/client/**`.
- `src/client/**` (future): **Web / mobile UI.** Depends on `src/domain/**` and client API/SDK wrappers. Never imports `src/server/**`.

## 3. Code Quality & Performance Standards

- **Strict TypeScript**: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, and `verbatimModuleSyntax` are mandatory. Never use `any`, `@ts-ignore`, or unguarded type assertions (`as Foo`) on external inputs.
- **Explicit error handling**: Validate all external data (wearable webhooks, Apple Health JSON exports, HTTP payloads, Firestore docs) at module boundaries. Never swallow errors with empty `catch {}` blocks.
- **Performance by default**:
  - Keep `src/domain` functions pure, allocation-light, and O(N) / O(N log N) where practical so weekly recalculations stay sub-millisecond.
  - Avoid adding runtime dependencies unless clearly justified in a PR; prefer small, auditable standard-library or pure-TS implementations.
- **Maintainability**: Keep modules focused, functions short, and naming consistent with domain terminology (`league`, `matchup`, `playoffCutoff`, `regularSeasonWeeks`, `dailySnapshot`).

## 4. Testing & Patching Discipline

- **Unit + Property tests**: Every public domain function needs deterministic edge-case tests plus `fast-check` invariants (monotonicity, bounds, determinism, no NaN/Infinity, schedule fairness).
- **Coverage floor**: `vitest.config.ts` enforces >= 90% lines/functions/statements and >= 85% branches across `src/`. Never lower thresholds to pass a PR.
- **Repo health checks**: `npm run arch:check` validates layer boundaries, skill frontmatter, hook/environment JSON integrity, and `AGENTS.md` size limits (`<= 24 KB`).

## 5. Security & Cloud Hygiene

- **No secrets in git**: Never commit `.env*`, API tokens, OAuth client secrets, `firebase-applet-config.json`, or `.firebaserc`.
- **Cloud changes**: When adding Firebase Auth or Firestore collections later, keep `firebase-blueprint.json` and `firestore.rules` synchronized and independently audited before deployment.
