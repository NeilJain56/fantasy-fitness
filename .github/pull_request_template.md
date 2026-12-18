## Linked Spec / ADR

- Mini-spec or ADR: `docs/specs/<slug>.md` (or N/A for trivial fix)
- Milestone: `Milestone N`

## Stack Map *(Keep N/A for Single PR)*

- Slice `N` of `Total` | Base branch: `main` (or `stack/<slug>/0(N-1)-...`)
- Previous / Next PRs in stack: `#...`

## Development Summary

- ...

## Fail-if-Broken Tests & QA Evidence

- [ ] Added/updated tests verified to fail if changed behavior breaks (`Red -> Green`)
- [ ] Native GitHub CI (`Checks`) passes on this PR
- [ ] Interactive UI flows verified via `browser` subagent (if UI changed)
- [ ] Visual design verified against `docs/DESIGN.md` with desktop & mobile screenshots (if UI changed)

```text
Paste QA commands & fail-if-broken verification summary here
```

## Reviewing Swarm Verdict

- `reviewer-spec` (Spec & Logic): `APPROVE`
- `reviewer-security` (Security & Data Integrity): `APPROVE`
- `reviewer-qa` (Tests & Maintainability): `APPROVE`
- `reviewer-design` (Design & Visual Craft): `APPROVE` / `N/A`
- Rounds: `1` | Notes: ...
