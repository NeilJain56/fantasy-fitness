---
name: spec-and-docs
description: >-
  Guides maintaining living project documentation (docs/PRD.md,
  docs/ARCHITECTURE.md, docs/MILESTONES.md, docs/METRICS.md), writing 1-page
  feature mini-specs in docs/specs/ (with PR Stack Breakdown and Fail-if-Broken
  Test Plan), and recording ADRs in docs/adr/. Use before starting any
  non-trivial feature or architecture change.
---

# Specs & Living Documentation

Keep product intent, stack decomposition, acceptance criteria, and metrics
crisp so any Antigravity team can pick up work cleanly.

## Artifact Map

| Document | Location | When to Update |
| :--- | :--- | :--- |
| **Product Requirements** | `docs/PRD.md` | New personas, core league loops, v1 scope shifts |
| **Architecture** | `docs/ARCHITECTURE.md` | Tech stack, repo layout, data model, auth, deployment changes |
| **Milestones** | `docs/MILESTONES.md` | Starting, completing, or reprioritizing milestones |
| **Flow Metrics & Retro Log** | `docs/METRICS.md` | After every shipped PR/stack and during workflow retros |
| **Feature Mini-Spec** | `docs/specs/<slug>.md` | Before implementing any non-trivial feature or bug fix |
| **Architecture Decision Record** | `docs/adr/000N-<slug>.md` | Major stack, database, auth, or integration trade-offs |

## Writing a Feature Mini-Spec

1. Pick a short kebab-case slug (e.g., `weekly-matchup-scoring`).
2. Follow [feature-spec-template.md](./resources/feature-spec-template.md) and
   save to `docs/specs/<slug>.md`.
3. Include **Fail-if-Broken Test Plan** and, for large features, **PR Stack
   Breakdown** (each slice's branch, base branch, scope, and independent tests).
4. Flip `Status` from `Draft` to `Implemented` when the PR (or final stack slice)
   ships.

## Writing an ADR

1. Check `docs/adr/` for the next 4-digit number (`0001`, `0002`, ...).
2. Follow [adr-template.md](./resources/adr-template.md) and save to
   `docs/adr/000N-<slug>.md`.
3. Capture **Context**, **Decision**, **Alternatives Considered**, and
   **Consequences**. Supersede rather than rewriting accepted ADRs.
