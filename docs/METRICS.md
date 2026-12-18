# Fantasy Fitness — Flow Metrics & Workflow Evolution Log

Maintained by the **Metrics & Workflow Retro Team** ([`metrics-analyst`](../.agents/plugins/dev-lifecycle/agents/metrics-analyst.md) via [`workflow-retro`](../.agents/plugins/dev-lifecycle/skills/workflow-retro/SKILL.md)).

## Key Effectiveness KPIs

- **First-Pass CI Rate:** % of PRs whose native GitHub CI (`Checks`) passes on the first push.
- **Dev <-> QA Rounds:** Number of Dev -> QA -> Dev iterations needed to reach `PASS`.
- **Review Swarm Rounds:** Number of 3/4-lens Reviewing Swarm cycles (3 non-UI, 4 UI) needed to reach unanimous `APPROVE`.
- **Human Escalation Rate:** % of tasks exceeding 5 QA/Review rounds and requiring user intervention.
- **Post-Merge Defect / Follow-up Rate:** Bugs or weak-test escapes discovered after PR merge.

> **Anti-Goodhart Rule:** Never optimize round counts or speed by weakening fail-if-broken tests, removing security checks, or loosening `APPROVE` standards. Pruning rigid/bloated prompts for clearer thinking is encouraged; lowering the quality bar is forbidden.

---

## Shipped PR & Stack Scorecard

