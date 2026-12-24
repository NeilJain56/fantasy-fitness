#!/usr/bin/env bash
# Builds the signed production iOS app on this Mac and uploads it to TestFlight: the same steps as
# the "iOS -> TestFlight" job in .github/workflows/mobile-release.yml, for when GitHub has no
# xcode-27 runner free.
#
#   scripts/release-ios-local.sh <version> [build-number]
#
# Needs Xcode 27+, bun, npm, gh (signed in to this repo), and the signing material in
# $SCRIMMAGE_SIGNING_DIR (default ~/.scrimmage-signing):
#   dist.p12 + p12.password    Apple Distribution certificate
#   profile.mobileprovision    App Store profile for com.playscrimmage.app
#   AuthKey_<KEYID>.p8 + issuer_id   App Store Connect API key
# and apps/mobile/ios/App/App/GoogleService-Info.plist (gitignored) in this checkout.
#
# It builds a clean copy of origin/main in a temporary git worktree, signs with a temporary keychain,
# and removes the keychain, the API key copy and the worktree when it exits.
#
# Build numbers: CI uses github.run_number + BUILD_NUMBER_OFFSET. With no build number given, this
# uses the number the next CI run would take, then raises BUILD_NUMBER_OFFSET by one so CI never
# reuses it.
set -euo pipefail

VERSION="${1:-}"
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "usage: $0 <version X.Y.Z> [build-number]" >&2
  exit 2
fi

REPO_ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
SIGNING_DIR="${SCRIMMAGE_SIGNING_DIR:-$HOME/.scrimmage-signing}"
TEAM_ID="${APPLE_TEAM_ID:-4P474RWS48}"
BUNDLE_ID="com.playscrimmage.app"
PLIST="$REPO_ROOT/apps/mobile/ios/App/App/GoogleService-Info.plist"

for f in dist.p12 p12.password profile.mobileprovision issuer_id; do
  [[ -f "$SIGNING_DIR/$f" ]] || { echo "missing $SIGNING_DIR/$f" >&2; exit 1; }
