---

name: retrospective-learn
description: Use this skill after fixing a bug, resolving a CI or test failure, or receiving review feedback so the repository captures the lesson and prevents the issue from recurring.
---

# Retrospective & Continuous Learning

Make the repository smarter after every mistake, edge-case discovery, or architectural friction.

## Steps

1. **Identify Root Cause**:
   - Pinpoint why the failure or confusion happened (missing invariant, ambiguous contract, tooling quirk, or blind spot in tests).

2. **Codify Prevention First (Code > Docs)**:
   - **Bug / Edge Case**: Add a permanent regression test in `tests/` (and a `fast-check` property if it reflects a general rule).
   - **Boundary / Convention Drift**: Add an automated check to `scripts/check-architecture.mjs` or `biome.json` when possible so violations fail automatically.
   - **Process Gap**: Update the relevant `.agents/skills/*/SKILL.md` or [AGENTS.md](../../AGENTS.md) rule concisely.

3. **Log in `docs/LEARNINGS.md`**:
   - Append a dated, numbered entry (`L-NNN`) to [docs/LEARNINGS.md](../../docs/LEARNINGS.md) documenting context, root cause, prevention added, and affected files.

4. **Verify**:
   - Run `npm run verify` to confirm all checks, including `arch:check` (which validates `AGENTS.md` size and skill formatting), pass cleanly.
