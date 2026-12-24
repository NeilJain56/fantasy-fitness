#!/usr/bin/env python3
"""Hands an uploaded build to TestFlight testers through the App Store Connect API.

Waits until Apple has processed the build, sets its "What to Test" text, adds it to the external
beta groups, and submits it for Beta App Review. Internal groups with automatic distribution get
the build on their own.

Environment:
  ASC_KEY_ID, ASC_ISSUER_ID   App Store Connect API key id and issuer id
  ASC_KEY_PATH                path to AuthKey_<id>.p8
  BUNDLE_ID                   e.g. com.playscrimmage.app
  VERSION, BUILD_NUMBER       marketing version and build number of the uploaded build
  BETA_GROUPS                 comma-separated external group names (default "Friends")
  WHATS_NEW                   "What to Test" text (optional; at most 4000 characters)
  PROCESSING_TIMEOUT_MIN      how long to wait for processing (default 60)

Standard library only: the ES256 token is signed with the openssl command line tool.
"""

from __future__ import annotations

import base64
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.appstoreconnect.apple.com/v1"


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def der_to_raw_signature(der: bytes) -> bytes:
    """openssl writes ECDSA signatures as DER SEQUENCE{r, s}; JWT ES256 wants r||s (32 bytes each)."""
    if der[0] != 0x30:
        raise ValueError("unexpected signature encoding")
    idx = 2 if der[1] < 0x80 else 2 + (der[1] & 0x7F)
    parts = []
    for _ in range(2):
        if der[idx] != 0x02:
            raise ValueError("unexpected signature encoding")
        length = der[idx + 1]
        value = der[idx + 2 : idx + 2 + length].lstrip(b"\x00")
        parts.append(value.rjust(32, b"\x00"))
        idx += 2 + length
    return parts[0] + parts[1]


def make_token(key_id: str, issuer_id: str, key_path: str) -> str:
    header = {"alg": "ES256", "kid": key_id, "typ": "JWT"}
    now = int(time.time())
    payload = {"iss": issuer_id, "iat": now, "exp": now + 15 * 60, "aud": "appstoreconnect-v1"}
    signing_input = f"{b64url(json.dumps(header).encode())}.{b64url(json.dumps(payload).encode())}"
    with tempfile.NamedTemporaryFile() as msg:
        msg.write(signing_input.encode())
        msg.flush()
        der = subprocess.run(
            ["openssl", "dgst", "-sha256", "-sign", key_path, msg.name],
            check=True,
            capture_output=True,
        ).stdout
    return f"{signing_input}.{b64url(der_to_raw_signature(der))}"


