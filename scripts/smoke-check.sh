#!/usr/bin/env bash
# Post-deploy smoke checks for the API service.
#
# Usage: scripts/smoke-check.sh <expected main-*.js file name> <site origin> <app origin> <api origin>
#   e.g. scripts/smoke-check.sh main-AbC123.js https://playscrimmage.com \
#          https://app.playscrimmage.com https://api.playscrimmage.com
#
# Checks: the site's home page answers 200; on app and api origins /api/health is 200 and an
# unauthenticated /api/me/profile is 401; the app origin serves exactly the built main-*.js.
set -euo pipefail

if [[ $# -ne 4 ]]; then
  echo "usage: $0 <main-js> <site-origin> <app-origin> <api-origin>" >&2
  exit 2
fi
expected_main="$1"
site="$2"
app="$3"
api="$4"
failures=0

status_of() {
  curl --silent --show-error --output /dev/null --write-out '%{http_code}' \
    --max-time 20 --retry 3 --retry-delay 5 --retry-all-errors "$1" || echo "000"
}

expect_status() {
  local url="$1" want="$2" got
  got="$(status_of "$url")"
  if [[ "$got" == "$want" ]]; then
    echo "ok   $want $url"
  else
    echo "FAIL $url: expected $want, got $got" >&2
    failures=$((failures + 1))
  fi
}

expect_status "$site/" 200
for origin in "$app" "$api"; do
  expect_status "$origin/api/health" 200
  expect_status "$origin/api/me/profile" 401
done

served_main="$(curl --silent --show-error --max-time 20 --retry 3 --retry-delay 5 "$app/" |
  grep -oE 'assets/main-[A-Za-z0-9_-]+\.js' | head -n1 | sed 's#^assets/##' || true)"
if [[ "$served_main" == "$expected_main" ]]; then
  echo "ok   $app serves $expected_main"
else
  echo "FAIL $app serves '${served_main:-nothing}', expected '$expected_main'" >&2
  failures=$((failures + 1))
fi

if [[ "$failures" -gt 0 ]]; then
  echo "$failures smoke check(s) failed" >&2
  exit 1
fi
echo "All smoke checks passed."
