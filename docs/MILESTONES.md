# Fantasy Fitness — Milestones

## Current Focus

- **Active Milestone:** Milestone 4 — Broadcast Design Team & Official Fantasy Football UI (`done` — `PR #17` merged `e5bd146`, `feat/fantasy-football-ui-revamp` ready for merge & live redeploy)
- **Latest Production Release:** Fantasy Fitness v1 MVP (`PR #15` `62e1635`, `PR #16` `d03e486`, `PR #17` `e5bd146`) on `main` + live on Google Cloud Run (`us-east1`, `https://fantasy-fitness.cloud.run`)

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

## Milestone 3: Connectors, Private Leagues, Web PWA & Live Cloud Deploy (`done` — PR #13..#16)

- [x] `stack/mvp/03-connectors-ingest`: Apple Shortcuts webhook + Simulator/Manual + idempotent API ingestion (`d09f796`, PR #13)
- [x] `stack/mvp/04-leagues-rules`: Private leagues, invites, versioned rulesets, audited `firestore.rules` (`5/5`, `23e5bf8`, PR #14)
- [x] `stack/mvp/05-web-mvp-deploy`: React/Vite PWA, hardened static SPA serving, and desktop/mobile `browser` E2E QA (`62e1635`, PR #15)
- [x] `chore/cloud-run-gcloudignore` + Live Google Cloud Run (`us-east1`), Firebase Auth Google Sign-In, `fantasy-fitness-db`, and `https://fantasy-fitness.cloud.run` (`d03e486`, PR #16)

## Milestone 4: Broadcast Design Team & Official Fantasy Football UI (`done`)

- [x] Add `design-director` / `design-studio`, `reviewer-design` lens, and living [`docs/DESIGN.md`](./DESIGN.md) (`feat/design-team-and-spec`, PR #17 `e5bd146`)
- [x] Revamp `apps/web/` to authentic ESPN/NFL Fantasy broadcast UI and verify via `browser` QA + 4-lens Reviewing Swarm (`feat/fantasy-football-ui-revamp`, PR #18)

## Milestone 5: Real-World Usable MVP (`done` — Stacked PRs #19, #20, & Slice 03)

- [x] `stack/usable-mvp/01-connectors-sync` (PR #19 `5559ba8`): Health Auto Export webhook connector (`512 KiB`), CSV/JSON `parseHealthImportText`, `POST /api/ingest/test`, and `clearManualWorkoutDates`
- [x] `stack/usable-mvp/02-league-lifecycle` (PR #20 `c503d96`): Public unauthenticated invite preview, deterministic `lockedSchedule` protection, pre-season team/league editing, leave/delete ACL cleanup, post-lock `cheeringForMe` metadata, and Starter-Tier Firestore write guard
- [x] `stack/usable-mvp/03-web-usable-mvp`: Mobile redirect auth fallback, `/?join=<code>` invite ticket, 0-league Launchpad, Pre-Season League Lobby, wired `GET /api/me/metrics` 7-day ledger, 3-path Watch onboarding selector (Apple Watch, iPhone Apple Health bridge, Android/Web backfill), Sleep `hrs/min` + VO2/RHR, Ally countdown + Cheer Squad + Scoring Rules modal, Monday start picker + timezone selector, and live Cloud Run redeploy
