---
name: review-swarm
description: >-
  Spawns a parallel read-only Reviewing Swarm (reviewer-spec, reviewer-security,
  reviewer-qa, plus reviewer-design on UI PRs) via Antigravity swarm or
  subagents and loops fixes through Dev and QA up to 5 rounds until unanimous
  approval. Use after QA passes on any PR or stack slice before pushing.
---

# Reviewing Swarm Loop

Audit every non-trivial PR or stack slice from independent read-only lenses in
parallel, iterating with Dev and QA until all reviewers approve.

## 1. Reviewers & Lenses

Read [code-reviewer.md](../../agents/code-reviewer.md) (and
[design-director.md](../../agents/design-director.md) when UI files changed) and
launch read-only reviewers concurrently (`workspace: "inherit"`, omitting `model`
so workers inherit your default model):

1. **`reviewer-spec`** — **Spec & Logic:** Checks adherence to
   `docs/specs/<slug>.md` (and assigned stack slice scope), domain/scoring
   correctness, edge cases, and clean simplicity.
2. **`reviewer-security`** — **Security & Data Integrity:** Checks auth/authz,
   secret/`.env` hygiene, input validation, injection risks, webhook checks, and
   server-authoritative/idempotent data integrity.
3. **`reviewer-qa`** — **Tests & Maintainability:** Audits **fail-if-broken
   test quality** (rejects hollow mocks or weak assertions), checks native CI
   parity, catches dead code, and verifies `docs/` updates.
4. **`reviewer-design` (`designer-critic`, Mandatory When UI Changes)** — **Design
   & Visual Craft:** Spawned on every PR touching `apps/web/` or visual assets;
   audits desktop (`1280x800`) and mobile (`390x844`) `browser` screenshots +
   CSS/JSX against `docs/DESIGN.md` and Anti-AI-Slop rules.

Pass every reviewer only factual context:
- Repo root, `git diff <base>...HEAD`, `git status`, and changed file list
- Linked mini-spec (`docs/specs/<slug>.md`) + active stack slice (if stacked)
- For `reviewer-design`: `docs/DESIGN.md` + host-verified screenshot path(s)
- Their single assigned lens and [code-reviewer.md](../../agents/code-reviewer.md)

## 2. How to Spawn (Swarm-First, Subagent Fallback)

- **Active `swarm` (or `/swarm`):** Spawn `reviewer-spec`, `reviewer-security`,
  `reviewer-qa` (and `reviewer-design` on UI PRs) via
  `swarm(action="add", workspace="inherit")`.
- **No active `swarm`:** Define read-only subagents (`enable_write_tools: false`)
  from [code-reviewer.md](../../agents/code-reviewer.md) (and
  [design-director.md](../../agents/design-director.md) for UI PRs) and launch all
  reviewers in parallel in one `invoke_subagent` call (`Model: "inherit"`,
  `Workspace: "inherit"`).

## 3. Iterate Until Unanimous Approval (Up to 5 Rounds)

1. Wait for all active reviewers (3 non-UI, 4 UI) to report.
2. **`APPROVE` Gate:** Proceed ONLY when all active reviewers return `APPROVE` (zero
   `Blocker` and zero `Major` findings).
3. **Iteration Loop:** If ANY reviewer returns `REQUEST_CHANGES`:
   - Send every `Blocker` and `Major` finding to `dev-engineer` to fix (adding a
     fail-if-broken regression test where applicable).
   - Run `qa-tester` to confirm tests/builds stay green—and whenever UI files
     (`apps/web/`) changed, recapture updated desktop (`1280x800`) and mobile
     (`390x844`) production-build `browser` screenshots before `reviewer-design`
     re-audits.
   - Re-run the Reviewing Swarm against the updated diff (up to **5 rounds**;
     escalate unresolved blockers to the user after round 5).
4. **Cleanup:** Kill finished reviewer swarm workers via `swarm(action="kill")`
   once approved.
