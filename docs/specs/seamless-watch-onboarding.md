# Spec: Milestone 7 — Seamless 3-Watch Onboarding (Apple Watch, Garmin, Pixel Watch)

- **Status:** Implementing Final Slice (Slices 01–03 Merged: PR #26, #27, #28; Slice 04 in PR)
- **ADR:** [ADR-0003](../adr/0003-seamless-native-watch-onboarding-capacitor.md)
- **Branch Stack:** `stack/m7-watches/01..04`

## Goal

Make onboarding seamless for the three target watches — **Apple Watch**, **Garmin**, and **Pixel Watch** — with one-time setup, automatic background/foreground sync, anti-cheat biometric normalization, zero manual exports, and zero regressions to the existing web app (`https://fantasy-fitness.cloud.run`).

## Watch Coverage Matrix

| Watch | iOS Native App (HealthKit) | Android Native App (Health Connect) | Web Fallback |
| --- | --- | --- | --- |
| **Apple Watch** | Direct Apple HealthKit read (`steps`, `sleep`, `workouts`, `heartRate`, `restingHR`, `vo2Max`, `exerciseMinutes`) | Not supported on Android (guide user to iPhone app or Apple Shortcut/export) | Deep link to iOS app (when configured) + Apple Shortcut / Health Auto Export webhook |
| **Garmin** | Garmin Connect -> Apple Health -> HealthKit read (1-time bridge toggle) | Garmin Connect -> Health Connect read (1-time bridge toggle) | Deep link to iOS/Android app + Health Auto Export / GPX-CSV import / Strava OAuth bridge |
| **Pixel Watch** | Fitbit OAuth fallback (when configured) | Direct Health Connect read (`steps`, `sleep`, `workouts`, `heartRate`, `restingHR`, `vo2Max`; active minutes derived from workouts) | Deep link to Android app + Fitbit OAuth (when configured) |

## Stacked Slice Breakdown

### Slice 01 — `stack/m7-watches/01-native-health-connectors-cors-and-privacy` (`merged` — PR #26 `8c6fe09`)
- Docs: ADR-0003 and this spec.
- `packages/scoring-engine`:
  - Add `"watch"` to `Provenance`.
  - Update `PROVENANCE_PRECEDENCE` to `{ oauth: 4, watch: 3, shortcut: 2, manual: 1, simulator: 0 }`.
  - Treat `"watch"` alongside `"shortcut"` for `autoOwner`, `autoWorkoutDates`, `watchDays`, and `anyShortcutUsed` / `"watch_synced"` tier.
  - Fix dual-connector OAuth workout rollover so `activeMinutes` and `zone2Minutes` take `Math.max` instead of overwriting higher watch/shortcut daily totals.
- `packages/connectors`:
  - Pure browser-safe `src/native-health.ts` + subpath export `@fantasy-fitness/connectors/native-health`.
  - `src/native-connectors.ts`: `AppleHealthKitConnector` (`apple_healthkit`) & `HealthConnectConnector` (`health_connect`), both producing `provenance: "watch"`.
  - Wire alias `@fantasy-fitness/connectors/native-health` in `apps/web/vite.config.ts`, `apps/web/tsconfig.json`, and `vitest.config.ts`.
- `apps/api`:
  - Add `apple_healthkit` & `health_connect` to `WEARABLE_ONLY_SOURCES` (never `USER_ALLOWED_CONNECTORS`); accept them strictly under `ingest_token` auth.
  - Rolling-window finalized week skipping on `ingest_token` batches (`skippedLockedCount`), checking both incoming `workout.startedAt` and existing workout `startedAt`. Keep strict `409 FINALIZED_WEEK_LOCKED` on manual/JWT writes.
  - Ingest token cap (`MAX_ACTIVE_INGEST_TOKENS = 10`) and `replaceExistingWithLabel` rotation on `POST /api/tokens/ingest`.
  - Strict exact-origin CORS allowlist (never `*`, never `Access-Control-Allow-Credentials`) applied centrally to **both** success and error responses (`Vary: Origin`), plus pre-auth `OPTIONS` preflight (`204` allowed / `403` rejected).
  - Unauthenticated `GET /privacy` HTML page (`200 OK`) covering Apple HealthKit & Google Health Connect Limited Use + deletion instructions.
  - Serve `/.well-known/apple-app-site-association` as `application/json` (404 when missing, never SPA `index.html`).
  - Expose `features.mobileApps` (`iosAppUrl`, `androidAppUrl`) in `GET /api/config/public` from `PUBLIC_IOS_APP_URL` / `PUBLIC_ANDROID_APP_URL`.

### Slice 02 — `stack/m7-watches/02-web-native-bridge-and-3-watch-onboarding` (`merged` — PR #27 `50beb45`)
- `design-director` Phase A Blueprint aligned with `docs/DESIGN.md`.
- Capacitor 8 runtime plugins in `apps/web`.
- `native-platform.ts`, `native-health.ts`, hybrid `firebase.ts`, `api.ts`/`types.ts`/`mvp-helpers.ts` (`isInAppWebView` bypass for native shell, `getPublicAppOrigin()` for invite links, `@capacitor/browser` for OAuth).
- Dismissible `"Connect Your Watch (30 sec)"` banner + brand-first 3-Watch Selector (**Apple Watch**, **Garmin**, **Pixel Watch**) across Native & Web, safe-area header inset.
- Zero web regressions + Desktop (`1280x800`) and Mobile (`390x844`) browser QA + 4-lens Reviewing Swarm (`4/4 APPROVE`).

### Slice 03 — `stack/m7-watches/03-capacitor-mobile-shell-and-packaging` (`merged` — PR #28 `c8bd391`)
- Isolated `apps/mobile/` Capacitor 8 package pointing at `apps/web/dist`.
- iOS (`Info.plist`, HealthKit + Apple Sign-In entitlements, `PrivacyInfo.xcprivacy`, SPM `swift-tools-version: 6.1`, `Google`-only trait excluding Facebook SDK, `symlink: true`) and Android (`minSdk 26`, `rgcfaIncludeGoogle = true`, `allowBackup="false"`, 6 read-only Health Connect permissions with 41 unused plugin permissions stripped via `tools:node="remove"`).
- `skipNativeAuth: true` so Firebase JS SDK owns session state.
- `.gcloudignore`, `.gitignore`, `biome.json` exclusions so native artifacts never bloat Cloud Run or Biome.
- `docs/MOBILE_RELEASE_GUIDE.md` (including pre-GA `@capgo/capacitor-health@8.14.1` metadata gap and Keychain/EncryptedSharedPreferences hardening).

### Slice 04 — `stack/m7-watches/04-mobile-ci-workflow-and-live-deploy` (`in progress`)
- `.github/workflows/mobile-build.yml` (Android debug APK + merged-manifest audit on `ubuntu-latest`, iOS Simulator unsigned build + no-Facebook check on `macos-15` Xcode 16.3+).
- Data-URI favicon in `PRIVACY_HTML` to eliminate `/favicon.ico` 404 console error.
- Finalize docs (`ARCHITECTURE.md`, `MILESTONES.md`, `METRICS.md`, this spec).
- Both `ci.yml` and `mobile-build.yml` green, merge to `main`, redeploy Cloud Run (`fantasy-fitness`, `us-east1`), verify live `https://fantasy-fitness.cloud.run` and `/privacy`.

## Security & Biometric Invariants (Fail-If-Broken Checklist)

1. `oauth (4) > watch (3) > shortcut (2) > manual (1) > simulator (0)`: client `ff_sync_` tokens cannot overwrite OAuth snapshots or forge `verified_oauth`.
2. Dual-connected OAuth workouts (`30m`) never clobber higher watch/shortcut daily `activeMinutes` (`55m`) or `zone2Minutes`.
3. `apple_healthkit` / `health_connect` posted with Firebase JWT return `403 FORBIDDEN_SOURCE`.
4. Manual entries (`wasUserEntered === true` or `recordingMethod === "manual"`) are dropped in `normalizeNativeHealthSamples`.
5. Sleep counts asleep stages only (interval-unioned to avoid double-counting overlapping sources) attributed to wake-up `endDate` shifted local date.
6. Workouts overlapping `>= 50%` collapse into a single session; `activeMinutes = Math.max(dailyExerciseMinutes, unionedWorkoutMinutes)`.
7. Zone 2 HR integration enforces strict gap caps (`<= 120s` in workout, `<= 60s` outside workout, per-sample `<= 60s`) and averages duplicate chest-strap timestamps.
8. Empty all-zero days are omitted to avoid overwriting valid watch totals from a locked phone.
9. Batch chunking never exceeds `14` days or `100` workouts per payload.
10. Automated `ingest_token` rolling sync skips finalized prior-week dates and reports `skippedLockedCount` without dropping today's metrics; manual/JWT writes still fail with `409 FINALIZED_WEEK_LOCKED`.
11. `POST /api/tokens/ingest` caps active tokens at `10` and supports `replaceExistingWithLabel` rotation.
12. Exact-origin CORS allowlist returns `Access-Control-Allow-Origin` and `Vary: Origin` on success **and** `HttpError` responses (including `401`, `409`, `413`, `500`); never `*`, never `Access-Control-Allow-Credentials`; `OPTIONS` preflight returns `204` for allowed origins and `403` without `ACAO` for disallowed origins.
13. `GET /privacy` returns `200 OK` HTML unauthenticated; `/.well-known/apple-app-site-association` serves `application/json` or `404` (never `index.html`).
