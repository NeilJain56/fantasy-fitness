# Feature Spec: Fantasy Fitness Beta-Ready PMF v2 (`beta-pmf`)

- **Slug:** `beta-pmf`
- **Status:** `Implemented`
- **Milestone:** `Milestone 6 — Beta-Ready PMF Upgrade`
- **PR Strategy:** `Stacked PRs` (`01` -> `04`)
- **Owner / PR(s):** Stage 1 Think Tank + Engineering / Design Teams (`stack/beta-pmf/01..04`)

## 1. Problem & Goal

A 25-persona PMF user study of Fantasy Fitness v1 (`0%` Sean Ellis, `3.64/10` mean PMF, `64%` Week 0 onboarding churn) identified three existential blockers stopping friend beta leagues from starting or surviving past Week 4:
1. **Onboarding & Watch Sync Wall (`25/25` friction):** Primary UI forces Google-only web users through Bearer tokens, JSON templates, and paid third-party export apps while leaving Garmin, Strava, Fitbit, Whoop, Android, and non-watch users with no seamless path.
2. **Scoring Skew, Broken Provenance & Exploits (`17/25` bias, `14/25` trust):** Step/cardio caps penalize lifters, endurance athletes, night-shift workers, and recovering sleepers (`>9h = 3 pts`); whole-row `Watch > Manual` blocks legitimate manual patches on `0m` Zone 2/sleep fields; browser sessions can post `apple_shortcut` provenance; `IR Pass` / manual edits remain open during the `36h` post-week window; `CRDO` has no baseline wired; and unconditional `GET /matchups` writes risk Starter Tier Firestore quotas.
3. **Silent Social Loop & Mobile Fold Clutter (`14/25` retention decay):** No in-league banter/reactions, stiff clipboard hype copy, no calendar lock reminders, no `Ally Flex` rollover on missed Mondays, `16`-week-only default slog with `"Toilet Bowl"` alienation, no mid-season commissioner dropout handling, and mobile (`390x844`) layout / tab-scroll / modal-focus / timezone leaks.

This stacked upgrade resolves all three issues cleanly on the canonical Web PWA (`https://fantasy-fitness.cloud.run`) so real friend leagues can onboard in under 60 seconds and play reliably starting immediately. See [`ADR-0002`](../adr/0002-web-pwa-canonical-and-native-companion-blueprint.md).

## 2. Scope & Non-Goals

- **In Scope:**
  - Field-level snapshot merging (`oauth > shortcut > manual > simulator` per metric field) + workout duration/Zone 2 rollover into daily Active/Z2 + privacy-safe non-biometric `SyncTrustSummary`.
  - Humane sleep (`>9h` earns full `5` pts), 4 Commissioner Scoring Presets (`balanced`, `strength`, `endurance`, `casual`), real 28-day trailing `CardioBaseline`, per-member timezone + shift-worker `dayResetHour` (`0..12`), `autoRolloverAllyFlex`, Week-1 median fallback IR floor + preview, and safe mid-season `departedMembers` -> `LEAGUE_MEDIAN` schedule mutation.
  - Cloud OAuth2 (`Strava` & `Fitbit`) with AES-256-GCM encrypted server-only tokens + PKCE + SPA-callback `state.uid === auth.uid` verification (gracefully disabled when OAuth env secrets are unset), expanded Whoop/Garmin/Fitbit/Strava CSV parsers, browser `apple_shortcut` spoof lock, Sunday-midnight manual/IR lock, and `DELETE /api/me/data` purge.
  - Starter Tier quota hardening (eliminate unconditional `GET /matchups` writes, date-bound user reads), in-league Matchup Chat & Reactions (`leagueMessages`), `maxMembers` `4..24` (UI `12/16/24`, API default `12`), customizable `consolationBracketName` (`Redemption Cup` default), and mid-season drop/replace.
  - Consumer 3-door "Connect Your Gear" Sync Hub (no Bearer/JSON jargon in primary UI), 1-tap Studio Check-In tiles, Matchup Locker Room Chat, client-side 9:16 ESPN Share Card PNG, `.ics` Sunday lock calendar reminders, in-app WebView warning on `/?join=`, mobile above-the-fold layout compaction, scroll/focus resets, modal focus trapping, semantic box-score `<table>`, TZ fixes (`America/Phoenix`, zero raw UTC), Privacy modal, and audited `firestore.rules`.
- **Out of Scope:**
  - Native iOS/Android App Store binaries (deferred to Phase 2 Capacitor companion per `ADR-0002`), Firebase `Sign in with Apple` (requires `$99` Apple Dev Portal), enterprise Garmin Health / Health Connect SDKs, 50+ employee HR divisions, or paid FCM/Secret Manager infrastructure.

## 3. Privacy, Anti-Gaming & Determinism Invariants

- **Field-Level Merge Integrity:** Lower-provenance `manual` fills **only** `0` / missing fields; non-zero `oauth`/`shortcut` metrics and watch-owned workouts cannot be overwritten or stacked manually. Any day combining `oauth`/`shortcut` with a manual gap-fill is classified `"patched"` (`hybrid`) — never falsely labeled `"verified_oauth"` or `"watch_synced"`.
- **Privacy Isolation:** Peer `dailyBreakdowns` remain `[]`; `SyncTrustSummary` exposes only day counts and tier classification (`verified_oauth | watch_synced | hybrid | manual_only | no_data`), never raw daily metrics or dates.
- **Anti-Exploit Windows:** `manual` ingestion and `Apply IR Pass` lock strictly at `windowEndUtc` (Sunday `23:59`); post-week `statCorrectionHours` accepts only automated `oauth`/`shortcut` corrections and locks completely after `statCorrectionEndsAtUtc`.
- **OAuth & Firestore Hardening:** `oauthConnections`, `oauthStateNonces`, `ingestTokens`, `leagueInvites`, `allyPicks`, `rulesets`, `weeklyMatchups`, and `leagueMessages` deny all client reads/writes in `firestore.rules` (`allow read, write: if false`) and are served exclusively by `apps/api` verifying live `/leagues/{leagueId}` membership. Mid-season member drop removes ACL access (`memberUids`) while keeping historical `departedMembers` scores intact.

