---

name: idea-to-pr
description: Use this skill when the user shares a new feature idea, rule tweak, or improvement for Fantasy Fitness and wants it turned into a tested, verified pull request.
---

# Idea to Pull Request

Turn a raw Fantasy Fitness idea into a small, well-tested, self-documenting PR.

## Steps

1. **Clarify & Scope**:
   - Read [docs/VISION.md](../../docs/VISION.md) and [docs/BACKLOG.md](../../docs/BACKLOG.md).
   - Identify a single vertical slice that delivers user or architectural value without bloating scope.
   - If non-obvious product choices exist (e.g., tie-breakers, scoring weights, wearable fallbacks), confirm them concisely before coding.

2. **Record Architecture (when needed)**:
   - If adding a new layer, data contract, external integration, or dependency, create the next numbered ADR in `docs/adr/` from [docs/adr/0000-template.md](../../docs/adr/0000-template.md).

3. **Branch & Test First**:
   - Create a feature branch from `main` (`feat/<slug>` or `fix/<slug>`).
   - Add failing unit tests—and `fast-check` property tests for domain logic—in `tests/` covering happy paths, boundary conditions, and invalid inputs.

4. **Implement Cleanly**:
   - Keep `src/domain/**` pure and dependency-free.
   - Keep wearable parsing/normalization isolated in `src/wearables/**`.
   - Avoid adding new dependencies unless clearly needed and reviewed.

5. **Verify & Ship**:
   - Update [docs/BACKLOG.md](../../docs/BACKLOG.md) (mark slice shipped/in-progress) and [docs/LEARNINGS.md](../../docs/LEARNINGS.md) if any non-obvious lesson was learned.
   - Run `npm run verify` and confirm zero errors and passing coverage thresholds.
   - Open a PR using `.github/pull_request_template.md` via `gh pr create`.
