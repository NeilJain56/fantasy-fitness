# Fantasy Fitness — Milestones

## Current Focus

- **Active Milestone:** Milestone 0 — Prompt-First Antigravity Dev Lifecycle Harness (`in_progress` — auto-merging PR #2 into `main`)
- **Next Up:** Milestone 1 — Product Requirements (`docs/PRD.md`), Tech Stack ADR (`docs/adr/0001-*.md`), and Workspace Scaffold (`stack/mvp/01-docs-scaffold`)

---

## Milestone 0: Prompt-First Antigravity Dev Lifecycle Harness (`in_progress`)

- [x] Repo baseline (`.gitignore`, `README.md`, living `docs/`, `docs/METRICS.md`)
- [x] Prompt-first Antigravity plugin (`.agents/plugins/dev-lifecycle/`)
  - [x] Always-on workflow & guardrails (`rules/AGENTS.md` — `AUTO_MERGE_ON_GREEN`)
  - [x] 5 Team personas (`product-architect`, `dev-engineer`, `qa-tester`, `code-reviewer`, `metrics-analyst`)
  - [x] 7 Workflow skills (`idea-to-pr`, `think-tank`, `dev-and-qa-flow`, `review-swarm`, `cve-patching`, `workflow-retro`, `spec-and-docs`)
- [x] PR template (with Stack Map & Fail-if-Broken Test Evidence) & native GitHub CI + CVE auto-merge (`.github/workflows/ci.yml`)
- [ ] Squash-merge PR #2 (`chore/dev-lifecycle-harness`) into `main`

## Milestone 1: PRD, Stack ADR, & Architecture (`next`)

- [ ] Nail down v1 requirements in `docs/PRD.md` via Stage 1 Think Tank deliberation
- [ ] Record tech stack decision in `docs/adr/0001-tech-stack.md` and update `docs/ARCHITECTURE.md`
- [ ] Scaffold selected runtime/toolchain and confirm native GitHub CI runs tests on PRs

## Milestone 2: Core Scoring & Matchup Engine (`planned`)

- [ ] Define normalized `WorkoutActivity` & versioned scoring ruleset spec (stacked PRs)
- [ ] Implement pure, deterministic scoring & weekly head-to-head matchup engine with fail-if-broken tests

## Milestone 3: App MVP & Deployment (`planned`)

- [ ] Auth, league creation/invites, workout ingestion, live matchup scoreboard (stacked PRs)
- [ ] End-to-end QA (including interactive `browser` verification) and production deployment
