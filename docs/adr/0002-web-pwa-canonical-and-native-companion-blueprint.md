# ADR-0002: Web PWA Canonical Strategy & Phase 2 Thin Native Companion Blueprint

> **Update (2026-12-22):** Partly superseded. The native app became the full experience and the web a read-only scoreboard ([ADR-0003](./0003-seamless-native-watch-onboarding-capacitor.md), [ADR-0005](./0005-universal-native-health-hub-watch-only.md)); Strava/Fitbit/Shortcuts sync is retired, and league chat was removed before launch. The product is now called **Scrimmage**.

- **Date:** 2026-12-18
- **Status:** `Accepted`
- **Deciders:** NeilJain56, Stage 1 Think Tank Swarm (`product-architect`, `thinker-product`, `thinker-architect`, `thinker-devil`)

## Context

In a 25-persona PMF user study of Fantasy Fitness v1 (`https://fantasy-fitness.cloud.run`), `64%` (`16/25`) churned in Week 0 before playing a single day—driven heavily by a developer-grade Watch Sync wall (Bearer tokens, third-party Health Auto Export webhooks, raw JSON Shortcuts, and missing Garmin/Strava/Fitbit/Android sync), alongside scoring bias and a silent PWA loop lacking social triggers.

At the same time, shipping a native iOS + Android mobile app immediately poses hard multi-week release gates before any friend beta can launch:
- **Apple iOS (`HealthKit` + `Sign in with Apple`):** Requires an active `$99/yr` Apple Developer membership, macOS/Xcode code-signing pipelines, HealthKit entitlement review, Privacy Policy review, App Store Guideline 4.2/5.1.3 scrutiny, and external TestFlight beta invitations (which add friction compared to tapping a web invite URL).
- **Android (`Google Health Connect`):** Requires Play Console enrollment, restricted Health Connect permissions review (`READ_STEPS`, `READ_SLEEP`, `READ_EXERCISE`, `READ_HEART_RATE`), and Google Play's mandatory **14-day closed testing period with `>= 12` opted-in testers** before production launch.

Meanwhile, `apps/api` already normalizes wearable and manual data server-authoritatively into Firestore (`dailySnapshots`, `workouts`), leaving the entire game engine portable across Web and mobile clients.

## Decision

1. **Keep the React + Vite Web PWA canonical on Google Cloud Run (`https://fantasy-fitness.cloud.run`) for immediate Beta launch:**
   - Unblock wearable auto-sync without App Store/Play Store gates by adding **direct cloud OAuth2 connectors** (`Strava` and `Fitbit` — covering Garmin/Wahoo/Coros/Peloton/Apple Watch/Android ecosystems), **consumerized 1-tap Apple Shortcuts + upgraded Health Auto Export guides**, **multi-vendor CSV parsers** (Whoop, Garmin, Fitbit, Strava), and a **10-second Studio & Daily Check-In** for non-watch friends.
   - Solve friend retention on Web cleanly via **in-league Matchup Chat + Reactions**, **client-side 9:16 ESPN Share Card PNGs (`navigator.share`)**, **`.ics` weekly Sunday lock calendar reminders**, **auto-rollover Ally Flex**, **shorter 6/8-week beta season defaults**, and **in-app WebView ("Open in Safari / Chrome") detection**.
2. **Gate Phase 2 Thin Native Companion (Capacitor) on Quantitative Beta Validation:**
   - Once 1–2 real 6-week Web beta leagues demonstrate **`>= 70%` Week-1 activation** and **`>= 60%` Week-4 active retention**, wrap `apps/web/dist` in a thin **Capacitor** iOS/Android shell (~95% UI reuse) strictly adding three native plugins pointing directly at existing `apps/api` endpoints:
     1. Apple HealthKit background observer -> `POST /api/ingest/metrics`
     2. Android Health Connect background sync -> `POST /api/ingest/metrics`
     3. Native APNs / FCM push reminders + `Sign in with Apple`

## Alternatives Considered

1. **Pause Web & Build Native Swift/Kotlin or React Native App Immediately:** Rejected—adds 4–8 weeks of store review, macOS build tooling, and TestFlight/14-day Play closed-test overhead before validating whether live friend groups stay engaged past Week 4.
2. **Ignore OAuth & Rely Exclusively on Apple Shortcuts JSON + CSV:** Rejected—leaves Android, Garmin, Strava, Fitbit, and busy Apple Watch users stranded at Minute 2 (`64%` Week 0 abandonment).

## Consequences

- **Positive:** Real friend beta leagues can start immediately via `/?join=<code>` links on `https://fantasy-fitness.cloud.run`; all backend OAuth, field-merging, scoring, and social API investments are 100% reused by a future Capacitor companion.
- **Trade-offs / Risks:** Safari Web PWA cannot directly read Apple HealthKit without a companion app, so Apple Watch beta users rely on free 1-tap iCloud Shortcut automation (bound to unlocked triggers like wake-up alarm stop), Strava/Health Auto Export sync, or Studio Check-In until Phase 2.
- **Follow-up Actions:** Implement the `stack/beta-pmf/01..04` stacked PRs and track beta league Week-1 activation and Week-4 retention before greenlighting Phase 2 Capacitor wrapping.
