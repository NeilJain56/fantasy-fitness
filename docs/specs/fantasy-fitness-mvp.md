# Feature Spec: Fantasy Fitness v1 MVP

> **Update (2026-12-20):** The public demo (demo host, demo leagues, client demo engine) was removed in favor of staging; see [`remove-demo.md`](./remove-demo.md). Demo references below are historical.

- **Slug:** `fantasy-fitness-mvp`
- **Status:** `Implemented`
- **Milestone:** `Milestone 1 -> Milestone 3`
- **PR Strategy:** `Stacked PRs` (`01 -> 05`)
- **Owner / PR(s):** `stack/mvp/01-docs-scaffold` (PR #5) -> `stack/mvp/02-scoring-engine` (PR #12) -> `stack/mvp/03-connectors-ingest` (PR #13) -> `stack/mvp/04-leagues-rules` (PR #14) -> `stack/mvp/05-web-mvp-deploy` (PR #15, merged `62e1635`)

## 1. Problem & Goal

Build an ESPN Fantasy Football-inspired private-league fitness app where friends connect watches (starting with an Apple Watch Shortcuts beta webhook on a mobile-first web PWA) and compete across a configurable ~16-week season using universal, anti-gaming watch metrics plus a Weekly Ally Flex pick.

## 2. Scope & Non-Goals

- **In Scope:**
  - Google Sign-In + private invite-only leagues (4–12 players, configurable dates/weeks, commissioner scoring ruleset)
  - Weekly 1v1 matchups (League Median ghost for odd player counts, 24–36h Stat Correction window, playoffs + Toilet Bowl)
  - Own universal metrics (Steps, Sleep bell curve, Weekly Zone 2 Minutes, Active Minutes & Workouts, Consistency Streak, optional 28-day Cardio Trend) + Weekly Ally Flex Pick (cannot pick self or current week's opponent)
  - Normalized `WearableConnector` + iPhone Apple Shortcuts webhook beta + Manual (badged) & Demo Watch Simulator
  - Mobile-first ESPN-style PWA + audited `firestore.rules` + Cloud Run deploy (live deploy queued on Starter Tier ToS confirmation)
- **Out of Scope:** Friend-drafting rosters, trades/waivers, native App Store apps, Garmin enterprise OAuth.

## 3. Behavior, Interfaces & Edge Cases

- **Anti-Manipulation on Ally Flex:** `validateAllyFlexPick` rejects `targetUserId === pickerId`, `targetUserId === opponentUserId`, non-members, and picks submitted after week lock. In 2-player leagues (`memberIds.length <= 2`), no eligible non-opponent ally exists, so Ally Flex is cleanly skipped/disabled.
- **Idempotent Watch Ingestion:** Re-running an Apple Shortcut or retrying a webhook request with the same `(uid, source, localDate)` or `(uid, source, externalWorkoutId)` updates/upserts cleanly without double-counting points.
- **League Timezone & DST:** Weeks compute boundaries in the league's IANA timezone, handling 23h/25h DST transitions without dropping Sunday night or Monday morning workouts.

## 4. PR Stack Breakdown

| Slice | Branch | Base Branch | Focused Scope | Independent Acceptance Check |
| :--- | :--- | :--- | :--- | :--- |
| `01` | `stack/mvp/01-docs-scaffold` | `main` | Finalize PRD, ADR-0001, Architecture, Spec + `bun` TS workspaces (`scoring-engine`, `connectors`, `api`, `web`) + Dependabot + `validateAllyFlexPick` & server fail-if-broken tests | `bun run lint && bun run typecheck && bun run test && bun run build` + green native CI |
| `02` | `stack/mvp/02-scoring-engine` | `main` *(merged PR #12)* | Pure `packages/scoring-engine`: Steps/Sleep/Zone2/Active/Streak/Cardio curves, Ally Flex resolution, league-TZ DST bucketing, round-robin + median schedule, stat corrections, playoffs | Fail-if-broken Vitest suite covering curves, caps, DST, tiebreakers, and Ally Flex manipulation |
| `03` | `stack/mvp/03-connectors-ingest` | `main` *(merged PR #13)* | `packages/connectors` + `apps/api`: Apple Shortcuts webhook + personal revocable token, Manual & Simulator adapters, idempotent ingest + server-authoritative matchup scoring tests | API integration tests proving idempotency, token revocation, and forged-score rejection |
| `04` | `stack/mvp/04-leagues-rules` | `main` *(merged PR #14)* | Private league CRUD, revocable invites, commissioner ruleset versioning, Ally Flex lock endpoint, Firebase Auth token verification, audited `firestore.rules` (`5/5`) | API & rules audit tests proving cross-league IDOR denial and immutable past rulesets |
| `05` | `stack/mvp/05-web-mvp-deploy` | `main` *(after 04 merges)* | ESPN-style React + Vite PWA (`Matchup`, `Ally & Sync`, `Standings & Playoffs`, `Leagues & Rules`), safe static SPA serving, desktop/mobile `browser` E2E QA | `browser` interactive QA + Vitest (`80/80` tests incl. `client-contract.test.ts`) + clean production Vite & TS build |

## 5. Fail-if-Broken Test Plan & Acceptance Criteria (Slices 1–5)

- [x] `validateAllyFlexPick` rejects picking self -> breaks if self-check removed (`packages/scoring-engine/src/ally-flex.test.ts`)
- [x] `validateAllyFlexPick` rejects picking current week's opponent -> breaks if anti-manipulation check removed
- [x] `validateAllyFlexPick` rejects non-league targets, locked weeks, & 2-player league edge case -> breaks if guards removed
- [x] `apps/api` server validates `PORT`, binds `127.0.0.1` vs `0.0.0.0`, rejects `POST /healthz`, and serves `/healthz` with security headers -> tested in `apps/api/src/server.test.ts`
- [x] Native GitHub CI (`Checks`: lint, typecheck, tests, build) passed on PR #5, PR #12, PR #13, and PR #14
- [x] Pure scoring curves (steps tiers/caps, contiguous sleep bell curve, weekly Zone 2 cap, active + daily workout bonus, consistency streak, cardio trend) + `RangeError` negative/NaN/rulesets guards (`packages/scoring-engine/src/scoring.test.ts`)
- [x] Source precedence (`oauth > shortcut > manual`) invariant to order, strict simulator exclusion outside demo leagues, and deduplicated workout bonuses without double-counting (`scoring.test.ts`)
- [x] DST-safe IANA timezone week boundaries (167h spring-forward, 169h fall-back, Sunday 23:59 vs Monday 00:00) & window status transitions (`calendar.test.ts`)
- [x] Ally Flex bonus resolution (zeroing tampered opponent picks), IR 70% floor, League Median, stat-correction W/L flips, round-robin schedule, standings tiebreakers, and 4/6-team playoffs + Toilet Bowl (`matchup.test.ts`, `schedule.test.ts`)
- [x] Connectors reject forged score/provenance/userId fields, block delimiter & path-traversal collisions via SHA-256 keys, enforce strict metric bounds, and produce deterministic demo weeks (`packages/connectors/src/connectors.test.ts`)
- [x] API token mint/list (redacting hashes), least-privilege `ff_sync_` token scope, instant revocation (`401`), idempotent webhook replay, `shortcut > manual` precedence, `413` size guard, future-date & post-`statCorrectionEndsAtUtc` `409` rejection (`apps/api/src/ingest.test.ts`)
- [x] Private league cross-league IDOR denial (`403`), commissioner-only invite/ruleset guards, invite exhaustion/revocation/expiry, future-only immutable rulesets (`v1` preserved on Week 1 while `v2` scores Week 2), Ally Flex locks, IR limits, teammate daily biometric redaction, real-vs-demo simulator isolation, Firestore batch chunking, and audited `firestore.rules` (`5/5`) (`apps/api/src/leagues.test.ts`, `apps/api/src/firebase-store.test.ts`)
- [x] Production static asset & extensionless SPA serving blocks path traversal (`400`), symlink escapes (`400`), `/api/*` fallthrough (`404`), and missing asset extension fallback (`404`) (`apps/api/src/server.test.ts`)
- [x] Frontend interactive demo engine toggles provisional live standings, enforces Ally Flex opponent lockout, tags manual entries with `"manual"` provenance, and normalizes `127.0.0.1` -> `localhost` (`apps/web/src/lib/demo-engine.test.ts`), verified end-to-end across desktop (`1280x800`) and mobile (`390x844`) viewports with zero console errors via `browser` QA

## 6. Assumptions (Autonomous Defaults)

- Weekly Ally Flex picks are non-exclusive in v1 (multiple managers can back the same non-opponent teammate, maximizing social cheering without needing waiver-order drafts).
- Sleep uses a sweet-spot bell curve (`7–9h` max) and Zone 2 minutes use weekly aggregation (`0.15 pt/min`, `180 min/wk` cap) so weekend long runs and mid-week workouts are equally rewarded.