| Date | PR / Stack | Strategy | Dev/QA Rounds | Review Rounds | 1st-Pass CI | Escalated? | Notes |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| 2026-12-17 | PR #2 (`chore/dev-lifecycle-harness`) | Single PR | 1 | 2 | Yes | No | Cleaned legacy PR #1 scaffold; added `AUTO_MERGE_ON_GREEN` + `bun` CI support |
| 2026-12-17 | PR #5 (`stack/mvp/01-docs-scaffold`) | Stack 1/5 | 1 | 2 | Yes | No | Think Tank converged PRD/ADR/Spec + hardened `.gitignore`/`.gcloudignore` + TS workspace + 22 tests (`f55ef4f`) |
| 2026-12-17 | PR #12 (`stack/mvp/02-scoring-engine`) | Stack 2/5 | 1 | 3 | Yes | No | Pure scoring curves, DST calendar, Ally Flex & playoffs; R2–R3 review caught 12-team Toilet Bowl & lexical tiebreak masking; 54 tests (`70c09af`) |
| 2026-12-17 | PR #13 (`stack/mvp/03-connectors-ingest`) | Stack 3/5 | 1 | 2 | Yes | No | Connectors + webhook ingest API + least-privilege `ff_sync_` tokens; caught empty-body `settled` hang & streaming `413`; 65 tests (`d09f796`) |
| 2026-12-17 | PR #14 (`stack/mvp/04-leagues-rules`) | Stack 4/5 | 1 | 3 | Yes | No | Private leagues, revocable invites, atomic versioned rulesets, playoff Ally Flex locks, `firestore.rules` (`5/5`), simulator isolation; 73 tests (`23e5bf8`) |
| 2026-12-18 | PR #15 (`stack/mvp/05-web-mvp-deploy`) | Stack 5/5 | 2 | 2 | Yes | No | ESPN dark broadcast React/Vite PWA, static SPA serving with path/symlink guards; interactive `browser` QA + API contract audit caught live standings `isFinal`, Ally pick persistence, and `startedAt` payload; 80 tests (`62e1635`) |
| 2026-12-18 | PR #16 (`chore/cloud-run-gcloudignore`) | Single PR | 1 | — | Yes | No | Cloud Run `--no-build` packaging exclusions & Firebase config runtime bundling (`d03e486`) |
| 2026-12-18 | PR #17 (`feat/design-team-and-spec`) | Single PR | 1 | 2 | Yes | No | Added Broadcast Design Team (`design-director`, `design-studio`, `reviewer-design` lens) & `docs/DESIGN.md` (`e5bd146`) |
| 2026-12-18 | PR #18 (`feat/fantasy-football-ui-revamp`) | Single PR | 2 | 2 | Yes | No | Official ESPN Fantasy Football UI revamp (`#EDEFF2` canvas, `#121316` chrome, `#CC0000` accent, self-hosted Barlow Condensed/Inter, `ScoreboardTicker`, `TeamShield`, symmetrical box score); 4-lens review + `browser` QA caught Semifinal `byeUserId` masking, Demo invite guard, light-in-dark focus ring, & font MIME coverage; 85 tests |
| 2026-12-18 | PR #19 (`stack/usable-mvp/01-connectors-sync`) | Stack 1/3 | 1 | 2 | Yes | No | Health Auto Export (`512 KiB`), CSV/JSON `parseHealthImportText`, `POST /api/ingest/test`, & `clearManualWorkoutDates` (`5559ba8`) |
| 2026-12-18 | PR #20 (`stack/usable-mvp/02-league-lifecycle`) | Stack 2/3 | 1 | 2 | Yes | No | Public invite preview, `lockedSchedule`, pre-season edit/leave/delete, post-lock `cheeringForMe`, Firestore write guard; 93 tests (`c503d96`) |
| 2026-12-18 | PR #21 (`stack/usable-mvp/03-web-usable-mvp`) | Stack 3/3 | 2 | 2 | Yes | No | Invite ticket, 0-league Launchpad, Pre-Season Lobby, 3-path Watch Sync Hub + live token test + CSV/JSON parser, Sleep `hrs/min`, 7-day ledger, Monday kickoff picker; R2 review hardened token masking/sign-out/Launchpad isolation & ledger dedup; 100 tests (`3e213a0`) |
| 2026-12-18 | PR #22 (`stack/beta-pmf/01-scoring-v2-merge-and-integrity`) | Stack 1/4 | 1 | 2 | Yes | No | `ADR-0002`, `beta-pmf-v2` spec, presets, humane `>9h` sleep, field-level merge, `SyncTrustSummary`, 28d CRDO baseline, shift `dayResetHour`, `autoRolloverAllyFlex`, IR fallback, `replaceDepartedMemberInSchedule` (`2942175`) |
| 2026-12-18 | PR #23 (`stack/beta-pmf/02-oauth-connectors-and-csv-parsers`) | Stack 2/4 | 1 | 2 | Yes | No | Strava & Fitbit OAuth2/PKCE + AES-GCM, Whoop/Garmin/Fitbit/Strava CSV parsers, browser spoof block, Sunday manual lock, `DELETE /api/me/data`, `firestore.rules` `5/5` deployed (`6afa42f`) |
| 2026-12-18 | PR #24 (`stack/beta-pmf/03-league-social-roster-and-scoring-api`) | Stack 3/4 | 2 | 3 | Yes | No | Zero write-on-GET quota hardening, `leagueMessages` social API, presets/24-cap/`Redemption Cup`/shift API, real 28d CRDO baseline, IR Sunday lock & fallback, transactional drop/replace; 123 tests (`5d6b3a2`) |
| 2026-12-18 | PR #25 (`stack/beta-pmf/04-web-onboarding-social-and-a11y-polish`) | Stack 4/4 | 2 | 2 | Yes | No | `design-director` Phase A Blueprint, 3-Door Gear Hub + Studio Check-In, Locker Room Chat, 9:16 Share Card PNG, `.ics` Sunday lock, presets/shift UI, WebView warning, Privacy modal, semantic box-score table & mobile compaction; `4/4 APPROVE`; 131 tests (`e87bd64`) |
| 2026-12-18 | PR #26 (`stack/m7-watches/01-native-health-connectors-cors-and-privacy`) | Stack 1/4 | 1 | 2 | Yes | No | `ADR-0003`, `watch` provenance rank, pure native health normalizer + connectors, rolling finalized-week skip, token cap/rotation, strict CORS, static `/privacy`; 141 tests (`8c6fe09`) |
| 2026-12-18 | PR #27 (`stack/m7-watches/02-web-native-bridge-and-3-watch-onboarding`) | Stack 2/4 | 2 | 3 | Yes | No | Capacitor 8 web bridge, hybrid Google/Apple sign-in, 3-Watch Selector, safe-area & jargon polish; R1 native plugin source audit caught Android `exerciseTime` crash, iOS `exerciseTime` `readSamples`, `HKWasUserEntered: "1"`, per-day HR truncation, & `force: true` test gap; `4/4 APPROVE`; 153 tests (`50beb45`) |
| 2026-12-18 | PR #28 (`stack/m7-watches/03-capacitor-mobile-shell-and-packaging`) | Stack 3/4 | 1 | 2 | Yes | No | Isolated `apps/mobile/` Capacitor 8 iOS (SPM `6.1`, `Google`-only trait) & Android (`minSdk 26`, `rgcfaIncludeGoogle = true`, 6 read-only Health Connect perms / 41 removed), `MOBILE_RELEASE_GUIDE.md`; R1 review caught missing `rgcfaIncludeGoogle = true`, `skipNativeAuth: true`, & default Facebook SPM trait; `3/3 APPROVE` (`c8bd391`) |
| 2026-12-18 | `stack/m7-watches/04-mobile-ci-workflow-and-live-deploy` | Stack 4/4 | 1 | 1+ | Pending | No | `.github/workflows/mobile-build.yml` (Android APK + merged-manifest check, iOS Simulator Xcode 16.3+ + no-Facebook check), `/privacy` data-URI favicon fix, docs refresh, Cloud Run deploy |

