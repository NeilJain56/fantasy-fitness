---
name: review-swarm
description: >-
  Spawns a parallel 3-lens read-only Reviewing Swarm (reviewer-spec,
  reviewer-security, reviewer-qa) via Antigravity swarm or subagents and loops
  fixes through Dev and QA up to 5 rounds until all reviewers approve. Use
  after QA passes on any PR or stack slice before pushing.
---

# Reviewing Swarm Loop

Audit every non-trivial PR or stack slice from three independent read-only
lenses in parallel, iterating with Dev and QA until all three approve.

## 1. Reviewers & Lenses

Read [code-reviewer.md](../../agents/code-reviewer.md) and launch three
read-only reviewers concurrently (`workspace: "inherit"`, omitting `model` so
workers inherit your default model):

1. **`reviewer-spec`** — **Spec & Logic:** Checks adherence to
   `docs/specs/<slug>.md` (and assigned stack slice scope), domain/scoring
   correctness, edge cases, and clean simplicity.
2. **`reviewer-security`** — **Security & Data Integrity:** Checks auth/authz,
   secret/`.env` hygiene, input validation, injection risks, webhook checks, and
   server-authoritative/idempotent data integrity.
3. **`reviewer-qa`** — **Tests & Maintainability:** Audits **fail-if-broken
   test quality** (rejects hollow mocks or weak assertions), checks native CI
   parity, catches dead code, and verifies `docs/` updates.

Pass every reviewer only factual context:
- Repo root, `git diff <base>...HEAD`, `git status`, and changed file list
- Linked mini-spec (`docs/specs/<slug>.md`) + active stack slice (if stacked)
- Their single assigned lens and [code-reviewer.md](../../agents/code-reviewer.md)

## 2. How to Spawn (Swarm-First, Subagent Fallback)

- **Active `swarm` (or `/swarm`):** Spawn `reviewer-spec`, `reviewer-security`,
  and `reviewer-qa` via `swarm(action="add", workspace="inherit")`.
- **No active `swarm`:** Define read-only subagent (`enable_write_tools: false`)
  from [code-reviewer.md](../../agents/code-reviewer.md) and launch all three
  in parallel in one `invoke_subagent` call (`Model: "inherit"`,
  `Workspace: "inherit"`).

## 3. Iterate Until Unanimous Approval (Up to 5 Rounds)

1. Wait for all three reviewers to report.
2. **`APPROVE` Gate:** Proceed ONLY when all three return `APPROVE` (zero
   `Blocker` and zero `Major` findings).
3. **Iteration Loop:** If ANY reviewer returns `REQUEST_CHANGES`:
   - Send every `Blocker` and `Major` finding to `dev-engineer` to fix (adding a
     fail-if-broken regression test where applicable).
   - Run `qa-tester` to confirm tests/builds stay green.
   - Re-run the Reviewing Swarm against the updated diff (up to **5 rounds**;
     escalate unresolved blockers to the user after round 5).
4. **Cleanup:** Kill finished reviewer swarm workers via `swarm(action="kill")`
   once approved.
