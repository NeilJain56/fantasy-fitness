# Fantasy Fitness — Milestones

## Current Focus

- **Active Milestone:** Milestone 3 — Connectors, Private Leagues, Web PWA & Deploy (`done` — `PR #14` merged `23e5bf8`, `stack/mvp/05-web-mvp-deploy` ready)
- **Next Up:** Live Google Cloud Starter Tier ToS confirmation -> Firebase Web App + Cloud Run (`us-east1`) deploy (queued for user sign-off in final TODOs)

---

## Milestone 0: Prompt-First Antigravity Dev Lifecycle Harness (`done` — PR #2)

- [x] Repo baseline (`.gitignore`, `README.md`, living `docs/`, `docs/METRICS.md`)
- [x] Prompt-first Antigravity plugin (`.agents/plugins/dev-lifecycle/`)
  - [x] Always-on workflow & guardrails (`rules/AGENTS.md` — `AUTO_MERGE_ON_GREEN`)
  - [x] 5 Team personas (`product-architect`, `dev-engineer`, `qa-tester`, `code-reviewer`, `metrics-analyst`)
  - [x] 7 Workflow skills (`idea-to-pr`, `think-tank`, `dev-and-qa-flow`, `review-swarm`, `cve-patching`, `workflow-retro`, `spec-and-docs`)
- [x] PR template & native GitHub CI + CVE auto-merge (`.github/workflows/ci.yml`)
- [x] Rebased cleanly onto `main` and squash-merged PR #2 (`78a05e7`)

## Milestone 1: PRD, Stack ADR, & Workspace Scaffold (`done` — PR #5)

- [x] Stage 1 Think Tank deliberation + user decisions locked in `docs/PRD.md`
- [x] Record tech stack decision in `docs/adr/0001-tech-stack.md` and update `docs/ARCHITECTURE.md`
- [x] Scaffold TypeScript workspaces (`bun` + Node 22 + Biome + Vitest) with fail-if-broken tests (`f55ef4f`)

## Milestone 2: Core Scoring & Matchup Engine (`done` — PR #12)

- [x] Implement pure `packages/scoring-engine` (Steps, Sleep bell curve, Zone 2, Active Mins, Streak, Cardio Trend, Weekly Ally Flex, TZ/DST weeks, League Median, Stat Corrections, Playoffs) (`70c09af`)

## Milestone 3: Connectors, Private Leagues, Web PWA & Deploy (`done`)

- [x] `stack/mvp/03-connectors-ingest`: Apple Shortcuts webhook + Simulator/Manual + idempotent API ingestion (`d09f796`, PR #13)
- [x] `stack/mvp/04-leagues-rules`: Private leagues, invites, versioned rulesets, audited `firestore.rules` (`5/5`, `23e5bf8`, PR #14)
- [x] `stack/mvp/05-web-mvp-deploy`: ESPN-style dark sports broadcast PWA, static SPA serving, and desktop/mobile `browser` E2E QA (live Cloud Run deploy queued under User TODOs pending Starter Tier ToS confirmation)
