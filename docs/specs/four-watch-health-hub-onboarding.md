# Feature Spec: 4-Watch Native Health Hub Onboarding & Anytime Data-Pull Check

> **Update (2026-12-22):** League chat (including the web read-only feed) was removed before launch, and **Check Data Pull** is now **Sync Now** in Settings → Watch and data.
>
> **Update (2026-12-20):** The public demo (demo host, demo leagues, client demo engine) was removed in favor of staging; see [`remove-demo.md`](./remove-demo.md). Demo references below are historical.

- **Slug:** `four-watch-health-hub-onboarding`
- **Status:** `Implemented`
- **Milestone:** `Milestone 10`
- **PR Strategy:** `Stacked PRs`
- **ADR:** [`ADR-0005`](../adr/0005-universal-native-health-hub-watch-only.md)
- **Owner / PR(s):** `stack/watch-onboarding/01..03`

## 1. Problem & Goal

The previous watch onboarding flow (`SyncHubPanel.tsx`, 1,605 lines) overwhelmed new users with a 3-tab `"CHOOSE A DOOR"` maze, Fitbit/Strava OAuth cards, a 5 MB CSV/JSON dropzone, raw Apple Shortcuts/webhook JSON blocks, 1-Tap Studio Check-In tiles, and an 8-field manual entry form. Users asked for a drastically simpler onboarding supporting **Apple Watch, Garmin, Pixel Watch, and WHOOP** only — with **zero Fitbit, zero Strava, zero CSV import, zero manual logging**, automatic daily pulls, and an anytime **"Check Data Pull"** verification button.

Because Apple HealthKit (iOS) and Google Health Connect (Android) are strictly on-device OS SDKs, watch linking and raw health pulls run in our existing Capacitor mobile shell (`apps/mobile`), while `apps/web` continues to power **both** the mobile app UI and the web companion (`app.fantasyfitness.club`). The unified product flow drives new users from the frontsite (`fantasyfitness.club`) to download the iOS or Android app to set up and play, while the web side serves as a crisp read-only scoreboard for viewing live matchups, standings, watch ledger, and privacy/data controls.

## 2. Scope & Non-Goals

- **In Scope:**
  - Support **4 wearables** in a clean `2x2` grid: **Apple Watch**, **Garmin**, **Pixel Watch**, **WHOOP** — all powered under the hood by **Apple Health (iOS)** and **Health Connect (Android)**.
  - Enforce watch-only ingestion in `apps/api`: disable `source: "manual"` / `clearManualWorkoutDates`, retire Fitbit/Strava OAuth start/exchange/sync, and retire `/api/ingest/health-auto-export` and `/api/ingest/test`.
  - Tighten `GET /api/me/sync-status` to require at least 1 real `provenance: "watch"` snapshot or workout and return concrete `latestPull` diagnostics.
  - Once-a-day automatic native sync cadence (same shifted local day < 24h throttles; new local day or `force: true` pulls).
  - WHOOP-safe permission check (do not reject if `steps` is toggled off while `sleep`, `workouts`, `heartRate`, or `restingHeartRate` is allowed) and fix 0-sample `no_data` false-connected bug.
  - Anytime **"Check Data Pull"** card in `SyncOnboardingView`, `SettingsView`, and `AllyAndSyncView` (with read-only 7-day watch ledger).
  - Preserve `?join=` invite codes cleanly on Web (both `sessionStorage` and `localStorage`) with a 1-tap Copy Invite Code button, plus Capacitor `getLaunchUrl()` / `appUrlOpen` deep-link handling on native mobile.
  - Hold onboarding confirmation receipt (`Continue to My Leagues ->` / `Continue to League Invite ->`) after verification transitions from `false` -> `true`.
  - Clear **Mobile Full Play (`isNative === true`)** vs **Web Read-Only Scoreboard (`isWebViewer = !isNative && !isDemoHost`)** boundary across `LoginView`, `SyncOnboardingView`, `SettingsView`, `MatchupView`, `LeagueChatCard`, `AllyAndSyncView`, and `LeaguesView`.
  - Frontsite (`apps/marketing`) App Store / Google Play download CTAs wired to runtime `/app-config.js` (`iosAppUrl`, `androidAppUrl`) with graceful beta install fallback when unset.
  - Remove Fitbit, Strava, CSV, and manual check-in copy from `apps/web`, `apps/marketing`, `PRIVACY_HTML`, and `TERMS_HTML`.
