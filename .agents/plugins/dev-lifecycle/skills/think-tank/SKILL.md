---
name: think-tank
description: >-
  Runs a parallel 3-thinker deliberation swarm (thinker-product,
  thinker-architect, thinker-devil) led by product-architect before coding any
  non-trivial feature. Converges the strongest solution into docs/specs/<slug>.md
  and decides between a Single PR or GitHub Stacked PRs for large problems.
---

# Stage 1: Think Tank Swarm & Problem Decomposition

Never let a single agent lock onto the first solution for a big or ambiguous
idea. Run a fast, structured multi-perspective deliberation first, then break
large problems into small stacked PRs.

## 1. Spawn the Think Tank (Parallel · Read-Only)

Using Antigravity's `swarm` (`workspace: "inherit"`, omitting `model` to inherit
default) or parallel `invoke_subagent` fallback, spawn three read-only thinkers
with the current repo context (`docs/PRD.md`, `docs/ARCHITECTURE.md`,
`docs/MILESTONES.md`, and the user's idea):

1. **`thinker-product`** — Champions user value, Fantasy Fitness gameplay feel,
   clarity of scope, and real-world user edge cases.
2. **`thinker-architect`** — Champions clean boundaries, data models, scoring
   determinism, stack fit, and testability.
3. **`thinker-devil`** — Devil's advocate: challenges hidden assumptions, hunts
   for simpler alternatives, spots failure modes, and flags over-engineering.

## 2. Deliberate & Converge

1. Collect all three initial proposals.
2. If the thinkers disagree materially on design, trade-offs, or scope, run
   **1–2 short cross-critique rounds** (via `send_message` or `swarm` board) so
   they resolve tensions directly rather than papering over them.
3. Using the [product-architect](../../agents/product-architect.md) persona and
   [spec-and-docs](../spec-and-docs/SKILL.md), synthesize the winning design
   into `docs/specs/<slug>.md` (plus `docs/adr/000N-<slug>.md` if making a
   stack or major boundary choice).
4. Kill finished Think Tank workers via `swarm(action="kill")` if `swarm` was
   used.

## 3. Single PR vs. GitHub Stacked PRs

Before handing off to Development, decide PR sizing explicitly in the spec:
- **Single PR (`feat/<slug>`):** Cohesive change that touches one logical slice
  and stays easy to test and review in one PR.
- **GitHub Stacked PRs (`stack/<slug>/01-<slice>`, `02-<slice>`, ...):** Any
  large feature spanning multiple layers (e.g., domain engine + persistence/API +
  UI + external provider). Break it into ordered, independently testable slices:
  - Slice `01`: targets `--base main` (e.g., core schema + pure engine + unit tests)
  - Slice `02`: branches off `stack/<slug>/01-...` and targets `--base stack/<slug>/01-...`
  - Slice `0N`: branches off slice `0(N-1)` and targets `--base stack/<slug>/0(N-1)-...`
- Ask the user ONLY if genuine product/architecture ambiguity cannot be resolved
  safely from the Think Tank deliberation.
