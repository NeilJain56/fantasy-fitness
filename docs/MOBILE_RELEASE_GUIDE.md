# Mobile Release Guide (iOS App Store & Google Play)

Scrimmage packages its web app (`apps/web/dist`) inside a **Capacitor 9** shell under `apps/mobile/`. Apple Watch, Garmin, Pixel Watch and WHOOP data arrives through **Apple Health** on iOS and **Health Connect** on Android, synced automatically (app open plus background sync) and on demand with **Sync Now** in Settings.

## 1. Shell Architecture

- **App ID / package name:** `com.playscrimmage.app`; the user-visible name is **Scrimmage**.
- **API target:** prod builds leave `VITE_API_BASE_URL` unset (defaults to `https://app.playscrimmage.com`); staging builds set `VITE_API_BASE_URL=https://app.fantasyfitness.club` (invite links follow it unless `VITE_PUBLIC_APP_ORIGIN` is set).
- **Devices:** iPhone only (`TARGETED_DEVICE_FAMILY = "1"`), iOS 16.0+, SwiftUI entry point (`App.swift` + `CapacitorView.swift` returning `MainViewController`, which registers the app's own plugins). Android `minSdkVersion 26`, compile/target SDK 37, R8 on for release, `android:allowBackup="false"`.
- **Deep links:** `scrimmage://` in `Info.plist` and `AndroidManifest.xml`. Universal Links / App Links are served by `apps/api` when `APPLE_TEAM_ID` / `ANDROID_SHA256_CERT_FINGERPRINTS` are set on Cloud Run.
- **Assets:** `python3 scripts/generate-mobile-assets.py` (app icons, splashes, Android adaptive icons, `apps/mobile/store-assets/play-store-icon-512x512.png` and `play-feature-graphic-1024x500.png`).
- **Workspace isolation:** `apps/mobile/` is not a Bun workspace (`npm ci` inside it) and is excluded from the Cloud Run upload.
- **iOS dependencies:** Swift Package Manager (`apps/mobile/ios/App/CapApp-SPM/`, `packageTraits: ["Google"]` so the Facebook SDK is not linked). Requires **Xcode 27+**.
- **Auth:** `skipNativeAuth: true`. The native plugin returns Google / Apple credentials and the Firebase JS SDK (`apps/web/src/lib/firebase.ts`) owns the session via `signInWithCredential()`.
- **Health permissions (read-only):**
  - **iOS:** `com.apple.developer.healthkit = true` with background delivery, `com.apple.developer.applesignin = ["Default"]`, and only `NSHealthShareUsageDescription` (no write key, no clinical records).
  - **Android:** five Health Connect reads (`READ_STEPS`, `READ_SLEEP`, `READ_EXERCISE`, `READ_HEART_RATE`, `READ_RESTING_HEART_RATE`) plus `READ_HEALTH_DATA_IN_BACKGROUND` for the `BackgroundHealthSyncWorker` WorkManager job. Every other permission the health plugin merges in is removed with `tools:node="remove"`; `mobile-build.yml` checks the merged manifest.
  - Manually entered records (HealthKit `HKWasUserEntered`, Health Connect `MANUAL_ENTRY`) are dropped on the phone and never score.
  - `health_connect_privacy_policy_url = https://playscrimmage.com/privacy`.
- **Sync token storage:** the device sync token is kept in the iOS Keychain / Android Keystore (AES-GCM).

## 2. Automated Release (`mobile-release.yml`)

[`.github/workflows/mobile-release.yml`](../.github/workflows/mobile-release.yml) builds signed **production** apps and uploads them for testing:

- **iOS:** archive, export and upload to **TestFlight** (`xcrun altool`). The IPA and dSYMs are kept as a workflow artifact.
- **Android (opt-in, not part of the first launch):** signed release bundle uploaded to the Play **internal** track as a **draft**. The AAB and R8 mapping are kept as a workflow artifact.

**The release cycle (no manual steps except the production approval):**

1. Merge a PR to `main`. [`deploy.yml`](../.github/workflows/deploy.yml) builds once and deploys to **staging** by itself (docs-only changes skip it).
2. Approve the waiting **production** deploy in GitHub Actions. That approval is the only click.
3. When production is live and app code changed since the last TestFlight build, `mobile-release.yml` starts by itself from the same commit. It builds, signs and uploads the iOS app, and tags the commit `ios-build-<n>`.
4. Its **TestFlight testers** job ([`scripts/testflight-distribute.py`](../scripts/testflight-distribute.py)) waits for Apple's processing. It then fills in "What to Test" from the app's commit messages, adds the build to the external groups in the `TESTFLIGHT_GROUPS` variable (default `Friends`), and submits it for Beta App Review. The internal group gets it through automatic distribution.

**Other triggers:** pushing a `vX.Y.Z` tag, or **Run workflow** with an optional `version` and `platforms` (`ios` by default, or `both` / `android`). Android runs on tags only when the repository variable `ENABLE_ANDROID_RELEASE` is `true`. A `v*` tag also starts the backend deploy.

**Version and build numbers:** the marketing version is the tag without the `v` (`v1.2.0` → `1.2.0`), the `version` input, or else the `version` in `apps/mobile/package.json` (iOS `MARKETING_VERSION`, Android `versionName`). Bump that field to start a new App Store version. The build number is `github.run_number + vars.BUILD_NUMBER_OFFSET` (iOS `CURRENT_PROJECT_VERSION`, Android `versionCode`). If builds were ever uploaded by hand, set `BUILD_NUMBER_OFFSET` so new numbers are higher than any already in App Store Connect or Play Console.

**Required configuration** (each job checks for its values and fails early if one is missing):

| Kind | Name | What it is |
| :--- | :--- | :--- |
| Variable | `APPLE_TEAM_ID` | 10-character Apple Developer team id |
| Variable (optional) | `BUILD_NUMBER_OFFSET` | Added to the run number |
| Variable (optional) | `TESTFLIGHT_GROUPS` | Comma-separated TestFlight groups to add each build to (default `Friends`) |
| iOS secret | `IOS_GOOGLE_SERVICE_INFO_PLIST_B64` | base64 of `GoogleService-Info.plist` (Firebase iOS app) |
| iOS secret | `IOS_DIST_CERT_P12_B64`, `IOS_DIST_CERT_PASSWORD` | Apple Distribution certificate (.p12) and its password |
| iOS secret | `IOS_PROVISION_PROFILE_B64` | App Store provisioning profile for `com.playscrimmage.app` with HealthKit and Sign in with Apple |
| iOS secret | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_B64` | App Store Connect API key id, issuer id and base64 of `AuthKey_<id>.p8` |
| Android secret | `ANDROID_GOOGLE_SERVICES_JSON_B64` | base64 of `google-services.json` (Firebase Android app) |
| Android secret | `ANDROID_UPLOAD_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | Play upload keystore and its credentials |
| Android secret | `PLAY_SERVICE_ACCOUNT_JSON` | Play Console service account JSON with release permissions on `com.playscrimmage.app` |

**When GitHub has no Mac free:** the iOS job runs on GitHub's `xcode-27` image, which has little capacity. If no runner picks the job up, GitHub cancels it with "The job was not acquired by Runner of type hosted" before any step runs, and [`retry-ios-runner.yml`](../.github/workflows/retry-ios-runner.yml) re-runs it up to five times. Only if that still fails (about an hour without a free machine), release from a Mac with Xcode 27 instead:

```bash
scripts/release-ios-local.sh 1.0.0
```

It runs the same steps as the CI job on a clean worktree of `origin/main`, reading the signing material from `~/.scrimmage-signing` (`dist.p12`, `p12.password`, `profile.mobileprovision`, `AuthKey_<id>.p8`, `issuer_id`) and the gitignored `GoogleService-Info.plist` from the checkout. It signs with a temporary keychain and deletes it afterwards. With no build number given, it takes the number the next CI run would use and raises `BUILD_NUMBER_OFFSET` by one so CI never repeats it. The iOS build check is not a required PR check, so a missing runner never blocks merging or the backend deploy.

Submitting for review stays manual: pick the TestFlight build in App Store Connect, and promote the Play draft from the internal track.

## 3. Store Listing Metadata

| Field | Apple App Store | Google Play |
| :--- | :--- | :--- |
| **App name** | `Scrimmage` (title suggestion: `Scrimmage: Fitness Leagues`) | `Scrimmage` (same suggestion) |
| **Subtitle / short description** | `Weekly Watch Fitness Leagues` | `Compete with friends in weekly head-to-head leagues powered by your watch.` |
| **Category** | Health & Fitness (secondary: Sports) | Health & Fitness |
| **Privacy policy** | `https://playscrimmage.com/privacy` | `https://playscrimmage.com/privacy` |
| **Support URL** | `https://playscrimmage.com/support` | `https://playscrimmage.com/support` |
| **Terms** | `https://playscrimmage.com/terms` | `https://playscrimmage.com/terms` |
| **Support email** | `support@playscrimmage.com` | `support@playscrimmage.com` |
| **Account deletion** | In app: Settings → Account → Delete Account | `https://playscrimmage.com/support#delete-account` (in-app and web self-serve steps, plus email fallback) |

### Age rating

There is no chat, messaging or other user-generated content, no ads, no purchases and no real-money or simulated gambling. Other players see only team names, scores and category points. The Terms require users to be **13+**.

- **Apple:** answer the current age-rating questionnaire as above: no messaging or chat, no user-generated content, no advertising, no gambling or contests with prizes; mark health or wellness topics as present (fitness tracking, not medical advice). Then set the age-rating override to **13+** so the rating matches the Terms.
- **Google Play:** in the IARC questionnaire answer no to user communication and content sharing, no gambling. Under **Target audience**, select 13–15, 16–17 and 18+ only (not designed for children).

### Reviewer notes (App Store)

> Scrimmage is a free fitness game for private leagues of friends: no wagering, prizes, ads or in-app purchases, and no chat or user-generated content. It requests read-only Apple Health access (steps, sleep, workouts, heart rate, resting heart rate) only to score weekly matchups, syncs on app open, with HealthKit background delivery and with Sync Now in Settings, and never writes to Apple Health. Sign in with Google or Sign in with Apple. Settings → Account has Privacy & Data Control (erase health data) and Delete Account, which also revokes the Sign in with Apple token.

Give the reviewer a league invite code that has members and data so Matchup and Standings are not empty.

## 4. Privacy Disclosures

### App Store privacy labels

These match [`PrivacyInfo.xcprivacy`](../apps/mobile/ios/App/App/PrivacyInfo.xcprivacy) (`NSPrivacyTracking = false`, no tracking domains):

| Data type | Linked to user | Tracking | Purpose |
| :--- | :--- | :--- | :--- |
| Health & Fitness (Health, Fitness) | Yes | No | App Functionality |
| Contact Info: Name | Yes | No | App Functionality |
| Contact Info: Email Address | Yes | No | App Functionality |
| Identifiers: User ID | Yes | No | App Functionality |

Required-reason API: `NSPrivacyAccessedAPICategoryUserDefaults` with reason `CA92.1`.

Client error reports (`POST /api/client-errors`) carry the error message, stack, page path, app version and platform, with no user id, email or IP (the server redacts emails, tokens and query strings again). `PrivacyInfo.xcprivacy` declares them as **Diagnostics: Crash Data** (not linked to the user, App Functionality); declare the same in the App Store privacy label so the two stay in sync.

### Google Play Data safety

| Category | Data types | Collected | Shared | Purpose | Optional |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Health and fitness | Health info, Fitness info | Yes | No | App functionality | No |
| Personal info | Name, Email address, User IDs | Yes | No | App functionality, Account management | No |
| App info and performance | Crash logs, Diagnostics | Yes | No | Analytics (app stability) | No |

- No messages, photos, location, contacts, financial info or advertising IDs are collected.
- Data is encrypted in transit. Users can request deletion: in app (Settings → Account) and at `https://playscrimmage.com/support#delete-account`.
- Firebase (Google Cloud) and Cloudflare act as service providers, which Play does not count as sharing.

### Health Connect declaration (Play Console → App content → Health apps)

- Declare the five read permissions with these uses: steps, sleep, workouts (exercise), heart rate (Zone 2 minutes during workouts) and resting heart rate (weekly cardio trend), all to compute weekly league scores.
- Declare `READ_HEALTH_DATA_IN_BACKGROUND`: keeps weekly matchup scores current without the user opening the app.
- No write permissions and no medical use. Privacy policy URL: `https://playscrimmage.com/privacy`.
- Attach a short screen recording: Connect watch → Health Connect permission sheet → Sync Now → Matchup → Delete Account.

## 5. One-Time Setup

### Apple

1. **App ID:** register `com.playscrimmage.app` with **HealthKit** (with background delivery) and **Sign in with Apple**.
2. **Firebase iOS app:** register `com.playscrimmage.app` in Firebase (`dynamic-arcade-d5zxv`), download `GoogleService-Info.plist` (gitignored; CI gets it from `IOS_GOOGLE_SERVICE_INFO_PLIST_B64`) and add its `REVERSED_CLIENT_ID` URL scheme to `Info.plist`.
3. **Sign in with Apple in Firebase (required before review, because Delete Account revokes the Apple token):**
   1. Apple Developer → Identifiers → **Services IDs**: create one (for example `com.playscrimmage.app.signin`), enable Sign in with Apple, set the primary App ID to `com.playscrimmage.app`, and add the return URL `https://<firebase-auth-domain>/__/auth/handler`.
   2. Apple Developer → **Keys**: create a key with Sign in with Apple enabled for that App ID, download the `.p8` and note the Key ID.
   3. Firebase Console → Authentication → Sign-in method → **Apple**: enable it and fill in the Services ID, Apple Team ID, Key ID and private key.
4. **Signing for CI:** create an Apple Distribution certificate, an App Store provisioning profile for the App ID, and an App Store Connect API key (App Manager), then store them as the secrets in section 2.

### Google Play

1. **Upload keystore:** generate it and keep it out of git (`*.jks`, `*.keystore`, `keystore.properties` are ignored). Locally, `apps/mobile/android/app/build.gradle` reads `apps/mobile/android/keystore.properties` or `ANDROID_KEYSTORE_FILE` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD`.
2. **Firebase Android app:** register `com.playscrimmage.app`, add the upload and Play App Signing SHA-1/SHA-256 fingerprints, and download `google-services.json` (gitignored).
3. **Play service account:** create one in Google Cloud, invite it in Play Console with release permissions for the app, and store its JSON as `PLAY_SERVICE_ACCOUNT_JSON`.
4. Set `ANDROID_SHA256_CERT_FINGERPRINTS` (Play App Signing key) and `APPLE_TEAM_ID` on the Cloud Run services so App Links / Universal Links verify.

## 6. Local Builds

Prerequisites: Node 26+, Bun, **Java 21** (Android), **Xcode 27+** (iOS).

```bash
bun install --frozen-lockfile
bun run build            # builds apps/web/dist, which Capacitor bundles

cd apps/mobile
npm ci
npx cap sync
```

Then open `apps/mobile/ios/App/App.xcodeproj` in Xcode, or run `./gradlew bundleRelease` (or `assembleDebug`) in `apps/mobile/android`.

## 7. Over-the-air web updates

From 1.0.1, the apps can pick up a new web bundle (the React app in `apps/web`) without an App Store or Play release, using [`@capgo/capacitor-updater`](https://github.com/Cap-go/capacitor-updater) against our own API. Nothing goes to Capgo's servers (`statsUrl` and `channelUrl` are empty).

**How it works**

- Every deploy stages two zips of the web app with `scripts/build-ota-bundles.sh` (called by `scripts/build-deploy-dir.sh`): `apps/web/ota/prod` (as built) and `apps/web/ota/staging` (rebuilt with `VITE_API_BASE_URL=https://app.fantasyfitness.club`, like staging app builds). Each has a `manifest.json` with the version and SHA-256. The deploy workflow serves both from a local copy and checks them before deploying.
- Bundle versions are `web-L<nativeLevel>-<commit unix time>-<short sha>` (`scripts/ota-version.sh`). `apps/mobile/capacitor.config.ts` stamps the app's built-in bundle the same way at `cap sync`.
- The app checks `POST <app origin>/api/app-updates` each time it comes to the foreground (`apps/api/src/app-updates.ts`). The API offers its bundle only if `APP_UPDATES_ENABLED=true`, the native level matches, and the bundle's commit is newer than what the phone has. So a rollback or a newer App Store build never downgrades anyone.
- The app downloads in the background, checks the SHA-256, and switches the next time it goes to the background (`autoUpdate: "atBackground"`), so the screen never reloads mid-use.
- After switching, the web app calls `notifyAppReady()` once it renders (`AppReadySignal`). If that doesn't happen within 10 s the plugin rolls back to the previous bundle, deletes the bad one, and won't install that version again.
- A new App Store build drops downloaded bundles and starts from its own built-in one (`resetWhenUpdate`).

**Turning it on** (only after a build with the plugin, 1.0.1 or later, is live):

```bash
gcloud run services update fantasy-fitness-staging --update-env-vars APP_UPDATES_ENABLED=true --region us-east1 --project dynamic-arcade-d5zxv
gcloud run services update fantasy-fitness --update-env-vars APP_UPDATES_ENABLED=true --region us-east1 --project dynamic-arcade-d5zxv
```

From then on, every production deploy reaches installed apps within a launch or two. **Kill switch:** set `APP_UPDATES_ENABLED=false` (phones keep the bundle they have, and get no new ones). To undo a bad bundle that renders but misbehaves, deploy a fix. A newer commit always wins.

**When native code changes** (any change to `apps/mobile/package.json` dependencies, Capacitor plugins or native files the web app relies on): raise `nativeLevel` in `apps/mobile/ota.json` in the same PR and ship a new store build. Web bundles from that commit on only reach binaries with the new level; older binaries keep the last compatible bundle until they update from the store. The `apps/mobile/ota.json` test fails when the dependencies change without updating `nativeDependencyHash`, as a reminder.

**What can't go over the air:** native code, plugins, permissions, entitlements, widgets, icons, the launch screen and anything in `Info.plist` / `AndroidManifest.xml`. App Store rules (guideline 2.5.2) also require that updates don't change the app's main purpose. Bug fixes, copy, layout and features built from existing native plugins are fine.

**Testing locally:** run the API with `APP_UPDATES_ENABLED=true APP_UPDATES_DIR=<dir with bundle.zip + manifest.json> APP_UPDATES_BASE_URL=http://localhost:8787 PORT=8787`, and build the app after `OTA_UPDATE_URL=http://localhost:8787/api/app-updates npx cap sync ios` (plain http is allowed only for localhost). Re-run `npx cap sync` without it before a real build.

## 8. End-User Watch Setup

- **Apple Watch (iPhone):** choose Apple Watch → Connect → allow read-only Apple Health access.
- **Garmin (iOS or Android):** in Garmin Connect, turn on sharing to Apple Health or Health Connect, then Connect.
- **Pixel Watch (Android):** make sure the Pixel Watch app syncs to Health Connect, then Connect.
- **WHOOP (iOS or Android):** turn on sharing to Apple Health or Health Connect (keep Steps on for step scoring), then Connect.

## 9. Open Follow-Ups

- **Sign-out token revocation:** signing out clears the device's local sync token but does not revoke it on the server (disconnecting the watch does). Consider revoking on sign-out for shared devices.
