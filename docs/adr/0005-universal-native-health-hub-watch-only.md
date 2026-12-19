# ADR-0005: Universal Native Health Hub (Apple HealthKit + Health Connect) & Watch-Only Ingestion

- **Date:** 2026-12-18
- **Status:** `Accepted`
- **Deciders:** NeilJain56, Stage 1 Think Tank (`thinker-product`, `thinker-architect`, `thinker-devil`)

## Context

Users reported that the previous watch onboarding experience (`SyncHubPanel.tsx`, 1,606 lines) was overwhelming: it presented 3 watch cards that redirected into 3 tabs (`"CHOOSE A DOOR"`), third-party OAuth links (Strava, Fitbit), a CSV/JSON upload dropzone, Apple Shortcuts / Health Auto Export JSON webhook blocks, manual Studio Check-In tiles, and an 8-field manual entry form.

Product requirements were tightened to:
1. Support exactly **4 wearables** cleanly: **Apple Watch**, **Garmin**, **Pixel Watch**, and **WHOOP**.
2. **No Fitbit, no Strava, no CSV/file import, and no manual activity logging.**
3. Simple onboarding plus an anytime **"Check Data Pull"** verification users can run whenever they want.
4. Daily automatic data pull cadence.
5. Keep both the web app and native iOS/Android mobile app running together without rewriting the codebase.

A pure web app cannot read Apple Watch (Apple HealthKit is iOS-only with no cloud API) or Pixel Watch without Fitbit OAuth (Google Health Connect is Android-only with no browser API), and Garmin's cloud API is enterprise-gated. Furthermore, WHOOP's cloud API omits daily steps, which would penalize WHOOP players on the `STEP` category.

## Decision

Standardize 100% on **Apple Health (iOS HealthKit)** and **Google Health Connect (Android)** as the universal native wearable ingestion layer via our existing shared codebase (`apps/web` rendered inside both Capacitor `apps/mobile` and web browsers `app.fantasyfitness.club`):

1. **4 Wearables, 2 Native OS Hubs:**
   - **Apple Watch** (iOS HealthKit direct)
   - **Pixel Watch** (Android Health Connect direct)
   - **Garmin** (Garmin Connect -> Apple Health / Health Connect 1-time toggle)
   - **WHOOP** (WHOOP app -> Apple Health / Health Connect 1-time toggle; keeps hardware pedometer steps enabled alongside WHOOP sleep, workouts, HR, and resting HR)
2. **Watch-Only API Enforcement:**
   - Restrict live `POST /api/ingest/metrics` strictly to `source: "apple_healthkit"` and `source: "health_connect"` (`provenance: "watch"`) authenticated by device `ff_sync_` tokens (`POST /api/tokens/ingest` remains active for `ensureNativeSyncToken`).
   - Disable `source: "manual"` and `clearManualWorkoutDates` (`403 MANUAL_LOGGING_DISABLED`), retire `/api/ingest/health-auto-export` and `/api/ingest/test` (`410 WEBHOOK_RETIRED`), and retire Fitbit/Strava OAuth start/exchange/sync (`410 OAUTH_PROVIDER_RETIRED`) while keeping `DELETE /api/oauth/:provider` and `DELETE /api/me/data` for cleanup.
   - Keep read-side `Provenance` union (`oauth | watch | shortcut | manual | simulator`) unchanged in `@fantasy-fitness/scoring-engine` so historical finalized weeks remain readable.
3. **Once-a-Day Auto-Pull + Anytime "Check Data Pull":**
   - Native mobile app pulls rolling 7-day data automatically once per local calendar day (24h throttle within same local day) on cold launch and foreground resume.
   - Users can run **"Check Data Pull"** anytime (`force: true` on native mobile; server status refresh on web) to see a concrete receipt of pulled metrics (`latestPull`) or watch-specific troubleshooting when 0 records are returned.
4. **Strict Verification Invariant:**
   - `GET /api/me/sync-status` marks `verified: true` **only** when at least one real `provenance: "watch"` snapshot or workout exists on the server. Minting a device token alone reports `status: "token_only_no_data"` (`verified: false`).

## Alternatives Considered

1. **Pure Web App with Vendor Cloud OAuth (Strava / Fitbit / Garmin / WHOOP):** Rejected. Impossible for Apple Watch and Pixel Watch without third-party bridges; Garmin cloud API is enterprise-gated; WHOOP cloud API omits daily steps.
2. **Full Native Rewrite (Separate SwiftUI + Kotlin Codebases):** Rejected. Unnecessary because `apps/mobile/` (Capacitor 8) already wraps `apps/web/dist` and provides tested read-only HealthKit and Health Connect bridges.
3. **Keep CSV Import or Manual Entry as Fallbacks:** Rejected per explicit product requirement for zero manual logging, zero CSV imports, and 100% watch-verified fair play.

## Consequences

- **Positive:** Radically simpler 4-watch onboarding (~80% less UI code), fairer cross-watch scoring (including WHOOP steps), zero third-party OAuth secrets required, future-proof support for additional OS health writers, and single shared React UI across web and mobile.
- **Trade-offs / Risks:** Garmin and WHOOP users perform a 1-time sharing toggle in their vendor app; data pulls on app open / daily check rather than server-side vendor webhooks. Unverified web users must open the iOS/Android mobile app to link their watch before entering leagues.
- **Follow-up Actions:** Implement Slices 01 & 02 per [`docs/specs/four-watch-health-hub-onboarding.md`](../specs/four-watch-health-hub-onboarding.md), update `docs/ARCHITECTURE.md`, `docs/PRD.md`, `docs/MILESTONES.md`, and `docs/METRICS.md`.
