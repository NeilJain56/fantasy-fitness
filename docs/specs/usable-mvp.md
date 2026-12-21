# Feature Spec: Fantasy Fitness Real-World Usable MVP

> **Update (2026-12-20):** The public demo (demo host, demo leagues, client demo engine) was removed in favor of staging; see [`remove-demo.md`](./remove-demo.md). Demo references below are historical.

- **Slug:** `usable-mvp`
- **Status:** `Complete` (`Slice 03/03`)
- **Milestone:** `Milestone 5 — Real-World Usable MVP`
- **PR Strategy:** `GitHub Stacked PRs` (`01 -> 03`)
- **Owner / PR(s):**
  - `01` `stack/usable-mvp/01-connectors-sync` (`--base main`): Health Auto Export connector, CSV/JSON file import parser, `512 KiB` health-auto-export ingest cap, `1-tap` test-sync connection endpoint, and `clearManualWorkoutDates` workout deletion.
  - `02` `stack/usable-mvp/02-league-lifecycle` (`--base main` after 01): Public invite preview, schedule locking & late-join protection, team/league rename & pre-season edits, leave/delete league with ACL cleanup, post-lock "Cheering For You" Ally metadata, and Starter-Tier Firestore write protection.
  - `03` `stack/usable-mvp/03-web-usable-mvp` (`--base main` after 02): Mobile Safari auth redirect fallback, `/?join=<code>` invite preview flow, signed-in 0-league launchpad, Pre-Season League Lobby, wired `GET /api/me/metrics` 7-day ledger, Sleep `hrs/min` + VO2/RHR manual log, 3-mode Watch Sync Hub, local lock countdown + Ally Hype copy + Scoring Rules drawer, Monday start-date & timezone UX, and Cloud Run redeploy.

## 1. Stage 1 Think Tank Synthesis

While the broadcast UI and scoring math already work in Interactive Demo Mode, real 4–12 person friend groups attempting to start a live 16-week season on `https://fantasy-fitness.cloud.run` hit concrete friction across onboarding, invite sharing, schedule stability, and Apple Watch syncing:

1. **Onboarding & Invite Continuity:** Signed-in users with 0 private leagues fall back into the demo sandbox with misleading sign-in messaging; shareable `/?join=<code>` links get dropped across Google Sign-In; and iOS Safari / Home Screen PWAs need redirect fallback when popups fail.
2. **Schedule Stability & Pre-Season Management:** Recomputing round-robin matchups dynamically on every `GET` shifts past/future pairings when another member joins mid-Week-1; creating a league mid-week defaults `seasonStartDate` to the current Monday (starting Week 1 half-over); and new solo leagues land on a dead-end "Schedule Pending" card with no invite CTA, team rename, or leave/delete controls.
3. **Real Watch Ingestion & Personal Training Log:** `GET /api/me/metrics` is unused in the UI; manual entries default to Monday, require raw sleep minutes (`450`), and leave phantom manual workouts behind when `workoutMinutes` is updated back to `0`; and Apple Watch users lack direct support for iOS *Health Auto Export* JSON webhooks, CSV/JSON file backfills, and a 1-click sync verifier.
4. **Social Loop & Rules Transparency:** Managers need local-timezone Ally Flex lock countdowns, visibility into who is cheering for their metric after lock (never pre-lock), 1-tap hype text sharing, and a readable breakdown of scoring formulas and weekly caps.

## 2. Scope & Non-Goals

- **In Scope:**
  - `HealthAutoExportConnector` (`source: "health_auto_export"`, `provenance: "shortcut"`) + `POST /api/ingest/health-auto-export` (`512 KiB` body cap) + `POST /api/ingest/test` + `parseHealthImportText` (CSV/JSON client parser batching `<= 14` days).
  - Manual workout clearing (`clearManualWorkoutDates`) gated behind finalized-week lock checks (`409 FINALIZED_WEEK_LOCKED`).
  - Public unauthenticated `POST /api/leagues/invites/preview` returning strictly safe public metadata (`leagueName`, `commissionerName`, `memberCount`, `maxMembers`, `seasonStartDate`, `timezone`, `totalWeeks`, `regularSeasonWeeks`, `isDemo` — zero `leagueId`, `memberUids`, or `memberProfiles`).
  - Deterministic season `lockedSchedule` persistence + auto-lock on Ally Flex pick or Week 1 finalization + late-join rejection (`409 SCHEDULE_LOCKED`).
  - Team display name editing (`PATCH /api/leagues/:id/members/me` with anti-spoof validation), league rename & pre-season settings (`PATCH /api/leagues/:id`), pre-season/demo leave (`POST /api/leagues/:id/leave`) & delete (`DELETE /api/leagues/:id`) with `arrayRemove` ACL cleanup.
  - Post-lock `cheeringForMe` returned on `GET /api/leagues/:id/weeks/:week/matchups` (always `[]` before `allyPickLockUtc`).
  - Starter-Tier Firestore write protection skipping no-op `"upcoming"` matchup writes and keeping all Firestore queries single-field (`<= 450` ops/batch).
  - End-to-end usable web UI (`App.tsx`, `MatchupView.tsx`, `AllyAndSyncView.tsx`, `LeaguesView.tsx`, `mvp-helpers.ts`, `firebase.ts`) + live Cloud Run deploy.
