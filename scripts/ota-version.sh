#!/usr/bin/env bash
# Prints the over-the-air web bundle version for the current commit:
#   web-L<nativeLevel>-<commit unix time>-<short sha>
# apps/mobile/capacitor.config.ts computes the same string for the app's built-in bundle, and the
# API compares the two (apps/api/src/app-updates.ts). OTA_BUNDLE_VERSION overrides it (tests only).
set -euo pipefail
if [[ -n "${OTA_BUNDLE_VERSION:-}" ]]; then
  echo "$OTA_BUNDLE_VERSION"
  exit 0
fi
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
level=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["nativeLevel"])' \
  "$repo_root/apps/mobile/ota.json")
stamp=$(git -C "$repo_root" log -1 --format=%ct-%h 2>/dev/null || echo "0-dev")
echo "web-L${level}-${stamp}"
