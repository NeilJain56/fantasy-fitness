# Mobile Release Guide (iOS TestFlight & Android Play Closed Testing)

Fantasy Fitness packages its web app (`apps/web/dist`) inside an isolated **Capacitor 8** shell under `apps/mobile/` so Apple Watch (HealthKit), Pixel Watch (Health Connect), and Garmin (1-time bridge through Apple Health or Health Connect) sync automatically whenever users open the app.

## 1. Shell Architecture & Isolation

- **App ID / Package Name:** `run.cloud.fantasyfitness`
- **Web Bundle:** `webDir: "../web/dist"` (run `bun run build` at the repo root before syncing)
- **Workspace Isolation:** `apps/mobile/` is excluded from root `package.json` `"workspaces"` and `.gcloudignore` so Cloud Run container builds and Linux `ci.yml` stay lean and fast; `biome.json` excludes `apps/mobile/ios`, `apps/mobile/android`, and `apps/mobile/node_modules` while continuing to lint `apps/mobile/package.json` and `apps/mobile/capacitor.config.ts`.
- **iOS Dependency Manager:** Swift Package Manager (`Package.swift` under `apps/mobile/ios/App/CapApp-SPM/` — no CocoaPods required; uses `swiftToolsVersion: "6.1"`, `symlink: true`, and `packageTraits: ["Google"]` to exclude the unused Facebook SDK — requires **Xcode 16.3+**).
- **Android SDK Baseline:** `minSdkVersion = 26` (Health Connect requirement), `compileSdkVersion = 36`, `targetSdkVersion = 36`, `android:allowBackup="false"`, `rgcfaIncludeGoogle = true` (bundles Credential Manager & Google Sign-In runtime deps). Requires **Java 21**.
- **Auth Ownership:** `skipNativeAuth: true` — the Capacitor plugin provides native Google/Apple credentials while the Firebase JS SDK (`apps/web/src/lib/firebase.ts`) owns the session via `signInWithCredential()`.
- **Health Sync Permissions (Strictly Read-Only):**
  - **iOS (`App.entitlements` & `Info.plist`):** `com.apple.developer.healthkit = true`, `com.apple.developer.applesignin = ["Default"]`, `NSHealthShareUsageDescription` only (no write key, no clinical records).
  - **Android (`AndroidManifest.xml`):** Only 6 Health Connect read permissions remain after merging (`READ_STEPS`, `READ_SLEEP`, `READ_EXERCISE`, `READ_HEART_RATE`, `READ_RESTING_HEART_RATE`, `READ_VO2_MAX`). All 41 unused read/write permissions declared by `@capgo/capacitor-health` are stripped via `tools:node="remove"`.
  - **Privacy Policy Rationale:** `@capgo/capacitor-health` provides `.PermissionsRationaleActivity` and `.ViewPermissionUsageActivity`, configured via `res/values/strings.xml` (`health_connect_privacy_policy_url = https://fantasy-fitness.cloud.run/privacy`).

## 2. Local Sync Workflow

Prerequisites: Node 22+, Bun, **Java 21** (for Android Gradle builds), and **Xcode 16.3+** on macOS (for iOS Swift 6.1 SPM traits).

```bash
# 1. Build the shared workspace and web bundle
bun install --frozen-lockfile
bun run build

# 2. Install isolated mobile dependencies and sync native shells
cd apps/mobile
npm ci
npx cap sync
```

## 3. iOS App Store Connect & TestFlight Setup (One-Time)

1. **Apple Developer Portal:**
   - Register App ID `run.cloud.fantasyfitness`.
   - Enable **HealthKit** (read-only usage; do not enable Clinical Health Records) and **Sign in with Apple**.
2. **Firebase iOS App:**
   - Register an iOS app with bundle ID `run.cloud.fantasyfitness` in the Firebase Console (`dynamic-arcade-d5zxv`).
   - Download `GoogleService-Info.plist` and place it at `apps/mobile/ios/App/App/GoogleService-Info.plist` (gitignored; provides `CLIENT_ID` required by `GoogleAuthProviderHandler`).
   - Add `CFBundleURLTypes` with the `REVERSED_CLIENT_ID` scheme from `GoogleService-Info.plist` to `apps/mobile/ios/App/App/Info.plist` for native Google Sign-In callback handling.
   - Enable **Apple** as a sign-in provider under Firebase Authentication using your Services ID / Key ID / Team ID.
3. **Privacy Manifest (`PrivacyInfo.xcprivacy`):**
   - Already included and declares `NSPrivacyTracking = false`, Health & Fitness + User ID + Name + Email Address (App Functionality, not tracking), and `UserDefaults` (`CA92.1`).