## 4. PR Stack Breakdown

| Slice | Branch | Base Branch | Focused Scope | Independent Acceptance Check |
| :--- | :--- | :--- | :--- | :--- |
| `01` | `stack/beta-pmf/01-scoring-v2-merge-and-integrity` | `main` | Docs/ADR + pure scoring presets, humane sleep, field-level `mergeDailySnapshots`, `SyncTrustSummary`, 28d `CardioBaseline`, shift/local TZ, `autoRolloverAllyFlex`, IR fallback, `replaceDepartedMemberInSchedule` | `packages/scoring-engine` fail-if-broken unit tests, lint, typecheck, build, 3-lens Review Swarm, green CI |
| `02` | `stack/beta-pmf/02-oauth-connectors-and-csv-parsers` | `main` *(after 01)* | `Strava` & `Fitbit` connectors, expanded Whoop/Garmin/Fitbit/Strava CSV parser, AES-GCM OAuth API + PKCE + `503` graceful fallback, browser spoof block, Sunday-midnight manual lock, `DELETE /api/me/data`, `firestore.rules` | Connector + API OAuth/CSRF/purge/lock tests, `firebase-rules-auditor >= 4`, 3-lens Review Swarm, green CI, deploy `firestore.rules` |
| `03` | `stack/beta-pmf/03-league-social-roster-and-scoring-api` | `main` *(after 02)* | Quota hardening (zero write-on-GET), `leagueMessages` chat & reactions API, presets/24-cap/`Redemption Cup`/`autoRolloverAllyFlex`/member TZ/shift API, real trailing CRDO baseline, IR lock + own-pts avg + Week-1 preview, mid-season drop/replace | League, social, IDOR, quota-read/write, IR lock & mid-season drop tests, 3-lens Review Swarm, green CI |
| `04` | `stack/beta-pmf/04-web-onboarding-social-and-a11y-polish` | `main` *(after 03)* | `design-studio` blueprint, 3-door Connect Gear + 1-tap Studio Check-In, Locker Room Chat, 9:16 Share Card PNG, `.ics` reminders, presets UI, mobile fold/a11y/TZ polish, Privacy modal & Cloud Run live deploy | Web unit/contract tests, Desktop (`1280x800`) & Mobile (`390x844`) `browser` QA, 4-lens Review Swarm (incl. `reviewer-design`), green CI & live verify |

## 5. Fail-if-Broken Test Plan & Acceptance Criteria

- [x] Field-level merge combines Strava `oauth` workouts/Z2 with Apple Watch `shortcut` steps/sleep, allows `manual` gap-fill of `0` fields tagged `patchedDays`, and still blocks `manual` from overwriting non-zero `oauth`/`shortcut` values (`packages/scoring-engine/src/scoring.test.ts`, PR #22).
- [x] Workout duration & Z2 roll into daily `activeMinutes` / `zone2Minutes`, `sleepOverMaxPoints` defaults to `5`, `SCORING_PRESETS` materially boost lifters/endurance/casual profiles, `computeTrailingCardioBaseline` averages prior 28d `vo2Max`/`restingHr`, and night-shift `dayResetHour` shifts post-midnight activity properly (`packages/scoring-engine/src/scoring.test.ts`, `calendar.test.ts`, PR #22).
- [x] `resolveEffectiveAllyPickForWeek` rolls over prior picks deterministically and sidesteps current-week opponents; `replaceDepartedMemberInSchedule` preserves past weeks while safely pairing humans as `homeUserId` vs `LEAGUE_MEDIAN` (`ally-flex.test.ts`, `schedule.test.ts`, `matchup.test.ts`, PR #22).
- [x] Strava/Fitbit connectors & expanded CSV parsers handle Whoop, Garmin, Fitbit, and Strava exports; OAuth API enforces `state.uid === auth.uid`, nonce replay rejection, AES-GCM encryption at rest, and `503` unconfigured degradation; `/api/ingest/metrics` blocks browser `apple_shortcut` spoofing & `correcting`-window manual edits; `DELETE /api/me/data` purges user records (`connectors.test.ts`, `ingest.test.ts`, `oauth.test.ts`, PR #23).
- [x] `firestore.rules` scores `5/5` via `firebase-rules-auditor` and denies client access to `oauthConnections`, `oauthStateNonces`, and cross-league `leagueMessages` (deployed in Slice 02).
- [x] `GET /matchups` performs zero redundant Firestore writes; `IR Pass` rejects `"correcting"` (`409 IR_WINDOW_CLOSED`), averages own points, and previews Week-1 median fallback; mid-season drop preserves historical scores; social chat & reaction toggles enforce membership ACLs (`leagues.test.ts`, `firebase-store.test.ts`, PR #24).
- [x] Web PWA passes unit/contract checks (`18` files, `131` tests), Desktop (`1280x800`) + Mobile (`390x844`) `browser` QA (`0` console errors, `0` horizontal overflow, Matchup Hero above mobile fold, semantic box-score table, modal focus trap, tab scroll reset), and 4-lens Reviewing Swarm `APPROVE` (Slice 04).
