# Feature Spec: <Feature Title>

- **Slug:** `<slug>`
- **Status:** `Draft` <!-- Draft | In Progress | Implemented | Superseded -->
- **Milestone:** `Milestone N`
- **PR Strategy:** `Single PR` <!-- Single PR | Stacked PRs -->
- **Owner / PR(s):** TBD

## 1. Problem & Goal

Describe the user need or engineering problem in 2–4 sentences (synthesized from
Stage 1 Think Tank deliberation) and what success looks like.

## 2. Scope & Non-Goals

- **In Scope:**
  - ...
- **Out of Scope:**
  - ...

## 3. Behavior, Interfaces & Edge Cases

Specify exact inputs, outputs, data schema changes, timezone/idempotency rules,
and failure handling.

- Normal path: ...
- Edge case 1: ...
- Error handling: ...

## 4. PR Stack Breakdown *(Keep N/A for Single PR)*

| Slice | Branch | Base Branch | Focused Scope | Independent Acceptance Check |
| :--- | :--- | :--- | :--- | :--- |
| `01` | `stack/<slug>/01-...` | `main` | ... | ... |
| `02` | `stack/<slug>/02-...` | `stack/<slug>/01-...` | ... | ... |

## 5. Fail-if-Broken Test Plan & Acceptance Criteria

- [ ] Criterion 1 -> test in `<path>` (must fail if `<logic/guard>` is broken)
- [ ] Criterion 2 -> test in `<path>` (must fail if `<edge case>` regresses)
- [ ] Native GitHub CI (`Checks`: lint, typecheck, tests, build) passes cleanly

## 6. Assumptions (Autonomous Defaults)

List reasonable defaults chosen without blocking on clarification.
