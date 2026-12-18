# Fantasy Fitness — Milestones

## Current Focus

- **Active Milestone:** Milestone 3 — Connectors, Private Leagues, Web PWA & Deploy (`in_progress` — `stack/mvp/04-leagues-rules`)
- **Next Up:** `stack/mvp/05-web-mvp-deploy` (ESPN-style Web PWA, browser E2E QA, & Cloud Run deploy)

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

## Milestone 3: Connectors, Private Leagues, Web PWA & Deploy (`in_progress` — Slice 4)

- [x] `stack/mvp/03-connectors-ingest`: Apple Shortcuts webhook + Simulator/Manual + idempotent API ingestion (`d09f796`)
- [x] `stack/mvp/04-leagues-rules`: Private leagues, invites, versioned rulesets, audited `firestore.rules`
- [ ] `stack/mvp/05-web-mvp-deploy`: ESPN-style PWA, `browser` E2E QA, and Cloud Run deploy
