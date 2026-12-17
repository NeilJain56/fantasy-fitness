# Fantasy Fitness

A weekly-matchup fantasy sports league scored by real workouts.

This repository is organized in two parts:
1. **Prompt-First Antigravity Dev Lifecycle** ([`.agents/plugins/dev-lifecycle/`](./.agents/plugins/dev-lifecycle/plugin.json)): Native Antigravity rules, skills, and specialized AI teams that run end-to-end from idea to shipped PR:
   - **Stage 1 Think Tank Swarm (`think-tank` + `product-architect`):** `thinker-product`, `thinker-architect`, and `thinker-devil` deliberate first, converge `docs/specs/<slug>.md`, and split big ideas into **GitHub Stacked PRs**.
   - **Development Team (`dev-engineer`):** Implements each PR/slice with **fail-if-broken regression tests** (`Red -> Green`).
   - **Testing & QA Team (`qa-tester`):** Audits test break-sensitivity, adds edge-case/integration checks, runs full checks + `browser` UI QA, and iterates with Dev up to 5 rounds.
   - **Reviewing Swarm (`code-reviewer`):** 3 parallel read-only lenses (`reviewer-spec`, `reviewer-security`, `reviewer-qa`) loop fixes through Dev + QA (up to 5 rounds) until unanimous `APPROVE`.
   - **Native GitHub CI & Zero-Impact CVE Auto-Merge:** [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs tests natively on all PRs (including `stack/**`) and auto-merges verified patch/minor zero-impact security patches into `main`.
   - **Metrics & Retro Team (`metrics-analyst`):** Tracks flow effectiveness in [`docs/METRICS.md`](./docs/METRICS.md) and ships surgical prompt/workflow improvements (adding nuance or removing rigid prompt bloat).
2. **Application Codebase** *(Part 2 — upcoming)*: Product requirements, architecture, core scoring/matchup engine, and full-stack application.

## Living Documentation

- [Product Requirements (`docs/PRD.md`)](./docs/PRD.md)
- [Architecture (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)
- [Milestones & Focus (`docs/MILESTONES.md`)](./docs/MILESTONES.md)
- [Flow Metrics & Workflow Evolution (`docs/METRICS.md`)](./docs/METRICS.md)
- [Feature Mini-Specs (`docs/specs/`)](./docs/specs/README.md)
- [Architecture Decision Records (`docs/adr/`)](./docs/adr/README.md)