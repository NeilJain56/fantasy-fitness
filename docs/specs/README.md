# Feature Mini-Specs

Each non-trivial feature or behavioral change starts with a concise 1-page mini-spec at `docs/specs/<slug>.md` before implementation begins.

## Conventions

- **Naming:** lowercase kebab-case matching the feature slug, e.g., `docs/specs/weekly-matchup-scoring.md`.
- **Template:** Copy from [`.agents/plugins/dev-lifecycle/skills/spec-and-docs/resources/feature-spec-template.md`](../../.agents/plugins/dev-lifecycle/skills/spec-and-docs/resources/feature-spec-template.md).
- **Lifecycle:** Mark `Status: Draft` -> `In Progress` -> `Implemented` (or `Superseded`), and keep acceptance criteria synchronized with tests.