done
KEY_FILE=$(find "$SIGNING_DIR" -maxdepth 1 -name 'AuthKey_*.p8' | head -n1)
[[ -n "$KEY_FILE" ]] || { echo "missing $SIGNING_DIR/AuthKey_<id>.p8" >&2; exit 1; }
KEY_ID=$(basename "$KEY_FILE" .p8); KEY_ID=${KEY_ID#AuthKey_}
[[ -f "$PLIST" ]] || { echo "missing $PLIST" >&2; exit 1; }
grep -q "$BUNDLE_ID" "$PLIST" || { echo "$PLIST is not for $BUNDLE_ID" >&2; exit 1; }
XCODE_MAJOR=$(xcodebuild -version | awk 'NR==1 {split($2, v, "."); print v[1]}')
(( XCODE_MAJOR >= 27 )) || { echo "Xcode 27+ required (found $XCODE_MAJOR)" >&2; exit 1; }

OFFSET=$(gh variable get BUILD_NUMBER_OFFSET 2>/dev/null || echo 0)
OFFSET=${OFFSET:-0}
if [[ -n "${2:-}" ]]; then
  BUILD_NUMBER="$2"
  BUMP_OFFSET=false
else
  LAST_RUN=$(gh run list --workflow mobile-release.yml --limit 1 --json number --jq '.[0].number // 0')
  BUILD_NUMBER=$(( LAST_RUN + 1 + OFFSET ))
  BUMP_OFFSET=true
fi
[[ "$BUILD_NUMBER" =~ ^[0-9]+$ ]] || { echo "bad build number: $BUILD_NUMBER" >&2; exit 1; }
echo "Releasing $VERSION ($BUILD_NUMBER) to TestFlight from this Mac"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/scrimmage-ios-release.XXXXXX")"
KEYCHAIN="$WORK/release.keychain-db"
ORIGINAL_KEYCHAINS=$(security list-keychains -d user | tr -d '"' | xargs)
ASC_KEY_DIR="$HOME/.appstoreconnect/private_keys"
COPIED_KEY=""

cleanup() {
  # shellcheck disable=SC2086
  security list-keychains -d user -s $ORIGINAL_KEYCHAINS
  security delete-keychain "$KEYCHAIN" 2>/dev/null || true
  [[ -n "$COPIED_KEY" ]] && rm -f "$COPIED_KEY"
  git -C "$REPO_ROOT" worktree remove --force "$WORK/src" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

git -C "$REPO_ROOT" fetch -q origin main
git -C "$REPO_ROOT" worktree add -q --detach "$WORK/src" origin/main
cd "$WORK/src"
cp "$PLIST" apps/mobile/ios/App/App/GoogleService-Info.plist

echo "Building the production web app"
bun install --frozen-lockfile > "$WORK/web.log" 2>&1
bun run build >> "$WORK/web.log" 2>&1
(cd apps/mobile && npm ci && npx cap sync ios) > "$WORK/cap.log" 2>&1

echo "Setting up signing"
KEYCHAIN_PASSWORD="$(openssl rand -hex 24)"
security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security set-keychain-settings -lut 21600 "$KEYCHAIN"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security import "$SIGNING_DIR/dist.p12" -P "$(cat "$SIGNING_DIR/p12.password")" -A -t cert \
  -f pkcs12 -k "$KEYCHAIN" > /dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASSWORD" \
  "$KEYCHAIN" > /dev/null
# shellcheck disable=SC2086
security list-keychains -d user -s "$KEYCHAIN" $ORIGINAL_KEYCHAINS

security cms -D -i "$SIGNING_DIR/profile.mobileprovision" > "$WORK/profile.plist"
PROFILE_UUID=$(/usr/libexec/PlistBuddy -c "Print :UUID" "$WORK/profile.plist")
PROFILE_NAME=$(/usr/libexec/PlistBuddy -c "Print :Name" "$WORK/profile.plist")
for dir in "$HOME/Library/MobileDevice/Provisioning Profiles" \
  "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"; do
  mkdir -p "$dir"
  cp "$SIGNING_DIR/profile.mobileprovision" "$dir/$PROFILE_UUID.mobileprovision"
done

# Same edit as CI: manual distribution signing on the App target's Release config only.
APPLE_TEAM_ID="$TEAM_ID" PROFILE_NAME="$PROFILE_NAME" python3 - <<'PY'
import os, re
path = "apps/mobile/ios/App/App.xcodeproj/project.pbxproj"
text = open(path, encoding="utf-8").read()
start = text.index("504EC3181FED79650016851F /* Release */ = {")
end = text.index("name = Release;", start)
block = text[start:end]
assert "INFOPLIST_FILE = App/Info.plist;" in block, "unexpected App target Release config"
extra = (
    "CODE_SIGN_STYLE = Manual;\n"
    f"\t\t\t\tDEVELOPMENT_TEAM = {os.environ['APPLE_TEAM_ID']};\n"
    '\t\t\t\tCODE_SIGN_IDENTITY = "Apple Distribution";\n'
    f"\t\t\t\tPROVISIONING_PROFILE_SPECIFIER = \"{os.environ['PROFILE_NAME']}\";"
)
block, n = re.subn(r"CODE_SIGN_STYLE = Automatic;", extra, block)
assert n == 1, "CODE_SIGN_STYLE not found in App target Release config"
open(path, "w", encoding="utf-8").write(text[:start] + block + text[end:])
PY

echo "Archiving (a few minutes)"
(cd apps/mobile && xcodebuild archive \
  -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination "generic/platform=iOS" \
  -archivePath "$WORK/App.xcarchive" -derivedDataPath "$WORK/DerivedData" \
  MARKETING_VERSION="$VERSION" CURRENT_PROJECT_VERSION="$BUILD_NUMBER") > "$WORK/archive.log" 2>&1 \
  || { tail -40 "$WORK/archive.log"; exit 1; }

cat > "$WORK/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>${TEAM_ID}</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>Apple Distribution</string>
  <key>provisioningProfiles</key>
  <dict><key>${BUNDLE_ID}</key><string>${PROFILE_NAME}</string></dict>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
EOF
xcodebuild -exportArchive -archivePath "$WORK/App.xcarchive" \
  -exportOptionsPlist "$WORK/ExportOptions.plist" -exportPath "$WORK/export" > "$WORK/export.log" 2>&1 \
  || { tail -40 "$WORK/export.log"; exit 1; }

echo "Uploading to TestFlight"
mkdir -p "$ASC_KEY_DIR"
if [[ ! -f "$ASC_KEY_DIR/AuthKey_$KEY_ID.p8" ]]; then
  cp "$KEY_FILE" "$ASC_KEY_DIR/AuthKey_$KEY_ID.p8"
  COPIED_KEY="$ASC_KEY_DIR/AuthKey_$KEY_ID.p8"
fi
IPA=$(find "$WORK/export" -maxdepth 1 -name '*.ipa' | head -n1)
xcrun altool --upload-app --type ios --file "$IPA" \
  --apiKey "$KEY_ID" --apiIssuer "$(cat "$SIGNING_DIR/issuer_id")"

if [[ "$BUMP_OFFSET" == true ]]; then
  gh variable set BUILD_NUMBER_OFFSET --body "$(( OFFSET + 1 ))"
  echo "BUILD_NUMBER_OFFSET is now $(( OFFSET + 1 )) so CI skips build $BUILD_NUMBER"
fi
echo "Uploaded $VERSION ($BUILD_NUMBER). It shows in TestFlight after Apple finishes processing."