class Client:
    def __init__(self) -> None:
        self.key_id = os.environ["ASC_KEY_ID"]
        self.issuer_id = os.environ["ASC_ISSUER_ID"]
        self.key_path = os.environ["ASC_KEY_PATH"]
        self._token = ""
        self._token_at = 0.0

    def token(self) -> str:
        if time.time() - self._token_at > 10 * 60:
            self._token = make_token(self.key_id, self.issuer_id, self.key_path)
            self._token_at = time.time()
        return self._token

    def call(self, method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            path if path.startswith("http") else API + path,
            data=data,
            method=method,
            headers={"Authorization": f"Bearer {self.token()}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
                raw = res.read()
                return res.status, (json.loads(raw) if raw else {})
        except urllib.error.HTTPError as err:
            raw = err.read()
            try:
                return err.code, json.loads(raw)
            except ValueError:
                return err.code, {"raw": raw.decode(errors="replace")}

    def get(self, path: str, **params: str) -> dict:
        query = f"?{urllib.parse.urlencode(params)}" if params else ""
        status, body = self.call("GET", path + query)
        if status != 200:
            raise RuntimeError(f"GET {path} -> {status}: {errors(body)}")
        return body


def errors(body: dict) -> str:
    return "; ".join(
        f"{e.get('code')}: {e.get('detail') or e.get('title')}" for e in body.get("errors", [])
    ) or json.dumps(body)[:300]


def main() -> int:
    bundle_id = os.environ["BUNDLE_ID"]
    version = os.environ["VERSION"]
    build_number = os.environ["BUILD_NUMBER"]
    groups = [g.strip() for g in os.environ.get("BETA_GROUPS", "Friends").split(",") if g.strip()]
    whats_new = os.environ.get("WHATS_NEW", "").strip()[:4000]
    timeout_s = int(os.environ.get("PROCESSING_TIMEOUT_MIN", "60")) * 60
    asc = Client()

    apps = asc.get("/apps", **{"filter[bundleId]": bundle_id})["data"]
    if not apps:
        print(f"::error::No App Store Connect app with bundle id {bundle_id}")
        return 1
    app_id = apps[0]["id"]

    print(f"Waiting for build {version} ({build_number}) to finish processing")
    deadline = time.time() + timeout_s
    build = None
    while time.time() < deadline:
        found = asc.get(
            "/builds",
            **{
                "filter[app]": app_id,
                "filter[version]": build_number,
                "filter[preReleaseVersion.version]": version,
                "fields[builds]": "processingState,version,expired",
            },
        )["data"]
        state = found[0]["attributes"]["processingState"] if found else "NOT_FOUND"
        print(f"  {time.strftime('%H:%M:%S')} {state}")
        if state == "VALID":
            build = found[0]
            break
        if state in ("FAILED", "INVALID"):
            print(f"::error::Apple rejected build {build_number} during processing ({state})")
            return 1
        time.sleep(30)
    if build is None:
        print(f"::error::Build {build_number} was not processed within {timeout_s // 60} minutes")
        return 1
    build_id = build["id"]

    if whats_new:
        locs = asc.get(f"/builds/{build_id}/betaBuildLocalizations")["data"]
        en = next((loc for loc in locs if loc["attributes"].get("locale") == "en-US"), None)
        if en:
            status, body = asc.call(
                "PATCH",
                f"/betaBuildLocalizations/{en['id']}",
                {"data": {"type": "betaBuildLocalizations", "id": en["id"],
                          "attributes": {"whatsNew": whats_new}}},
            )
        else:
            status, body = asc.call(
                "POST",
                "/betaBuildLocalizations",
                {"data": {"type": "betaBuildLocalizations",
                          "attributes": {"locale": "en-US", "whatsNew": whats_new},
                          "relationships": {"build": {"data": {"type": "builds", "id": build_id}}}}},
            )
        print(f"What to Test: {'set' if status in (200, 201) else f'not set ({status}: {errors(body)})'}")

    failed = False
    for name in groups:
        found = asc.get("/betaGroups", **{"filter[app]": app_id, "filter[name]": name})["data"]
        group = next((g for g in found if g["attributes"]["name"] == name), None)
        if group is None:
            print(f"::error::No TestFlight group named {name!r}")
            failed = True
            continue
        status, body = asc.call(
            "POST",
            f"/betaGroups/{group['id']}/relationships/builds",
            {"data": [{"type": "builds", "id": build_id}]},
        )
        if status in (200, 204):
            print(f"Added to group {name}")
        else:
            print(f"::error::Could not add the build to {name} ({status}: {errors(body)})")
            failed = True

    external = any(
        not g["attributes"].get("isInternalGroup", False)
        for name in groups
        for g in asc.get("/betaGroups", **{"filter[app]": app_id, "filter[name]": name})["data"]
    )
    if external:
        status, body = asc.call(
            "POST",
            "/betaAppReviewSubmissions",
            {"data": {"type": "betaAppReviewSubmissions",
                      "relationships": {"build": {"data": {"type": "builds", "id": build_id}}}}},
        )
        if status in (200, 201):
            print("Submitted for Beta App Review")
        elif status == 409:
            # Already submitted, or Apple allows no new submission while an earlier build of this
            # version waits for review. The build reaches external testers once one is approved.
            print(f"::warning::Beta App Review submission not made ({errors(body)})")
        else:
            print(f"::error::Beta App Review submission failed ({status}: {errors(body)})")
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
