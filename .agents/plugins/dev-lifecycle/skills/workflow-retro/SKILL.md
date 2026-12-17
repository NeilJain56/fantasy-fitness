---
name: workflow-retro
description: >-
  Runs the Metrics & Workflow Retro Team (metrics-analyst) to measure agent flow
  effectiveness in docs/METRICS.md and automatically make surgical, right-sized
  workflow improvements (adding nuance OR simplifying/removing over-prescriptive
  prompts for freer thinking) via a reviewed chore/workflow-retro PR.
---

# Metrics & Right-Sized Workflow Retro

Keep our Antigravity development lifecycle self-evaluating so friction, weak
outputs, or bloated prompts get fixed automatically.

## 1. When to Run

- **Quick Scorecard Update (Every shipped PR or stack):** Append one concise row
  to `docs/METRICS.md` recording PR/Stack ID, Dev <-> QA rounds, Review Swarm
  rounds, first-pass CI status (`pass`/`fail`), escalations, and notes.
- **Full Workflow Retro (Automatic Trigger):** Invoke
  [metrics-analyst](../../agents/metrics-analyst.md) whenever ANY of these holds:
  1. A human escalation occurred (`> 5` QA or Review rounds).
  2. Any PR required `> 3` Dev <-> QA or Reviewing Swarm rounds.
  3. Native GitHub CI failed after local QA passed, or a post-merge bug PR was
     needed.
  4. Roughly every 5 shipped PRs as a scheduled health check.
  5. The user explicitly asks to evaluate or tune the workflow.

## 2. Diagnose & Right-Size the Change

Have [metrics-analyst](../../agents/metrics-analyst.md) inspect `docs/METRICS.md`,
recent `gh pr list` / `gh run list` outcomes, and `.agents/plugins/dev-lifecycle/`
files. Decide the **minimum effective change**:
- **Do nothing** if metrics are healthy (`<= 2` rework rounds, high first-pass
  CI, zero escaped defects).
- **Add targeted nuance** if an agent repeatedly missed a specific boundary, test
  type, or CI requirement.
- **Remove complexity / prune prompts** if prompts feel overly rigid, repetitive,
  or noisy—freeing agents to think more flexibly and cut wasted turns.
- **Adjust handoffs/flow** if a structural bottleneck keeps appearing (e.g.,
  smaller stack slices or clearer Think Tank output).

## 3. Anti-Goodhart Gate & Delivery

- **Never game metrics:** Never boost speed by weakening fail-if-broken tests,
  skipping QA `browser` checks, disabling CVE gates, or loosening `APPROVE`.
- If changes are warranted:
  1. Branch `chore/workflow-retro-<slug>` from `main`.
  2. Apply the surgical edits to `.agents/plugins/dev-lifecycle/` and record the
     rationale in `docs/METRICS.md`'s **Workflow Evolution Log**.
  3. Run [review-swarm](../review-swarm/SKILL.md) to verify the prompt change is
     coherent, non-contradictory, and link-safe.
  4. Push and open a concise PR to `main` (never push directly to `main`).
