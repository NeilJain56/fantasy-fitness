#!/usr/bin/env bash
# Stages a clean Cloud Run source directory for the API service (fantasy-fitness and
# fantasy-fitness-staging) from an already-built checkout (`bun run build`).
#
# The directory holds only what `node apps/api/dist/server.js` needs at runtime:
#   - root package.json (its `start` script is the Cloud Run entrypoint)
#   - packages/*/{package.json,dist}, apps/api/{package.json,dist}
#   - apps/web/dist and apps/marketing/dist (served by the API), with their package.json files so
#     the Bun workspace resolves
#   - apps/web/ota/{prod,staging}: over-the-air web bundles for the native apps
#   - production node_modules for @fantasy-fitness/api only
#
# Usage: scripts/build-deploy-dir.sh [dest]   (default: .deploy)
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dest="${1:-.deploy}"
case "$dest" in
  /*) ;;
  *) dest="$repo_root/$dest" ;;
esac

cd "$repo_root"
for required in apps/api/dist/server.js apps/web/dist/index.html apps/marketing/dist/index.html; do
  if [[ ! -f "$required" ]]; then
    echo "error: $required is missing; run 'bun run build' first" >&2
    exit 1
  fi
done

rm -rf "$dest"
mkdir -p "$dest"

copy_dist() {
  # $1 = workspace dir. Copies package.json and dist/ (without source maps, tests or dotfiles).
  local dir="$1"
  mkdir -p "$dest/$dir"
  cp "$dir/package.json" "$dest/$dir/package.json"
  if [[ -d "$dir/dist" ]]; then
    rsync -a \
      --exclude '*.map' \
      --exclude '*.test.*' \
      --exclude '*.tsbuildinfo' \
      --exclude '.*' \
      "$dir/dist/" "$dest/$dir/dist/"
  fi
}

cp package.json bun.lock "$dest/"
for pkg in packages/*/; do
  copy_dist "${pkg%/}"
done
copy_dist apps/api
copy_dist apps/web
copy_dist apps/marketing

# Over-the-air web bundles for the native apps, served by the API (apps/api/src/app-updates.ts).
"$repo_root/scripts/build-ota-bundles.sh" "$dest/apps/web/ota"

# Production dependencies of the API only (not the web app's browser packages, which are already
# bundled into apps/web/dist). The lockfile is the repo's, so versions match CI exactly.
(cd "$dest" && bun install --production --frozen-lockfile --ignore-scripts --filter '@fantasy-fitness/api')

# Not needed by the server.
rm -rf "$dest/node_modules/.cache" "$dest/node_modules/.bin" "$dest/bun.lock"

# The directory is already clean: tell gcloud to upload all of it (without this file gcloud
# generates default ignore rules).
printf '%s\n' "# Staged by scripts/build-deploy-dir.sh; everything here is needed at runtime." \
  ".gcloudignore" >"$dest/.gcloudignore"

echo "Deploy directory ready: $dest ($(du -sh "$dest" | cut -f1))"
