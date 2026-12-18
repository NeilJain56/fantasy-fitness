# Fantasy Fitness — Prompt-First Dev Lifecycle

## Living Documentation

Orient from these files before designing or changing anything:

- **Product Requirements:** [`docs/PRD.md`](../../../../docs/PRD.md)
- **System Architecture:** [`docs/ARCHITECTURE.md`](../../../../docs/ARCHITECTURE.md)
- **Broadcast Design System:** [`docs/DESIGN.md`](../../../../docs/DESIGN.md)
- **Milestones & Focus:** [`docs/MILESTONES.md`](../../../../docs/MILESTONES.md)
- **Flow Metrics & Retro Log:** [`docs/METRICS.md`](../../../../docs/METRICS.md)
- **Feature Mini-Specs:** [`docs/specs/`](../../../../docs/specs/README.md)
- **Architecture Decision Records:** [`docs/adr/`](../../../../docs/adr/README.md)

## Autonomous Team Workflow (`AUTO_MERGE_ON_GREEN`)

When the user shares an idea, feature request, or bug report, load **`idea-to-pr`** to run the full multi-team Antigravity workflow end-to-end:

1. **Stage 1 Think Tank Swarm (`think-tank`)** — `product-architect` convenes `thinker-product`, `thinker-architect`, and `thinker-devil` to deliberate the best approach, converges `docs/specs/<slug>.md` (+ ADR if needed), and decides: Trivial Fix / Single PR / **GitHub Stacked PRs** for large ideas.
2. **Broadcast Design Team (`design-studio`, UI Changes)** — For any PR touching `apps/web/` or UI surfaces, `designer-lead` translates `docs/specs/<slug>.md` + [`docs/DESIGN.md`](../../../../docs/DESIGN.md) into a layout/token blueprint before Dev writes UI code; after QA captures desktop (`1280x800`) and mobile (`390x844`) `browser` screenshots, read-only `designer-critic` (`reviewer-design`) audits rendered screenshots against `docs/DESIGN.md` and Anti-AI-Slop rules.
3. **Dev <-> QA Iteration Loop (`dev-and-qa-flow`)** — On each branch/slice, `dev-engineer` implements and writes **fail-if-broken regression tests** (Red -> Green proof); `qa-tester` verifies tests catch breaks, adds edge-case tests, runs full checks + `browser` UI QA, and iterates up to 5 rounds until green.
4. **Reviewing Swarm Iteration Loop (`review-swarm`)** — Parallel read-only reviewers (`reviewer-spec`, `reviewer-security`, `reviewer-qa`, plus mandatory `reviewer-design` on UI PRs) audit the diff and loop fixes back to Dev + QA (up to 5 rounds) until unanimous `APPROVE`.
5. **Native CI & Auto-Merge PRs (`idea-to-pr`)** — Push feature or stacked branches, open PR(s) (`--base main` or parent slice branch), wait for native GitHub CI (`Checks`) to pass (fixing any CI failure), and **squash-merge PR(s) into `main` automatically on the user's behalf** (`gh pr merge --squash --delete-branch`). Never ask the user to merge PRs manually.
6. **Zero-Impact CVE Auto-Merge (`cve-patching`)** — Non-breaking patch/minor security-only dependency bumps touching zero app source files with 100% green CI and security sign-off auto-merge directly into `main`; breaking or code-touching CVEs route through Dev/QA + Reviewing Swarm.
7. **Metrics & Right-Sized Retro (`workflow-retro`)** — `metrics-analyst` tracks flow effectiveness in `docs/METRICS.md` and ships surgical `chore/workflow-retro-*` PRs—adding nuance OR trimming over-prescriptive prompts for freer agent thinking—while obeying the **Anti-Goodhart Invariant** (never improve speed by weakening fail-if-broken tests or security/review bars).

## Core Guardrails

- **Ask only on genuine ambiguity:** Record routine defaults in `docs/specs/<slug>.md`; pause for user input only on material product or architecture forks.
- **Protect `main`:** Never push directly to `main` or `master`; every change lands via a verified PR (squash-merged automatically on green CI + unanimous review).
- **Protect secrets:** Never commit `.env` files, API tokens, OAuth secrets, or private keys.