4. **Build & Upload to TestFlight:**
   - Open `apps/mobile/ios/App/App.xcodeproj` in **Xcode 16.3+** (after the first SPM resolution, consider committing `apps/mobile/ios/App/CapApp-SPM/Package.resolved` for deterministic CI builds).
   - Select your Apple Developer Team under Signing & Capabilities (`CODE_SIGN_ENTITLEMENTS` already points to `App/App.entitlements`).
   - Archive (`Product > Archive`) and upload to TestFlight.
5. **App Store Review Notes:**
   - Explain clearly that Fantasy Fitness reads watch metrics once per app open (15-minute throttle) strictly for private league scoring and never writes to Apple Health, sells data, or runs ad tracking.
   - Reference the public privacy policy at `https://fantasy-fitness.cloud.run/privacy`.

## 4. Google Play Closed Testing & Health Connect Setup (One-Time)

1. **Signing Keystore:**
   - Generate an upload keystore (never commit `*.keystore` / `*.jks` / `keystore.properties`) and enable Play App Signing in Google Play Console.
2. **Firebase Android App:**
   - Register an Android app with package name `run.cloud.fantasyfitness` in Firebase Console (`dynamic-arcade-d5zxv`).
   - Add both your debug/upload SHA-1 & SHA-256 and Play App Signing SHA-1 & SHA-256 fingerprints.
   - Download `google-services.json` and place it at `apps/mobile/android/app/google-services.json` (gitignored).
3. **Health Connect Data Access Declaration (Play Console > App content):**
   - Declare **only** the 6 read-only types retained after `tools:node="remove"`: Steps, Sleep, Exercise sessions, Heart rate, Resting heart rate, and VO2 Max.
   - Link privacy policy: `https://fantasy-fitness.cloud.run/privacy`.
   - Record a short screen walkthrough showing the user tapping Connect Watch, granting read permissions, and viewing synced daily stats plus the Delete All Data control.
4. **Build Signed AAB:**
   - Run `./gradlew bundleRelease` in `apps/mobile/android` (configured with your upload keystore via environment variables or untracked `keystore.properties`).
   - Upload to the **Closed Testing** track first so testers install cleanly without sideload warnings.

## 5. End-User 3-Watch Setup Flow

- **Apple Watch (iPhone app):** Sign in → tap **Connect Apple Watch** → allow read-only Apple Health access. Auto-syncs on app open (15-minute throttle).
- **Pixel Watch (Android app):** Sign in → tap **Connect Pixel Watch** → allow read-only Health Connect access. (On iPhone, users link **Fitbit** via 1-click cloud sync.)
- **Garmin (iPhone or Android):** Open **Garmin Connect** once → enable sharing to **Apple Health** (iPhone) or **Health Connect** (Android), then tap **Connect Garmin** in Fantasy Fitness.

## 6. Known Pre-GA Security & Compatibility Follow-Ups

Before promoting from beta/TestFlight/Closed Testing to public GA, address these tracked items:

1. **Mandatory Pre-GA — `@capgo/capacitor-health@8.14.1` Manual-Entry Metadata Gap:**
   - On Android, `HealthManager.kt` (`lines 820-856, 1048-1054, 1200-1243`) does not emit `recordingMethod` or `wasUserEntered` on samples, aggregates, or workouts.
   - On iOS, `Health.swift` (`lines 1248-1253, 1766-1772`) does not emit `metadata`/`HKWasUserEntered` on non-workout `readSamples` or aggregates; only `workoutToPayload` currently emits `HKWasUserEntered: "1"`.
   - **Action before GA:** Patch or wrap the plugin to emit Android `metadata.recordingMethod` and iOS `HKMetadataKeyWasUserEntered` across all read types, and switch `steps` / `exerciseTime` to un-aggregated reads when filtering manual records before summing.
2. **Native Bearer Sync Token Storage Hardening:**
   - `apps/web/src/lib/native-platform.ts` currently stores the UID-scoped ingest sync token in `@capacitor/preferences` (excluded from Android cloud backup via `android:allowBackup="false"`).
   - **Action before GA:** Migrate bearer token storage to iOS Keychain / Android EncryptedSharedPreferences.
3. **iOS `dayResetHour > 0` Step Buckets:**
   - `HKStatisticsCollectionQuery` snaps daily step buckets to local device midnight; leagues with non-midnight `dayResetHour` should switch iOS step reads to raw sample aggregation when `dayResetHour !== 0`.
4. **Optional Android Release Minification:**
   - `apps/mobile/android/app/build.gradle` leaves `minifyEnabled false` for simpler Closed Testing debugging; evaluate enabling R8/ProGuard rules before public GA.
5. **Optional Sign-Out Server Revocation:**
   - `handleSignOut` clears all 6 local native prefs immediately; consider optionally revoking the device's remote ingest token on explicit sign-out for shared devices.
