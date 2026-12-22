# Mobile Release Guide (iOS TestFlight / App Store & Android Play Store)

Scrimmage packages its web app (`apps/web/dist`) inside an isolated **Capacitor 9** shell under `apps/mobile/` so **Apple Watch**, **Garmin**, **Pixel Watch**, and **WHOOP** sync automatically through the day (plus anytime **Sync Now** in Settings) through **Apple Health** on iOS and **Health Connect** on Android.

## 1. Shell Architecture & Isolation

- **App ID / Package Name:** `club.fantasyfitness.app` (internal identifier kept from the pre-rename "Fantasy Fitness" name; the user-visible app name is **Scrimmage**)
- **Builds:** prod builds leave `VITE_API_BASE_URL` unset (defaults to `https://app.playscrimmage.com`); staging builds set `VITE_API_BASE_URL=https://app.fantasyfitness.club` (invite links follow it unless `VITE_PUBLIC_APP_ORIGIN` is set).
- **Target Device Family:** iPhone-only (`TARGETED_DEVICE_FAMILY = "1"`) on iOS; iOS deployment target **16.0** with a SwiftUI entry point (`App.swift` + `CapacitorView.swift`, which returns `MainViewController` so `BackgroundHealthSyncPlugin` registers); Android `minSdkVersion = 26`, `compileSdkVersion = 37`, `targetSdkVersion = 37` (API 37, AGP 9.4.1, Gradle 9.8.2, R8 on for release), `android:allowBackup="false"`, `rgcfaIncludeGoogle = true`.
- **Deep Links:** `fantasyfitness://` registered in `Info.plist` (`CFBundleURLTypes`) and `AndroidManifest.xml` (`<intent-filter>`). Optional Universal Links / App Links served automatically by `apps/api` when `APPLE_TEAM_ID` / `ANDROID_SHA256_CERT_FINGERPRINTS` are configured.
- **Branded Assets:** Generated via `python3 scripts/generate-mobile-assets.py` (opaque `1024×1024` RGB `AppIcon-512@2x.png`, obsidian `#121316` splashes, Android adaptive vectors/mipmaps, plus `apps/mobile/store-assets/play-store-icon-512x512.png` and `play-feature-graphic-1024x500.png`).
- **Web Bundle:** `webDir: "../web/dist"` (run `bun run build` at the repo root before syncing)
- **Workspace Isolation:** `apps/mobile/` is excluded from root `package.json` `"workspaces"` and `.gcloudignore` so Cloud Run container builds and Linux `ci.yml` stay lean and fast.
- **iOS Dependency Manager:** Swift Package Manager (`Package.swift` under `apps/mobile/ios/App/CapApp-SPM/` — `swiftToolsVersion: "6.1"`, `packageTraits: ["Google"]` excluding Facebook SDK; Capacitor itself builds from the local `node_modules/@capacitor/ios` — requires **Xcode 27+**).
- **Auth Ownership:** `skipNativeAuth: true` — Capacitor provides native Google/Apple credentials while Firebase JS SDK (`apps/web/src/lib/firebase.ts`) owns the session via `signInWithCredential()`.
- **Health Sync Permissions (Strictly Read-Only):**
  - **iOS (`App.entitlements` & `Info.plist`):** `com.apple.developer.healthkit = true`, `com.apple.developer.applesignin = ["Default"]`, `NSHealthShareUsageDescription` only (no write key, no clinical records).
  - **Android (`AndroidManifest.xml`):** Only 5 Health Connect read permissions remain after merging (`READ_STEPS`, `READ_SLEEP`, `READ_EXERCISE`, `READ_HEART_RATE`, `READ_RESTING_HEART_RATE`), plus `READ_HEALTH_DATA_IN_BACKGROUND` for background sync (WorkManager job `BackgroundHealthSyncWorker`, asked for once after the first foreground sync). All other read/write permissions (including `READ_VO2_MAX`, which scoring no longer uses) are stripped via `tools:node="remove"`.
  - **Privacy Policy Rationale:** `health_connect_privacy_policy_url = https://playscrimmage.com/privacy`.

## 2. Store Submission Metadata & Required URLs (Ready to Paste)

| Field | Apple App Store / TestFlight | Google Play Store |
| :--- | :--- | :--- |
| **App Name** | `Scrimmage` (store title suggestion: `Scrimmage: Fitness Leagues`) | `Scrimmage` (store title suggestion: `Scrimmage: Fitness Leagues`) |
| **Subtitle / Short Desc** | `Weekly Watch Fitness Leagues` | `Compete with friends in weekly head-to-head leagues powered by your watch.` |
| **Category / Age Rating** | Health & Fitness (Secondary: Sports) · `12+` (private chat UGC; no real-money wagering) | Health & Fitness · IARC Teen / 13+ (Users Interact; no wagering) |
| **Privacy Policy URL** | `https://playscrimmage.com/privacy` | `https://playscrimmage.com/privacy` |
| **Support URL** | `https://playscrimmage.com/support` | `https://playscrimmage.com/support` |
| **Terms URL** | `https://playscrimmage.com/terms` | `https://playscrimmage.com/terms` |
| **Support Email** | `support@playscrimmage.com` | `support@playscrimmage.com` |
| **Account Deletion URL** | In-app (`Settings → Account & Privacy → Delete Account`) | `https://playscrimmage.com/support#delete-account` (links to web self-serve deletion) |
| **Privacy Manifest / Data Safety** | `PrivacyInfo.xcprivacy`: `NSPrivacyTracking = false`; Health & Fitness, User ID, Name, Email = App Functionality (not tracking) | Encrypted in transit; not shared with third parties; self-serve Health Data Purge + Account Deletion |
| **Reviewer Notes** | *"Free private friend-league game (no wagering, prizes, or IAP). Requests read-only Apple HealthKit access strictly for capped weekly matchup points (automatic syncs, including HealthKit background delivery, + anytime Sync Now). Never writes to Apple Health. Includes Locker Room Chat Report/Mute controls and in-app Delete Health Data + Delete Account in Settings."* | Complete **Health Connect Console Declaration** for the 5 read scopes (`READ_STEPS`, `READ_SLEEP`, `READ_EXERCISE`, `READ_HEART_RATE`, `READ_RESTING_HEART_RATE`) and `READ_HEALTH_DATA_IN_BACKGROUND` (justification: keeps weekly matchup scores current without opening the app) + attach a short walkthrough video showing Connect Watch → Check Data Pull → Delete Account. |