- **Out of Scope:**
  - Rewriting the app in separate SwiftUI/Kotlin codebases (we keep shared `apps/web` + Capacitor `apps/mobile`).
  - Removing legacy `"oauth" | "shortcut" | "manual"` values from read-side scoring `Provenance` types (preserved for historical finalized weeks).
  - Removing `POST /api/tokens/ingest` (required by native mobile `ensureNativeSyncToken`).
  - Removing `DELETE /api/oauth/:provider` or `DELETE /api/me/data` (preserved for user cleanup/purge).

## 3. Behavior, Interfaces & Edge Cases

### Supported Wearable Matrix

| Wearable | iOS Native App (`apple_healthkit`) | Android Native App (`health_connect`) | Web Browser (`!isNativeApp()`) |
| :--- | :--- | :--- | :--- |
| **Apple Watch** | 1-tap HealthKit connect + auto Check Data Pull | Note: Apple Watch pairs with iPhone; sign in on iOS app | Guide to iOS/Android app + server pull status check |
| **Garmin** | 2-step: Garmin Connect -> Apple Health toggle + Connect | 2-step: Garmin Connect -> Health Connect toggle + Connect | Guide to iOS/Android app + server pull status check |
| **Pixel Watch** | Note: Pixel Watch pairs with Android; sign in on Android app | 1-line tip (Pixel Watch app -> Health Connect) + 1-tap Connect | Guide to iOS/Android app + server pull status check |
| **WHOOP** | 2-step: WHOOP -> Apple Health toggle (keep Steps on) + Connect | 2-step: WHOOP -> Health Connect toggle (keep Steps on) + Connect | Guide to iOS/Android app + server pull status check |

### Unified Flow: Mobile Full Play vs. Web Read-Only Scoreboard

| Surface / Capability | Mobile App (`isNative === true`) | Web Companion (`isWebViewer = !isNative && !isDemoHost`) |
| :--- | :--- | :--- |
| **Frontsite (`fantasyfitness.club`)** | Deep links (`?join=`, `?tab=`) handled via `appUrlOpen` | Primary CTAs guide to App Store / Google Play (beta card when unset) + `Open Web Scoreboard` (`Log in`) |
| **`LoginView`** | Standard Google / Apple Sign-In + invite preview | `WEB SCOREBOARD` stamp, Copy Invite Code, and `MobileAppCallout` download strip |
| **Unverified / Zero-League State** | 3-step `WatchConnectPanel` (2x2 watch picker) + `DataPullCheckCard` | `Finish Setup in the Mobile App` handoff (`WEB VIEWER` stamp), Copy Invite Code, `MobileAppCallout`, and `Already Set Up on Your Phone?` `Check Data Pull` |
| **Matchup & Standings** | Full view + `Set Ally Flex`, `Apply IR Pass`, Pre-Season lobby edits | Full view (week switcher, Scoring Rules modal, Share Card 9:16, `.ics`, Copy Summary, `includeProvisional` toggle, brackets); mutation controls replaced with mobile callout |
| **Locker Room Chat** *(removed from the UI in `league-page-two-tabs`)* | Full feed, filter, refresh, post, react, delete | Read-only feed, `Week N`/`All` filter, refresh, reaction counts (no composer/delete/toggle) |
| **Ally & Watch Ledger** | Interactive Ally Flex picker + Watch picker + 7-day ledger + `Check Data Pull` | Target week selector, read-only Ally Flex summary, 7-day ledger + server `Check Data Pull` |
| **Leagues & Commissioner** | Create/join leagues, mint/revoke invites, rulesets, settings, lock schedule, drop/leave/delete | Read-only `My Leagues` switcher, ruleset version history, and league roster (no create/join/edit forms) |
| **Settings & Compliance** | `DataPullCheckCard`, `WatchConnectPanel`, `Privacy & Data Control` (`DELETE /api/me/data`), `Sign Out` | `DataPullCheckCard`, read-only `Mobile App Watch Connection` card, `Privacy & Data Control` (`DELETE /api/me/data`), `Sign Out` |

### API Enforcement & Error Codes