---

## Workflow Evolution Log

Records surgical, right-sized updates made by `workflow-retro` (including both added guardrails and removed prompt complexity):

- **2026-12-17 (PR #2):** Established Stage 1 Think Tank Swarm, Stacked PR decomposition, fail-if-broken tests, 5-round Dev/QA/Review loops, native CI (`main` + `stack/**`), zero-impact CVE auto-merge, Metrics Retro loop, and updated autonomy to `AUTO_MERGE_ON_GREEN` per user authorization.
- **2026-12-18 (PR #14 -> Slice 5):** Kept `browser` interactive E2E QA mandatory before final review on client slices—live clicking caught a real discrepancy between client Demo standings (`isFinal` provisional flag) and server evaluation plus cross-tab Ally Flex selection hydration that unit tests alone initially missed, and Round 1 swarm review plus `client-contract.test.ts` caught a live-API workout `startedAt` schema mismatch; all codified in tests (`80` tests).
- **2026-12-18 (Retro -> Broadcast Design Team):** User feedback flagged that Slice 5's dark-slate + rose/emerald styling looked AI-generated rather than official fantasy football. Added `docs/DESIGN.md` (authentic ESPN/NFL broadcast light canvas + obsidian chrome palette, Barlow Condensed/Inter typography, mandatory box-score patterns, explicit Anti-AI-Slop rules), the `design-director` / `design-studio` workflow (Pre-Dev UI Blueprint + Post-Dev visual audit), and a 4th read-only `reviewer-design` Reviewing Swarm lens enforced on every UI PR via rendered desktop/mobile screenshots.
- **2026-12-18 (Retro -> 25-Persona PMF Study -> Stacked v2 Delivery):** Ran 25 parallel `product-reviewer` personas against the live Cloud Run site (`0%` Sean Ellis, `3.64/10` mean PMF) before writing code, fed top 3 bottlenecks through a 3-agent Think Tank, locked Web PWA canonical strategy (`ADR-0002`), verified strict workspace TypeScript contracts (`SyncTrustSummary`, `MatchupSideScore`) before UI wiring, and shipped 4 stacked PRs cleanly via `AUTO_MERGE_ON_GREEN`.
- **2026-12-18 (Retro -> Native Plugin Source Audit):** Reading installed native plugin sources (`HealthDataType.kt`, `Health.swift`, `AndroidManifest.xml`, `build.gradle`, `Package.swift`) during review caught multiple real-device crashes/policy traps before TestFlight/Play submission (Android `exerciseTime` crash, iOS `queryAggregated("exerciseTime")` rejection, `HKWasUserEntered: "1"`, 41 extra Health Connect permissions stripped in Slice 03, missing `rgcfaIncludeGoogle = true`, `skipNativeAuth: true`, and default `Facebook` SPM trait). Always inspect merged manifests & native plugin sources on mobile slices.