## 3. Local Sync Workflow

Prerequisites: Node 26+, Bun 1.5+, **Java 21** (Android), and **Xcode 27+** on macOS (iOS).

```bash
# 1. Build the shared workspace and web bundle
bun install --frozen-lockfile
bun run build

# 2. Install isolated mobile dependencies and sync native shells
cd apps/mobile
npm ci
npx cap sync
```

## 4. iOS App Store Connect & TestFlight Setup (One-Time)

1. **Apple Developer Portal:** Register App ID `club.fantasyfitness.app`, enable **HealthKit** (read-only, with **Background Delivery**; `App.entitlements` sets `com.apple.developer.healthkit.background-delivery`) and **Sign in with Apple**.
2. **Firebase iOS App:** Register `club.fantasyfitness.app` in Firebase Console (`dynamic-arcade-d5zxv`), download `GoogleService-Info.plist` into `apps/mobile/ios/App/App/` (gitignored), add its `REVERSED_CLIENT_ID` URL scheme to `Info.plist`, and enable **Apple** Sign-In.
3. **Build & Upload:** Open `apps/mobile/ios/App/App.xcodeproj` in **Xcode 27+**, select your Team under Signing & Capabilities, archive (`Product > Archive`), and upload to **TestFlight**.

## 5. Google Play Closed Testing & Health Connect Setup (One-Time)

1. **Signing Keystore:** Generate an upload keystore (never commit `*.keystore` / `*.jks` / `keystore.properties`). `apps/mobile/android/app/build.gradle` automatically reads `apps/mobile/android/keystore.properties` or `ANDROID_KEYSTORE_FILE` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD`.
2. **Firebase Android App:** Register `club.fantasyfitness.app` in Firebase Console (`dynamic-arcade-d5zxv`), add upload + Play App Signing SHA-1/SHA-256 fingerprints, and download `google-services.json` into `apps/mobile/android/app/` (gitignored).
3. **Build Signed AAB:** Run `./gradlew bundleRelease` in `apps/mobile/android` and upload to **Closed Testing**.

## 6. End-User 4-Watch Setup Flow

- **Apple Watch (iPhone):** Select Apple Watch → Connect → allow read-only Apple Health access.
- **Garmin (iOS or Android):** Open Garmin Connect once → enable sharing to Apple Health or Health Connect → tap Connect Garmin.
- **Pixel Watch (Android):** Ensure the Pixel Watch companion app syncs to Health Connect → tap Connect Pixel Watch.
- **WHOOP (iOS or Android):** Open WHOOP → enable sharing to Apple Health or Health Connect (keep Steps enabled if you want step scoring) → tap Connect WHOOP.
- Syncs automatically through the day (app opens plus background sync), plus anytime **Sync Now** in Settings → Watch and data, which shows what came in.

## 7. Known Pre-GA Security & Compatibility Follow-Ups

Before promoting from beta/TestFlight/Closed Testing to public GA, address these tracked items:

1. **Mandatory Pre-GA — `@capgo/capacitor-health@9.0.1` Manual-Entry Metadata Gap:**
   - On Android, `HealthManager.kt` does not emit `recordingMethod` or `wasUserEntered` on samples, aggregates, or workouts.
   - On iOS, `Health.swift` does not emit `metadata`/`HKWasUserEntered` on samples, aggregates, or workouts (`workoutToPayload` included), so `apps/web/src/lib/native-health.ts` never sees a manual-entry flag today.
   - **Action before GA:** Patch or wrap the plugin to emit Android `metadata.recordingMethod` and iOS `HKMetadataKeyWasUserEntered` across all read types, and switch `steps` to un-aggregated reads when filtering manual records before summing.
2. **Native Bearer Sync Token Storage Hardening:**
   - `apps/web/src/lib/native-platform.ts` currently stores the UID-scoped ingest sync token in `@capacitor/preferences` (excluded from Android cloud backup via `android:allowBackup="false"`).
   - **Action before GA:** Migrate bearer token storage to iOS Keychain / Android EncryptedSharedPreferences.
3. **iOS `dayResetHour > 0` Step Buckets:**
   - `HKStatisticsCollectionQuery` snaps daily step buckets to local device midnight; leagues with non-midnight `dayResetHour` should switch iOS step reads to raw sample aggregation when `dayResetHour !== 0`.
4. **Optional Android Release Minification:**
   - `apps/mobile/android/app/build.gradle` leaves `minifyEnabled false` for simpler Closed Testing debugging; evaluate enabling R8/ProGuard rules before public GA.
5. **Optional Sign-Out Server Revocation:**
   - `handleSignOut` clears all 6 local native prefs immediately; consider optionally revoking the device's remote ingest token on explicit sign-out for shared devices.