- **Out of Scope (Deferred):**
  - Native iOS/Android App Store apps, Garmin/Fitbit/Strava OAuth tokens, real-time league chat, push notifications, multi-month raw Apple Health `export.xml` uploads to Cloud Run, and mid-season commissioner kicks/schedule resets.

## 3. Privacy, Anti-Gaming & Determinism Invariants

- **Biometric Privacy:** `dailySnapshots` and `workouts` remain strictly owner-readable in Firestore (`firestore.rules`), and peer `dailyBreakdowns` remain redacted (`[]`) in API matchup responses. Public invite previews never expose `leagueId`, `memberUids`, `memberProfiles`, or invite hashes.
- **Pre-Lock Ally Secrecy:** `cheeringForMe` is strictly `[]` until `now >= allyPickLockUtc`, preventing opponent counter-manipulation.
- **Source Precedence:** `health_auto_export` uses `"shortcut"` provenance (`oauth > shortcut > manual`), ensuring CSV/manual file imports never overwrite genuine Apple Watch Health Auto Export or Shortcuts data.
- **Payload & Lock Safety:** `POST /api/ingest/metrics` retains its strict `128 KiB` `413` guard; `POST /api/ingest/health-auto-export` allows `512 KiB` and enforces `<= 14` days / `<= 100` workouts, future-date rejection, forged-score field blocking, and `409 FINALIZED_WEEK_LOCKED` before any snapshot/workout upsert or `clearManualWorkoutDates` delete.

## 4. Stacked PR Breakdown

| Slice | Branch | Base Branch | Focused Scope | Independent Acceptance Check |
| :--- | :--- | :--- | :--- | :--- |
| `01` | `stack/usable-mvp/01-connectors-sync` | `main` | `HealthAutoExportConnector`, CSV/JSON `parseHealthImportText`, `deleteWorkout` & `clearManualWorkoutDates`, `POST /api/ingest/health-auto-export` (`512 KiB`), `POST /api/ingest/test` | Unit + API integration + Firestore store tests, green CI & 3-lens Review Swarm |
| `02` | `stack/usable-mvp/02-league-lifecycle` | `main` *(after 01)* | Public invite preview, schedule locking (`lockedSchedule`), team/league updates, pre-season leave/delete with `arrayRemove`, `cheeringForMe` post-lock metadata, no-op write guard | Lifecycle, anti-spoof, schedule-lock, ACL cleanup & secrecy tests + CI + 3-lens Review Swarm |
| `03` | `stack/usable-mvp/03-web-usable-mvp` | `main` *(after 02)* | Mobile auth redirect, `/?join=` banner, signed-in launchpad, Pre-Season Lobby, 7-day ledger, `hrs/min` sleep + VO2/RHR + workout delete, 3-mode Watch Sync Hub, Cheer/Hype/Rules drawer, Monday start picker, Cloud Run deploy | `mvp-helpers` tests, `1280x800` & `390x844` `browser` QA (`0` errors/overflow), 4-lens Review Swarm, green CI & live Cloud Run verify |

## 5. Fail-if-Broken Test Plan

- [x] `HealthAutoExportConnector` aggregates multi-sample metrics, converts `hr`/`s` sleep units accurately, deduplicates workouts, rejects forged fields/`__proto__`, and enforces 14-day / 100-workout limits (`packages/connectors/src/connectors.test.ts`).
- [x] `parseHealthImportText` parses quoted CSV headers, Health Auto Export JSON, skips bad lines into warnings, and chunks rows into `<= 14`-day `manual` batches (`packages/connectors/src/connectors.test.ts`).
- [x] `POST /api/ingest/health-auto-export` enforces `ff_sync_` `shortcut` provenance (cannot be overwritten by CSV `manual`), `512 KiB` body cap while `/api/ingest/metrics` keeps `128 KiB` `413`; `clearManualWorkoutDates` deletes `manual-YYYY-MM-DD` unless finalized (`409`); `POST /api/ingest/test` verifies token & updates `lastUsedAt` without writing metrics (`apps/api/src/ingest.test.ts`).
- [x] `FirestoreAppStore.deleteWorkout` blocks cross-user workout deletion (`apps/api/src/firebase-store.test.ts`).
- [x] `POST /api/leagues/invites/preview` hides `leagueId`/`memberUids`/`memberProfiles` and reports `INVITE_REVOKED`, `INVITE_EXPIRED`, and `SCHEDULE_LOCKED` (`apps/api/src/leagues.test.ts`).
- [x] `POST /api/leagues/:id/lock-schedule` and Ally Flex auto-locking freeze pairings against late joins (`409 SCHEDULE_LOCKED`), while pre-season edit/leave/delete enforce `409 SEASON_ALREADY_STARTED` once active and clean up `memberUids` ACLs (`apps/api/src/leagues.test.ts`, `firebase-store.test.ts`).
- [x] `PATCH /members/me` rejects `"League Median"` spoofing and non-members (`400`/`403`), and `cheeringForMe` stays empty before `allyPickLockUtc` (`apps/api/src/leagues.test.ts`).
- [x] `mvp-helpers.ts` unit tests, `client-contract.test.ts`, Desktop `1280x800` + Mobile `390x844` `browser` QA (`0` console errors, `0` overflow), and live Cloud Run revision readiness pass end-to-end.
