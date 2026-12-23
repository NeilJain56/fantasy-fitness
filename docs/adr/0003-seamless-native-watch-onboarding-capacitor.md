# ADR-0003: Seamless Native Watch Onboarding via Capacitor 8 Companion Apps

> **Update (2026-12-22):** The shell now runs Capacitor 9. The fallback rails kept here (Strava/Fitbit OAuth, Shortcuts, manual entry, simulator) were retired by [ADR-0005](./0005-universal-native-health-hub-watch-only.md).

- **Status:** Accepted
- **Date:** 2026-12-18
- **Supersedes / Extends:** [ADR-0002](0002-web-pwa-canonical-and-native-companion-blueprint.md) (activates Phase 2 Capacitor shell for Apple Watch, Garmin, and Pixel Watch)
- **Slices:** `stack/m7-watches/01..04`

## Context

Milestone 6 deployed the web MVP (`https://fantasy-fitness.cloud.run`) with honest sync rails (OAuth for Strava/Fitbit, Apple Shortcut webhook, Health Auto Export webhook, file import, manual fallback). However, the user's top three watches are **Apple Watch**, **Garmin**, and **Pixel Watch**, and web browsers cannot read Apple HealthKit or Google Health Connect directly without requiring users to configure Shortcuts, webhooks, or manual exports.

Evaluating options:
1. **Pure Web / PWA:** Zero access to Apple HealthKit or Android Health Connect. Garmin Personal Health API requires partner approval (`>= 10k` users or commercial partner tier), whereas Garmin writes seamlessly to Apple Health (iOS) and Health Connect (Android) via Garmin Connect.
2. **Separate React Native / Flutter / Swift+Kotlin rewrites:** Duplicates the entire ESPN Light Canvas UI, scoring logic, and league state across multiple codebases, breaking velocity and design parity.
3. **Capacitor 8 wrapping `apps/web/dist`:** Reuses 100% of the React + Vite frontend (`apps/web/dist`), introduces an isolated `apps/mobile/` workspace housing iOS and Android projects, and connects directly to Apple HealthKit (iOS) and Google Health Connect (Android) via `@capgo/capacitor-health@8.14.1` (MPL-2.0) and `@capacitor-firebase/authentication@8.7.0`.

Note on Capacitor version: Capacitor 9 (`@capacitor/cli@9.2.0`) requires `node >= 24.0.0`, while this repo and CI run Node 22 (`"node": ">=22.0.0"`). Capacitor 8 (`@capacitor/core@8.7.1`, `@capacitor/cli@8.7.1`, `@capacitor/ios@8.7.1`, `@capacitor/android@8.7.1`) runs cleanly on Node 22.

## Decision

1. **Isolated Mobile Shell (`apps/mobile/`):** Keep `apps/mobile/` outside Cloud Run packaging (`.gcloudignore`) and excluded from Biome (`biome.json`) so the production web/API bundle stays lean and fast. Keep Linux CI (`ci.yml`) fast and run Android APK/AAB + iOS simulator/archive builds in `.github/workflows/mobile-build.yml`.
2. **Dual Native Health Backends:**
   - **iOS:** Apple HealthKit covers **Apple Watch** directly and **Garmin** via Apple Health bridge.
   - **Android:** Google Health Connect covers **Pixel Watch** directly (Fitbit/Health Connect) and **Garmin** via Garmin Connect -> Health Connect sync.
   - **Web fallback:** Keeps existing 1-tap OAuth (Fitbit/Strava), Apple Shortcut webhook, Health Auto Export webhook, file upload, and clearly labeled manual entry, alongside a brand-first 3-watch selector (**Apple Watch**, **Garmin**, **Pixel Watch**) that deep-links to native app stores when `features.mobileApps` URLs are configured.
3. **Provenance & Trust Rank:** Add `"watch"` provenance ranked `oauth (4) > watch (3) > shortcut (2) > manual (1) > simulator (0)`. Client-held `ff_sync_` tokens **cannot** write `"oauth"` (`verified_oauth`), protecting OAuth integrity while upgrading native watch sync above legacy Shortcuts and showing `"watch_synced"` / `watchDays` in `SyncTrustSummary`.
4. **Anti-Cheat Biometric Normalization:** Shared pure normalizer (`@fantasy-fitness/connectors/native-health`) filters `wasUserEntered === true` / `recordingMethod === "manual"`, uses OS step aggregates, unions asleep sleep stages attributed to wake-up shifted local date, deduplicates overlapping workouts (`>= 50%` overlap), derives `activeMinutes = unionedWorkoutMinutes` and credits Zone 2 only inside recorded workouts (gap cap `<= 150s`; amended 2026-12-21 for cross-watch fairness, see `docs/PRD.md` §4), omits all-zero days, and chunks payloads to `<= 14` days and `<= 100` workouts.
5. **Security & Store Compliance:**
   - `apple_healthkit` and `health_connect` are strictly in `WEARABLE_ONLY_SOURCES` (Firebase JWT requests receive `403 FORBIDDEN_SOURCE`).
   - Exact-origin CORS allowlist (never `*`, never `Access-Control-Allow-Credentials`) applied uniformly to success **and** error responses, with pre-auth `OPTIONS` preflight handling.
   - Public unauthenticated `GET /privacy` HTML page documenting HealthKit and Health Connect Limited Use, data scope, retention, and deletion.
   - `/.well-known/apple-app-site-association` served as `application/json` (404 when absent, never SPA `index.html`).
   - Per-user ingest token cap (`10`) with label-based rotation (`replaceExistingWithLabel`).
   - Rolling-window ingest skips locked finalized prior-week entries (`skippedLockedCount`) instead of failing the whole batch on automated `ingest_token` syncs, while keeping strict `409` for manual edits.

## Consequences

- **Positive:** Seamless one-time permission grant on iOS and Android for all three primary watches (**Apple Watch**, **Garmin**, **Pixel Watch**) with zero manual CSV/XML export and zero frontend rewrite.
- **Negative / Trade-offs:** Requires one-time external Apple Developer / App Store Connect and Google Play Console signing credentials + OAuth portal redirects (logged as final TODO) to cut beta TestFlight and Play Internal Testing builds. Garmin users without an official Garmin Health partner contract bridge through Apple Health (iOS) or Health Connect (Android), which requires toggling Garmin Connect's built-in sharing once.