- `POST /api/ingest/metrics` with user JWT + `source: "manual"`, omitted `source`, or non-empty `clearManualWorkoutDates` -> `403 MANUAL_LOGGING_DISABLED`.
- `POST /api/ingest/metrics` with user JWT + any source in `WEARABLE_ONLY_SOURCES` -> `403 FORBIDDEN_SOURCE`.
- `POST /api/ingest/metrics` with `ff_sync_` token + `source` not in `{"apple_healthkit", "health_connect"}` -> `403 FORBIDDEN_SOURCE`.
- `POST /api/ingest/health-auto-export` and `POST /api/ingest/test` -> `410 WEBHOOK_RETIRED`.
- `POST /api/oauth/:provider/start`, `POST /api/oauth/exchange`, `POST /api/oauth/:provider/exchange`, `POST /api/oauth/:provider/sync` -> `410 OAUTH_PROVIDER_RETIRED`.
- `GET /api/oauth/connections` returns `{ available: { strava: false, fitbit: false }, connections }`.
- `DELETE /api/oauth/:provider` and `DELETE /api/me/data` remain active for cleanup.
- `GET /api/config/public` returns `features.appleWatchShortcuts: false`, `features.appleShortcutUrl: null`, `features.oauth: { strava: false, fitbit: false }`.

### `GET /api/me/sync-status` Contract

```ts
export type WatchSyncSource = "apple_healthkit" | "health_connect";

export interface SyncLatestPull {
  localDate: string;
  source: WatchSyncSource;
  steps: number;
  sleepMinutes: number;
  zone2Minutes: number;
  activeMinutes: number;
  workoutCount: number;
  restingHr: number | null;
  vo2Max: number | null;
}

export interface SyncVerificationStatus {
  checkedAt: string;
  status: "verified" | "token_only_no_data" | "not_connected";
  verified: boolean;
  activeSource: WatchSyncSource | null;
  activeDeviceLabel: string | null;
  lastDeviceSyncAt: string | null;
  watchSnapshotCount: number;
  watchWorkoutCount: number;
  latestPull: SyncLatestPull | null;
  // Backwards-compatible summary fields
  methods: SyncVerificationMethod[];
  connectedProviders: OAuthProvider[];
  verifiedTokenCount: number;
  realSnapshotCount: number;
  latestSnapshotDate: string | null;
  latestProvenance: Provenance | null;
  verifiedAt: string | null;
}
```

- **Edge case (WHOOP 0-step day):** A watch snapshot with `steps: 0` and `sleepMinutes: 460`, `restingHr: 51`, `activeMinutes: 45`, `workoutCount: 1` verifies as `status: "verified"`, `verified: true`, with full `latestPull` telemetry.
- **Edge case (workout-only pull):** If `watchSnapshots.length === 0` and `watchWorkouts.length > 0`, `verified` is still `true` and `latestPull` is synthesized from the latest watch workout's UTC date, count, and rounded duration minutes.
- **Edge case (token created, 0 samples):** `verified: false`, `status: "token_only_no_data"`, `latestPull: null`. ~~Still blocks non-demo `POST /api/leagues` and `POST /api/leagues/join` with `403 SYNC_VERIFICATION_REQUIRED`.~~ The sync gate and `SyncOnboardingView` were removed; see [`mobile-walkthrough-and-modern-ui.md`](./mobile-walkthrough-and-modern-ui.md).
- **Edge case (iOS silent read denial / Garmin or WHOOP toggle off):** Native `syncNativeWatchHealth` returns `skipReason: "no_data"` with `syncedAt: null` and does **not** set local `watchConnected = true` or `lastSyncAt`.

## 4. PR Stack Breakdown

