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
- `oauthConnections/{connectionId}`: server-only AES-256-GCM encrypted Strava/Fitbit OAuth credentials (`connectionId`, `userId`, `provider`, `externalAthleteId`, `accessTokenEnc`, `refreshTokenEnc`, `expiresAtUtc`, `scopes[]`, `connectedAt`, `lastSyncedAt?`, `lastSyncStatus?`).
- `oauthStateNonces/{nonceId}`: server-only single-use PKCE/CSRF OAuth state nonces (`nonce`, `userId`, `provider`, `redirectUri`, `expiresAt`, `createdAt`, `usedAt?`).
- `leagueMessages/{messageId}`: private in-league locker room chat messages (`messageId`, `leagueId`, `memberUids[]`, `authorUid`, `authorName`, `weekNumber?`, `body`, `reactions`, `createdAt`).

## 4. Security, Fairness & Timezone Invariants

- **Strict Server-Authoritative Writes & User Purge (`DELETE /api/me/data`):** All domain mutations (`leagues`, `leagueInvites`, `rulesets`, `dailySnapshots`, `workouts`, `allyPicks`, `weeklyMatchups`, `ingestTokens`, `oauthConnections`, `oauthStateNonces`, and `leagueMessages`) flow through verified `apps/api` endpoints (`allow write: if false;` on clients in `firestore.rules`; `allow read, write: if false;` on `rulesets`, `weeklyMatchups`, `leagueMessages`, `ingestTokens`, `oauthConnections`, `oauthStateNonces`, `leagueInvites`, and `allyPicks`). Signed-in users can permanently purge their health snapshots, workouts, sync tokens, OAuth connections, and OAuth nonces via `DELETE /api/me/data` with explicit confirmation.
- **Private Health Data ACLs:** Signed-in league members can read `leagues` only when `request.auth.uid in resource.data.memberUids` and can read only their own `dailySnapshots` / `workouts` (`resource.data.userId == request.auth.uid`); all child league records (`rulesets`, `weeklyMatchups`, `leagueMessages`, `allyPicks`) are served strictly through verified `apps/api` endpoints checking live `/leagues/{leagueId}` membership.
- **Field-Level Precedence & Browser Spoof Lock:** Within `(uid, localDate)`, scoring applies deterministic field-level precedence (`oauth` > `shortcut` > `manual` for gaps), blocks browser JWTs from claiming automated wearable provenance (`apple_shortcut`/`health_auto_export`/`oauth`/`strava`/`fitbit`), and restricts `simulator` provenance strictly to `isDemo: true` leagues.
- **League Timezone, DST Safety & Window Locks:** Weeks anchor to league/member IANA timezones (`Mon 00:00`–`Sun 23:59`, optional shift `dayResetHour`), locking `manual` edits strictly at Sunday night (`409 MANUAL_WINDOW_CLOSED`) while allowing automated `oauth`/`shortcut` corrections until `statCorrectionEndsAt` (`409 FINALIZED_WEEK_LOCKED`), including cross-week workout `externalId` overwrite protection.
- **No Committed Credentials:** `.env*`, `firebase-applet-config.json`, `.firebaserc`, and private keys remain excluded via [`.gitignore`](../.gitignore) and [`.gcloudignore`](../.gcloudignore).

## 5. Deployment

- Google Cloud Run (`--no-build`, `node apps/api/dist/server.js` serving API + static built PWA in Slice 5) paired with Firebase Auth + Firestore Enterprise.
