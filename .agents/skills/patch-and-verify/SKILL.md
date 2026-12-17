---

name: patch-and-verify
description: Use this skill before committing or opening any pull request to audit the diff, enforce layer boundaries, verify coverage, and check for secret hygiene.
---

# Patch and Verify

Disciplined pre-PR quality gate for every change in Fantasy Fitness.

## Steps

1. **Inspect Working Tree & Diff**:
   - Run `git status` and `git diff` to verify only intentional files are modified and no secrets, `.env*`, `firebase-applet-config.json`, or `.firebaserc` files are present.

2. **Audit Patch Discipline**:
   - Confirm the change does one cohesive job and maintains pure/inward dependency boundaries.
   - Check that new public functions have clear types and boundary validation.

3. **Run Full Verification Gate**:
   - Execute `npm run verify`, which runs in order:
     1. `npm run format:check` (Biome formatting)
     2. `npm run lint` (Biome lint rules)
     3. `npm run arch:check` (layer imports, skill frontmatter, `AGENTS.md` budget, `.agents/` JSON config)
     4. `npm run typecheck` (`tsc --noEmit` with strict flags)
     5. `npm run test:coverage` (Vitest + V8 coverage thresholds)
     6. `npm run build` (`tsc -p tsconfig.build.json`)

4. **Commit & PR**:
   - Use Conventional Commit prefixes (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`).
   - Push the feature branch and open a PR against `main`.
