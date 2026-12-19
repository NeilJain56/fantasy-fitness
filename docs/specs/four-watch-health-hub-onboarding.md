# Feature Spec: 4-Watch Native Health Hub Onboarding & Anytime Data-Pull Check

- **Slug:** `four-watch-health-hub-onboarding`
- **Status:** `In Progress (Slice 01/02)`
- **Milestone:** `Milestone 10`
- **PR Strategy:** `Stacked PRs`
- **ADR:** [`ADR-0005`](../adr/0005-universal-native-health-hub-watch-only.md)
- **Owner / PR(s):** `stack/watch-onboarding/01..02`

## 1. Problem & Goal

The previous watch onboarding flow (`SyncHubPanel.tsx`, 1,606 lines) overwhelmed new users with a 3-tab `"CHOOSE A DOOR"` maze, Fitbit/Strava OAuth cards, a 5 MB CSV/JSON dropzone, raw Apple Shortcuts/webhook JSON blocks, 1-Tap Studio Check-In tiles, and an 8-field manual entry form. Users asked for a drastically simpler onboarding supporting **Apple Watch, Garmin, Pixel Watch, and WHOOP** only — with **zero Fitbit, zero Strava, zero CSV import, zero manual logging**, automatic daily pulls, and an anytime **"Check Data Pull"** verification button.

Because Apple HealthKit (iOS) and Google Health Connect (Android) are strictly on-device OS SDKs, watch linking and raw health pulls run in our existing Capacitor mobile shell (`apps/mobile`), while `apps/web` continues to power **both** the mobile app UI and the web companion (`app.fantasyfitness.club`).

## 2. Scope & Non-Goals

- **In Scope:**
  - Support **4 wearables** in a clean `2x2` grid: **Apple Watch**, **Garmin**, **Pixel Watch**, **WHOOP** — all powered under the hood by **Apple Health (iOS)** and **Health Connect (Android)**.
  - Enforce watch-only ingestion in `apps/api`: disable `source: "manual"` / `clearManualWorkoutDates`, retire Fitbit/Strava OAuth start/exchange/sync, and retire `/api/ingest/health-auto-export` and `/api/ingest/test`.
  - Tighten `GET /api/me/sync-status` to require at least 1 real `provenance: "watch"` snapshot or workout and return concrete `latestPull` diagnostics.
  - Once-a-day automatic native sync cadence (same shifted local day < 24h throttles; new local day or `force: true` pulls).
  - WHOOP-safe permission check (do not reject if `steps` is toggled off while `sleep`, `workouts`, `heartRate`, or `restingHeartRate` is allowed) and fix 0-sample `no_data` false-connected bug.
  - Anytime **"Check Data Pull"** card in `SyncOnboardingView`, `SettingsView`, and `AllyAndSyncView` (with read-only 7-day watch ledger).
  - Preserve `?join=` invite codes cleanly on Web onboarding with a 1-tap Copy Invite Code button.
  - Hold onboarding confirmation receipt (`Continue to My Leagues ->` / `Continue to League Invite ->`) after verification transitions from `false` -> `true`.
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
- **Edge case (token created, 0 samples):** `verified: false`, `status: "token_only_no_data"`, `latestPull: null`. Still blocks non-demo `POST /api/leagues` and `POST /api/leagues/join` with `403 SYNC_VERIFICATION_REQUIRED`.
- **Edge case (iOS silent read denial / Garmin or WHOOP toggle off):** Native `syncNativeWatchHealth` returns `skipReason: "no_data"` with `syncedAt: null` and does **not** set local `watchConnected = true` or `lastSyncAt`.

## 4. PR Stack Breakdown