| Slice | Branch | Base Branch | Focused Scope | Independent Acceptance Check |
| :--- | :--- | :--- | :--- | :--- |
| `01` | `stack/watch-onboarding/01-api-watch-only-and-pull-check` | `main` (merged `PR #39`, `6669c5f`) | ADR-0005, this spec, watch-only `ingest.ts`, retired `oauth.ts`, upgraded `sync-verification.ts`, `server.ts` public config + legal copy, updated `apps/api` tests | `lint`, `typecheck`, `test`, `build` pass; 3-lens review `APPROVE`; CI green |
| `02` | `stack/watch-onboarding/02-four-watch-onboarding-and-pull-check-ui` | `main` (merged `PR #40`, `38425bc`) | `apps/web` daily auto-pull + WHOOP perms + `no_data` fix, `WatchConnectPanel` + `DataPullCheckCard` replacing `SyncHubPanel`, `MobileAppCallout`, native `appUrlOpen` deep link, Web Read-Only Scoreboard vs Mobile Full Play, expanded `WatchOnboarding.test.ts`, browser screenshots | `lint`, `typecheck`, `test`, `build` pass; desktop+mobile browser QA; 4-lens review resolved; `CI` + `Mobile Build` green |
| `03` | `stack/watch-onboarding/03-frontsite-app-download-and-web-scoreboard` | `main` (after Slice 02 merges) | Runtime `/app-config.js` `iosAppUrl` / `androidAppUrl` plumbing in `apps/api` & `apps/marketing/server.mjs`, frontsite App Store / Google Play download CTAs + beta fallback + `Open Web Scoreboard`, updated living docs & metrics, browser screenshots | `lint`, `typecheck`, `test`, `build` pass; desktop+mobile browser QA; 4-lens review `APPROVE`; `CI` green |

## 5. Fail-if-Broken Test Plan & Acceptance Criteria

- [x] User JWT `source: "manual"`, omitted `source`, or `clearManualWorkoutDates` -> `403 MANUAL_LOGGING_DISABLED` (`apps/api/src/ingest.test.ts`).
- [x] Device token `apple_shortcut`, `health_auto_export`, or omitted `source` -> `403 FORBIDDEN_SOURCE` (`apps/api/src/ingest.test.ts`).
- [x] `/api/ingest/health-auto-export` and `/api/ingest/test` -> `410 WEBHOOK_RETIRED` (`apps/api/src/ingest.test.ts`).
- [x] `/api/oauth/:provider/start`, `/exchange`, `/sync` -> `410 OAUTH_PROVIDER_RETIRED`; `DELETE /api/oauth/:provider` and `DELETE /api/me/data` still work (`apps/api/src/oauth.test.ts`).
- [x] `GET /api/me/sync-status` returns `token_only_no_data` (`verified: false`) when token exists with 0 watch records, and `verified: true` with `latestPull` on `apple_healthkit` / `health_connect` including a 0-step WHOOP day (`apps/api/src/ingest.test.ts`, `apps/api/src/leagues.test.ts`).
- [x] Once-a-day throttle boundary (same local day < 24h throttles; next local day pulls; `>= 24h` pulls; future timestamp throttles; `force: true` always pulls) (`apps/web/src/lib/native-health.test.ts`).
- [x] `no_data` (`0 samples`) never calls `setWatchConnected(true)` or `setLastSyncAt` (`apps/web/src/lib/native-health.test.ts`).
- [x] WHOOP `requestNativeHealthPermissions` succeeds when `steps` is denied if `sleep`/`workouts`/`heartRate` are allowed (`apps/web/src/lib/native-health.test.ts`).
- [x] Component render tests verify all 4 wearables, `"Check Data Pull"`, Web `LoginView`/`SyncOnboardingView` handoff, and Read-Only Web Scoreboard across `LeaguesView`, `MatchupView`, `LeagueChatCard`, `AllyAndSyncView`, and `SettingsView` (`apps/web/src/components/WatchOnboarding.test.ts`).
- [x] Runtime `/app-config.js` store URL sanitization and frontsite App Store / Google Play + beta fallback contract tests (`apps/api/src/server.test.ts`, `apps/marketing/src/server.test.ts`, `apps/marketing/src/lib/marketing-helpers.test.ts`, `apps/marketing/src/app-contract.test.ts`).
- [x] Native GitHub CI (`Checks` pending PR #41 merge gate; `lint`, `typecheck`, `test`, `build` all green locally on `218/218` tests).

## 6. Assumptions (Autonomous Defaults)

- `simulator` remains strictly in `USER_ALLOWED_CONNECTORS` on the API solely for `isDemo: true` leagues/tests; it never verifies accounts for real leagues.
- Pixel Watch setup tip avoids the word `"Fitbit"` entirely (says `"Pixel Watch companion app -> Health Connect"`) so users never see Fitbit in onboarding.
- `PUBLIC_IOS_APP_URL` / `PUBLIC_ANDROID_APP_URL` (or `IOS_APP_URL` / `ANDROID_APP_URL`) remain optional; when unset, frontsite and Web handoff show clear beta install guidance without dead buttons or 404s.
