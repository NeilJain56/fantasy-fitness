---
name: design-studio
description: >-
  Coordinates the Broadcast Design Team (`designer-lead` and `designer-critic`)
  against docs/DESIGN.md whenever a feature touches apps/web/ or visual styling:
  produces a pre-dev UI blueprint before Dev codes and runs a post-dev visual
  audit on real desktop/mobile browser screenshots up to 5 rounds.
---

# Design Studio — Spec-Driven UI Craft Loop

Ensure every UI change ships with deliberate **ESPN / NFL Fantasy sports broadcast craft** backed by [`docs/DESIGN.md`](../../../../../docs/DESIGN.md) rather than generic dark-card scaffolding.

## Phase A: Pre-Dev UI Blueprint (`designer-lead`)

Before `dev-engineer` writes or edits UI components in `apps/web/`:

1. Invoke [design-director](../../agents/design-director.md) as `designer-lead` (or `/swarm` worker) with `docs/DESIGN.md`, the linked mini-spec (`docs/specs/<slug>.md`), and target components under `apps/web/src/`.
2. Have `designer-lead` produce a concrete UI blueprint covering:
   - Broadcast light-canvas + obsidian-header hierarchy, module density, and tabular alignment
   - Exact desktop (`>= 768px`) and mobile (`390x844`) responsive adaptations and touch targets (`>= 44px`)
   - Required empty, bye-week, playoff, locked, and signed-in vs. demo states
   - Any new tokens or shared UI rules to document in `docs/DESIGN.md` (either updated directly by `designer-lead` if write-enabled, or applied by `product-architect`/coordinator before Dev starts)
3. Pass that blueprint alongside `docs/specs/<slug>.md` and `docs/DESIGN.md` to `dev-engineer`.

## Phase B: Post-Dev Visual Audit Loop (`designer-critic`)

Once `dev-engineer` builds the UI and `qa-tester` captures **desktop (`1280x800`) and mobile (`390x844`) `browser` screenshots** of the running production build:

1. Invoke strictly read-only [design-director](../../agents/design-director.md) as `designer-critic` with:
   - Host-verified screenshot file path(s) from the `browser` QA run
   - `docs/DESIGN.md`
   - `git diff <base>...HEAD` and changed `apps/web/` files
2. `designer-critic` must inspect the screenshots via `view_file` and verify compliance against every section of `docs/DESIGN.md`—especially the **Mandatory Fantasy Football Patterns**, **Typography / Tabular Numerals**, and **Anti-AI-Slop Rules**.
3. **Iterate Until Approved (Up to 5 Rounds):**
   - **If `REQUEST_CHANGES`:** Route exact visual findings back to `dev-engineer` -> rebuild -> re-run `qa-tester` + fresh `browser` screenshots -> re-audit with `designer-critic` (up to **5 rounds**).
   - **If `APPROVE`:** Proceed cleanly to the Reviewing Swarm (`reviewer-design` lens participates in the 4-lens gate).