| Slice | Branch | Base Branch | Focused Scope | Independent Acceptance Check |
| :--- | :--- | :--- | :--- | :--- |
| `01` | `stack/watch-onboarding/01-api-watch-only-and-pull-check` | `main` | ADR-0005, this spec, watch-only `ingest.ts`, retired `oauth.ts`, upgraded `sync-verification.ts`, `server.ts` public config + legal copy, updated `apps/api` tests | `lint`, `typecheck`, `test`, `build` pass; 3-lens review `APPROVE`; CI green |
| `02` | `stack/watch-onboarding/02-four-watch-onboarding-and-pull-check-ui` | `main` (after Slice 01 merges) | Daily auto-pull + WHOOP perms + `no_data` fix, `WatchConnectPanel` + `DataPullCheckCard` replacing `SyncHubPanel`, simplified onboarding/settings/read-only ledger, marketing & living docs, browser screenshots | `lint`, `typecheck`, `test`, `build` pass; desktop+mobile browser QA; 4-lens review `APPROVE`; `CI` + `Mobile Build` green |

## 5. Fail-if-Broken Test Plan & Acceptance Criteria

- [ ] User JWT `source: "manual"`, omitted `source`, or `clearManualWorkoutDates` -> `403 MANUAL_LOGGING_DISABLED` (`apps/api/src/ingest.test.ts`).
- [ ] Device token `apple_shortcut`, `health_auto_export`, or omitted `source` -> `403 FORBIDDEN_SOURCE` (`apps/api/src/ingest.test.ts`).
- [ ] `/api/ingest/health-auto-export` and `/api/ingest/test` -> `410 WEBHOOK_RETIRED` (`apps/api/src/ingest.test.ts`).
- [ ] `/api/oauth/:provider/start`, `/exchange`, `/sync` -> `410 OAUTH_PROVIDER_RETIRED`; `DELETE /api/oauth/:provider` and `DELETE /api/me/data` still work (`apps/api/src/oauth.test.ts`).
- [ ] `GET /api/me/sync-status` returns `token_only_no_data` (`verified: false`) when token exists with 0 watch records, and `verified: true` with `latestPull` on `apple_healthkit` / `health_connect` including a 0-step WHOOP day (`apps/api/src/ingest.test.ts`, `apps/api/src/leagues.test.ts`).
- [ ] Once-a-day throttle boundary (same local day < 24h throttles; next local day pulls; `>= 24h` pulls; future timestamp throttles; `force: true` always pulls) (`apps/web/src/lib/native-health.test.ts`).
- [ ] `no_data` (`0 samples`) never calls `setWatchConnected(true)` or `setLastSyncAt` (`apps/web/src/lib/native-health.test.ts`).
- [ ] WHOOP `requestNativeHealthPermissions` succeeds when `steps` is denied if `sleep`/`workouts`/`heartRate` are allowed (`apps/web/src/lib/native-health.test.ts`).
- [ ] Component render tests verify all 4 wearables + `"Check Data Pull"` + zero Fitbit/Strava/CSV/manual copy + receipt & 0-data diagnostics + pending invite copy (`apps/web/src/components/WatchOnboarding.test.ts`).
- [ ] Marketing contract tests assert `["Apple Watch", "Garmin", "Pixel Watch", "WHOOP"]` and forbid `"Fitbit"`, `"Strava"`, `"CSV"`, and `"Manual check-in"` (`apps/marketing/src/app-contract.test.ts`).
- [ ] Native GitHub CI (`Checks` + `Mobile Build`) passes green on both PRs.

## 6. Assumptions (Autonomous Defaults)

- `simulator` remains strictly in `USER_ALLOWED_CONNECTORS` on the API solely for `isDemo: true` leagues/tests; it never verifies accounts for real leagues.
- Pixel Watch setup tip avoids the word `"Fitbit"` entirely (says `"Pixel Watch companion app -> Health Connect"`) so users never see Fitbit in onboarding.
- `PUBLIC_IOS_APP_URL` / `PUBLIC_ANDROID_APP_URL` remain optional; when unset, Web onboarding shows clear store-pending guidance without dead buttons.
