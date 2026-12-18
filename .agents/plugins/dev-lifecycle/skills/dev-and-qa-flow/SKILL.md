---
name: dev-and-qa-flow
description: >-
  Coordinates the Development Team and Testing & QA Team sequentially on
  workspace inherit, enforcing fail-if-broken regression tests and iterating up
  to 5 rounds until unit, integration, build, and browser UI QA checks pass.
  Use for any single PR or individual slice of a stacked PR.
---

# Development & QA Iteration Loop

Separate **building** from **adversarial verification** across sequential
turns on `workspace: "inherit"` so workers never race on files.

## 1. Development Pass ([dev-engineer](../../agents/dev-engineer.md))

1. Check out the active feature branch (`feat/<slug>`) or stack slice branch
   (`stack/<slug>/0N-<slice>` branched from its parent slice).
2. Hand implementation to a Development worker (via `invoke_subagent` with
   `define_subagent` using [dev-engineer.md](../../agents/dev-engineer.md), or
   active `swarm` on `workspace: "inherit"`), passing:
   - Mini-spec (`docs/specs/<slug>.md`), assigned PR slice scope, and
     `docs/ARCHITECTURE.md`
3. **Fail-if-Broken Test Rule:** The Development worker must write or update
   tests that **actually fail if the changed behavior breaks or is reverted**
   (Red -> Green verification, never hollow mocks), and run local checks before
   handing back.

## 2. Adversarial Testing & QA Pass ([qa-tester](../../agents/qa-tester.md))

1. Once Development completes, invoke an independent QA worker using
   [qa-tester.md](../../agents/qa-tester.md) on `workspace: "inherit"`, passing
   only the spec/slice, `git diff <base>...HEAD`, and changed files.
2. The QA worker:
   - Audits Dev's tests to verify they are genuinely break-sensitive (rejecting
     tests that pass even when core assertions or edge cases fail).
   - Runs full project lint, typecheck, test, and build commands cleanly.
   - Adds missing edge-case, error-path, timezone, and integration tests.
   - When web UI flows changed, launches the production/preview server
     (`IsDaemon: true`), runs interactive visual & functional checks via the
     `browser` subagent, verifies zero mobile horizontal overflow (`390x844`), and
     captures desktop (`1280x800`) and mobile (`390x844`) screenshot paths for
     `designer-critic`.

## 3. Iterate Until Green (Up to 5 Rounds)

- **If QA returns `FAIL`:** Route exact failures, weak-test findings, or
  `browser` reproduction steps back to the Development Team -> fix -> have QA
  re-verify (up to **5 rounds**; escalate to the user if still failing after
  round 5).
- **If QA returns `PASS`:** Clean up temporary Dev/QA swarm workers (if using
  `swarm`) and advance to the Reviewing Swarm.
