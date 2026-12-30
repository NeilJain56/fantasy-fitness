#!/usr/bin/env bash
# Builds the over-the-air web bundles the API offers to the native apps (apps/api/src/app-updates.ts):
#   <dest>/prod/{bundle.zip,manifest.json}     apps/web/dist as built (talks to production)
#   <dest>/staging/{bundle.zip,manifest.json}  the web app rebuilt with the staging API origin,
#                                              matching staging app builds
# Run from an already-built checkout (`bun run build`); scripts/build-deploy-dir.sh calls it.
#
# Usage: scripts/build-ota-bundles.sh <dest>
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dest="${1:?usage: $0 <dest>}"
case "$dest" in
  /*) ;;
  *) dest="$PWD/$dest" ;;
esac
staging_api_origin="https://app.fantasyfitness.club"

version="$("$repo_root/scripts/ota-version.sh")"
[[ "$version" =~ ^web-L[0-9]+-[0-9]+-[0-9a-f]+$ ]] || { echo "error: bad bundle version $version" >&2; exit 1; }
[[ -f "$repo_root/apps/web/dist/index.html" ]] || { echo "error: run 'bun run build' first" >&2; exit 1; }

work="$(mktemp -d "${TMPDIR:-/tmp}/ota-bundles.XXXXXX")"
trap 'rm -rf "$work"' EXIT

package() {
  # $1 = built web dir, $2 = environment name
  local src="$1" out="$dest/$2"
  rm -rf "$out"
  mkdir -p "$out"
  # index.html at the zip root; no source maps or dotfiles. -X drops extra file attributes.
  (cd "$src" && zip -qrX "$out/bundle.zip" . -x '*.map' -x '.*')
  python3 - "$out" "$version" <<'PY'
import hashlib, json, os, re, sys
out, version = sys.argv[1], sys.argv[2]
zip_path = os.path.join(out, "bundle.zip")
data = open(zip_path, "rb").read()
m = re.match(r"^web-L(\d+)-(\d+)-", version)
manifest = {
    "version": version,
    "nativeLevel": int(m.group(1)),
    "builtAt": int(m.group(2)),
    "sha256": hashlib.sha256(data).hexdigest(),
    "size": len(data),
}
json.dump(manifest, open(os.path.join(out, "manifest.json"), "w"), indent=2)
print(f"  {os.path.basename(out)}: {version} ({len(data) // 1024} KB)")
PY
}

echo "Over-the-air web bundles:"
package "$repo_root/apps/web/dist" prod

# Staging app builds set VITE_API_BASE_URL (docs/MOBILE_RELEASE_GUIDE.md), so their bundle does too.
vite="$repo_root/node_modules/.bin/vite"
[[ -x "$vite" ]] || { echo "error: $vite is missing; run 'bun install' first" >&2; exit 1; }
(cd "$repo_root/apps/web" && VITE_API_BASE_URL="$staging_api_origin" \
  "$vite" build --outDir "$work/staging" --emptyOutDir --logLevel warn)
package "$work/staging" staging
