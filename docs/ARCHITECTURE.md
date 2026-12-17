# Fantasy Fitness — Architecture

> **Status:** Draft template — TBD in Part 2 (record major choices in [`docs/adr/`](./adr/README.md)).

## 1. Tech Stack

*TBD in Part 2.*

- **Core Domain / Scoring Engine:** TBD (recommended: pure, framework-free module with zero DB/network dependencies)
- **Frontend:** TBD
- **Backend / API:** TBD
- **Database & Auth:** TBD
- **Native GitHub CI & CVE Auto-Merge:** [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)

## 2. Repository Layout

```text
.
├── .agents/plugins/dev-lifecycle/   # Prompt-first Antigravity rules, skills, & team/swarm personas
├── .github/                         # PR template & GitHub Actions CI + CVE auto-merge workflows
└── docs/                            # PRD, Architecture, Milestones, Metrics, specs/, adr/
```

*(Application directories will be documented here once Part 2 stack decisions are finalized.)*

## 3. Data Model

*TBD in Part 2.*

Core domain concepts expected:
- Users & Profiles
- Leagues & Versioned Scoring Rulesets
- Teams / Rosters & Weekly Schedules / Matchups
- Normalized Workout Activities & Computed Point Ledger

## 4. External Integrations

*TBD in Part 2.*

- Workout provider webhooks / OAuth connectors (normalized before entering the scoring engine).

## 5. Security & Auth

*TBD in Part 2.*

- Server-authoritative scoring (clients submit workout evidence/events, never raw fantasy points).
- Explicit league timezone handling and idempotent workout ingestion.
- No committed credentials (`.env*` excluded via [`.gitignore`](../.gitignore), audited by `reviewer-security`).
- Zero-impact CVE dependency patches auto-merge only when semver patch/minor, lockfile/manifest-only, and native CI is 100% green.

## 6. Deployment

*TBD in Part 2.*
