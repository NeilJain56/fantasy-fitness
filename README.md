# Fantasy Fitness

Fantasy football for real-life health metrics. Create a league, invite friends, connect your watch (**Apple Watch**, **Whoop**, **Garmin**, **Fitbit**, **Oura**), score points all week from sleep, steps, active minutes, workouts, and recovery, compete in weekly 1v1 matchups, and fight for a spot in the playoffs.

## Self-Sustaining AI Repository Setup

This repository is structured so ideas flow cleanly into high-quality, tested code:

- **[AGENTS.md](AGENTS.md)**: Core engineering rules, architecture boundaries, performance standards, and the continuous learning protocol.
- **[.agents/skills/](.agents/skills/)**: Repeatable workflows for `idea-to-pr`, `patch-and-verify`, `retrospective-learn`, and `wearable-adapter`.
- **[.agents/hooks.json](.agents/hooks.json)**: Pre-tool git safety gate discouraging direct pushes to `main` or destructive resets.
- **[.agents/environment.json](.agents/environment.json)**: Reproducible session bootstrap (`npm ci`).
- **[docs/VISION.md](docs/VISION.md)** & **[docs/BACKLOG.md](docs/BACKLOG.md)**: Living product direction and vertical-slice backlog.
- **[docs/LEARNINGS.md](docs/LEARNINGS.md)** & **[docs/adr/](docs/adr/)**: Pitfall log and Architecture Decision Records.

## Architecture

```text
src/
  domain/      # Pure, zero-dependency rules, types, and invariants
  wearables/   # Device catalog and provider normalization adapters
  index.ts     # Public package entry point
scripts/
  check-architecture.mjs   # Enforces layer boundaries & .agents config health
tests/
  domain/      # Unit + fast-check property tests
  wearables/   # Wearable catalog & adapter tests
  repo/        # Architecture checker & hook safety tests
```

## Quality & Testing Pipeline

Run the full verification gate locally (also enforced by GitHub Actions on every PR):

```bash
npm ci
npm run verify
```

`npm run verify` runs in order:

1. `npm run format:check` — Biome formatting check
2. `npm run lint` — Biome lint rules
3. `npm run arch:check` — Layer boundary, skill frontmatter, and config health checks
4. `npm run typecheck` — Strict TypeScript check (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`)
5. `npm run test:coverage` — Vitest unit & `fast-check` property tests (>= 90% coverage)
6. `npm run build` — Emits compiled JS, `.d.ts`, and source maps to `dist/`

## How to Iterate

1. Drop a raw idea in chat (or via GitHub Issues using the **Product Idea** template).
2. We turn it into the next vertical slice in `docs/BACKLOG.md`, write failing tests first, implement cleanly within layer boundaries, run `npm run verify`, open a PR, and record any lessons in `docs/LEARNINGS.md`.
