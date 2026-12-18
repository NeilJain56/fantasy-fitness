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

- `leagues/{leagueId}`: `leagueId`, `name`, `commissionerUid`, `memberUids[]`, `memberProfiles`, `isDemo`, `timezone` (IANA), `seasonStartDate`, `totalWeeks`, `regularSeasonWeeks`, `statCorrectionHours`, `activeRulesetVersion`, `useLeagueMedian`, `irPassesPerSeason`, `irUsageByUser` (no invite hashes stored here).
- `leagueInvites/{tokenHash}`: server-only revocable invites (`inviteId`, `tokenHash`, `leagueId`, `createdByUid`, `createdAt`, `expiresAt`, `maxUses`, `usedCount`, `revokedAt?`).
- `rulesets/{rulesetId}`: `rulesetId`, `leagueId`, `version`, `effectiveFromWeek`, `memberUids[]`, immutable copy of metric caps/weights/bell curves (`ruleset`), `createdByUid`, `createdAt`.
- `dailySnapshots/{snapshotId}`: keyed deterministically using delimiter-safe SHA-256 hex key `sha256("${uid}\0${source}\0${localDate}")` — `idempotencyKey`, `userId`, `localDate` (`YYYY-MM-DD`), `source`, `provenance` (`shortcut` | `oauth` | `manual` | `simulator`), `steps`, `sleepMinutes`, `zone2Minutes`, `activeMinutes`, `workoutCount`, `vo2Max?`, `restingHr?`.
- `workouts/{workoutId}`: keyed deterministically via `sha256("${uid}\0${source}\0${externalId}")` (prevents `/` or `_` delimiter/path collisions on untrusted `externalId`) for deduplicated workout events.
- `allyPicks/{pickId}`: keyed `${leagueId}_w${weekNumber}_${pickerId}` — `pickId`, `leagueId`, `weekNumber`, `pickerId`, `targetUserId`, `opponentUserId`, `metricCategory`, `memberUids[]`, `lockedAt`, `updatedAt` (server validates `targetUserId !== pickerId` and `targetUserId !== opponentUserId`, served solely via backend API).
- `weeklyMatchups/{matchupId}`: server-owned — `matchupId`, `leagueId`, `weekNumber`, `memberUids[]`, `status` (`upcoming` | `live` | `correcting` | `final`), `homeUserId`, `awayUserId`, `homePoints`, `awayPoints`, `finalWinnerId?`, `updatedAt`.
- `ingestTokens/{tokenId}`: revocable personal Apple Shortcuts webhook tokens (`tokenId`, `tokenHash`, `userId`, `label`, `createdAt`, `lastUsedAt?`, `revokedAt?`).

## 4. Security, Fairness & Timezone Invariants

- **Strict Server-Authoritative Writes:** All domain mutations (`leagues`, `leagueInvites`, `rulesets`, `dailySnapshots`, `workouts`, `allyPicks`, `weeklyMatchups`, and `ingestTokens`) flow through verified `apps/api` endpoints (`allow write: if false;` on clients in `firestore.rules`, and `allow read, write: if false;` on `ingestTokens`, `leagueInvites`, and `allyPicks` so raw tokens, invite hashes, pre-lock picks, and provenance fields can never be read or spoofed directly).
- **Private Health Data ACLs:** Signed-in league members can read `leagues`, `rulesets`, and `weeklyMatchups` only when `request.auth.uid in resource.data.memberUids`, and can read only their own `dailySnapshots` / `workouts` (`resource.data.userId == request.auth.uid`; only derived league-visible scores appear in `weeklyMatchups`).
- **Daily Precedence & Simulator Isolation:** When multiple sources report the same `(uid, localDate)`, scoring applies deterministic single-source precedence (`oauth` > `shortcut` > `manual`), and `simulator` provenance is accepted exclusively in `isDemo: true` leagues (never counted in real leagues).
- **League Timezone & DST Safety:** Weeks anchor to the league's IANA timezone (`Mon 00:00`–`Sun 23:59`) using explicit UTC bounds + 24–36h stat correction window; ingestion rejects retroactive edits once `statCorrectionEndsAt` passes.
- **No Committed Credentials:** `.env*`, `firebase-applet-config.json`, `.firebaserc`, and private keys remain excluded via [`.gitignore`](../.gitignore) and [`.gcloudignore`](../.gcloudignore).

## 5. Deployment

- Google Cloud Run (`--no-build`, `node apps/api/dist/server.js` serving API + static built PWA in Slice 5) paired with Firebase Auth + Firestore Enterprise.
