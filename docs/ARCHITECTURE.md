# Fantasy Fitness — Architecture

- **Status:** `Accepted (v1 MVP)` — see [`ADR-0001`](./adr/0001-tech-stack.md).

## 1. Tech Stack

- **Core Domain / Scoring Engine (`packages/scoring-engine`):** Zero-dependency pure TypeScript + Vitest fail-if-broken tests.
- **Wearable Connectors (`packages/connectors`):** Pure TypeScript normalization adapters (`DailyMetricSnapshot`, `WorkoutEvent`, `WearableConnector`) supporting Apple Watch Shortcuts webhook, Manual fallback, and Demo Simulator in v1 (Fitbit/Strava OAuth ready).
- **Backend API (`apps/api`):** Node.js 22 HTTP server (`node apps/api/dist/server.js`, Cloud Run `--no-build` compatible—no `Dockerfile`), verifying Firebase Auth ID tokens (`firebase-admin`) and running `scoring-engine` server-authoritatively.
- **Frontend (`apps/web`):** Mobile-first React + Vite PWA (implemented in Stack PR 5).
- **Database & Auth:** Firebase Authentication (Google Sign-In) + named Firestore Enterprise database (Starter Tier) guarded by audited `firestore.rules`.
- **Tooling & Native CI:** `bun` workspaces locally + Node 22 runtime, Biome (`lint`), TypeScript (`typecheck`), Vitest (`test`), and [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).

## 2. Repository Layout

```text
.
├── .agents/plugins/dev-lifecycle/   # Prompt-first Antigravity rules, skills, & team personas
├── .github/                         # PR template, Dependabot config, & GitHub Actions CI
├── docs/                            # PRD, Architecture, Milestones, Metrics, specs/, adr/
├── packages/
│   ├── scoring-engine/              # Pure TS scoring curves, Ally Flex rules, schedules, playoffs
│   └── connectors/                  # WearableConnector interface & normalized metric schemas
└── apps/
    ├── api/                         # Server-authoritative ingestion, league API, & scoring runner
    └── web/                         # ESPN-inspired mobile-first React + Vite PWA
```

## 3. Data Model (Flat Top-Level Firestore Collections)

- `leagues/{leagueId}`: `name`, `commissionerUid`, `memberUids[]`, `inviteCodeHash`, `timezone` (IANA), `seasonStartDate`, `totalWeeks`, `regularSeasonWeeks`, `activeRulesetVersion`, `useLeagueMedian`, `irPassesPerSeason`.
- `rulesets/{rulesetId}`: `leagueId`, `version`, immutable copy of metric caps/weights/bell curves (`steps`, `sleep`, `zone2Minutes`, `activeMinutes`, `consistencyBonus`, `cardioTrendBonus`).
- `dailySnapshots/{snapshotId}`: keyed deterministically (`${uid}_${source}_${localDate}`) — `uid`, `localDate` (`YYYY-MM-DD`), `source`, `provenance` (`shortcut` | `oauth` | `manual` | `simulator`), `steps`, `sleepMinutes`, `zone2Minutes`, `activeMinutes`, `workoutCount`, `vo2Max?`, `restingHr?`, `ingestedAt`.
- `workouts/{workoutId}`: keyed deterministically (`${uid}_${source}_${externalId}`) for deduplicated workout events (`>= 20 min` bonuses, zone 2 minutes).
- `allyPicks/{pickId}`: keyed `${leagueId}_w${week}_${pickerUid}` — `pickerUid`, `targetUid`, `metricCategory`, `lockedAt` (server validates `targetUid !== pickerUid` and `targetUid !== opponentUid`).
- `weeklyMatchups/{matchupId}`: server-owned (`allow write: if false` to clients) — `leagueId`, `weekNumber`, `rulesetVersion`, `windowStartUtc`, `windowEndUtc`, `statCorrectionEndsAt`, `status` (`live` | `correcting` | `final`), `homeUid`, `awayUid`, `homeBreakdown`, `awayBreakdown`, `winnerUid?`.
- `ingestTokens/{tokenHash}`: revocable personal Apple Shortcuts webhook tokens mapped to `uid` (`createdAt`, `lastUsedAt`, `revokedAt?`).

## 4. Security, Fairness & Timezone Invariants

- **Private Health Data ACLs:** Users can read/write only their own raw snapshots (or ingest via revocable personal token) and read league/matchup/allyPick documents only when `request.auth.uid in league.memberUids`.
- **Server-Authoritative Scoring:** Clients never submit fantasy points—`apps/api` runs `packages/scoring-engine` and writes `weeklyMatchups` via `firebase-admin`.
- **League Timezone & DST Safety:** Weeks anchor to the league's IANA timezone (`Mon 00:00`–`Sun 23:59`) using explicit UTC bounds + 24–36h stat correction window.
- **No Committed Credentials:** `.env*`, `firebase-applet-config.json`, and `.firebaserc` remain outside tracked source; `ci.yml` gates all pushes and PRs.

## 5. Deployment

- Google Cloud Run (`--no-build`, `node apps/api/dist/server.js` serving API + static built PWA in Slice 5) paired with Firebase Auth + Firestore Enterprise.
