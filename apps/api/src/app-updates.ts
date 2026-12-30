/**
 * Over-the-air web updates for the native apps (docs/MOBILE_RELEASE_GUIDE.md, "Over-the-air web
 * updates").
 *
 * The iOS and Android apps run @capgo/capacitor-updater pointed at `POST /api/app-updates`. Every
 * deploy carries a zip of the web app (`apps/web/ota/<prod|staging>/`, made by
 * scripts/build-ota-bundles.sh) and this module offers it to apps that can run it.
 *
 * Bundle versions look like `web-L<nativeLevel>-<commit unix time>-<commit sha>`. An app reports
 * its built-in bundle's version as `version_build` and the bundle it is running as
 * `version_name`. A bundle is offered only when:
 *   - APP_UPDATES_ENABLED=true on this service (off by default, and the kill switch);
 *   - its native level equals the app's (a web build that needs new native code never reaches an
 *     older binary; apps/mobile/ota.json holds the level);
 *   - its commit is newer than both the app's built-in bundle and the bundle it runs, so a deploy
 *     rollback or a newer App Store build never downgrades anyone.
 */
import { createReadStream, readFileSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join, resolve } from "node:path";

export const APP_UPDATES_PATH = "/api/app-updates";
export const APP_UPDATE_BUNDLE_PREFIX = "/api/app-updates/bundles/";
export const MAX_APP_UPDATE_BODY_BYTES = 4 * 1024;
const APP_ID = "com.playscrimmage.app";
const VERSION_PATTERN = /^web-L(\d{1,4})-(\d{1,12})-([0-9a-f]{4,40}|dev)$/;

export interface OtaVersion {
  nativeLevel: number;
  builtAt: number;
}

export function parseOtaVersion(raw: unknown): OtaVersion | null {
  if (typeof raw !== "string") return null;
  const match = VERSION_PATTERN.exec(raw);
  if (!match) return null;
  return { nativeLevel: Number(match[1]), builtAt: Number(match[2]) };
}

export interface OtaManifest {
  version: string;
  nativeLevel: number;
  builtAt: number;
  sha256: string;
  size: number;
  /** Absolute path of the zip on disk. */
  zipPath: string;
}

/**
 * Reads `<dir>/manifest.json` and checks it against the zip beside it. Returns null (updates off)
 * when anything is missing or inconsistent, so a bad deploy can't offer a broken bundle.
 */
export function loadOtaManifest(dir: string | null | undefined): OtaManifest | null {
  if (!dir) return null;
  try {
    const root = resolve(dir);
    const raw = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")) as Record<
      string,
      unknown
    >;
    const version = raw.version;
    const parsed = parseOtaVersion(version);
    const sha256 = raw.sha256;
    if (
      typeof version !== "string" ||
      !parsed ||
      parsed.nativeLevel !== raw.nativeLevel ||
      parsed.builtAt !== raw.builtAt ||
      typeof sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(sha256)
    ) {
      return null;
    }
    const zipPath = join(root, "bundle.zip");
    const size = statSync(zipPath).size;
    if (size === 0 || size !== raw.size) return null;
    return {
      version,
      nativeLevel: parsed.nativeLevel,
      builtAt: parsed.builtAt,
      sha256,
      size,
      zipPath,
    };
  } catch {
    return null;
  }
}

export type AppUpdateAnswer =
  | { kind: "update"; version: string; url: string; checksum: string }
  | { kind: "up_to_date"; reason: string };

/** Decides what to tell one app. Pure, so the rules above are tested directly. */
export function decideAppUpdate(
  body: unknown,
  manifest: OtaManifest | null,
  options: { enabled: boolean; bundleBaseUrl: string },
): AppUpdateAnswer {
  if (!options.enabled || manifest === null) return { kind: "up_to_date", reason: "disabled" };
  if (typeof body !== "object" || body === null)
    return { kind: "up_to_date", reason: "bad_request" };
  const info = body as Record<string, unknown>;
  if (info.platform !== "ios" && info.platform !== "android") {
    return { kind: "up_to_date", reason: "platform" };
  }
  if (info.app_id !== APP_ID) return { kind: "up_to_date", reason: "app_id" };

  const builtin = parseOtaVersion(info.version_build);
  if (!builtin) return { kind: "up_to_date", reason: "unknown_build" };
  if (builtin.nativeLevel !== manifest.nativeLevel) {
    return { kind: "up_to_date", reason: "native_level" };
  }
  if (info.version_name === manifest.version) return { kind: "up_to_date", reason: "current" };
  const running = parseOtaVersion(info.version_name);
  const newestOnDevice = Math.max(
    builtin.builtAt,
    running && running.nativeLevel === builtin.nativeLevel ? running.builtAt : 0,
  );
  if (manifest.builtAt <= newestOnDevice) return { kind: "up_to_date", reason: "not_newer" };

  return {
    kind: "update",
    version: manifest.version,
    url: `${options.bundleBaseUrl}${APP_UPDATE_BUNDLE_PREFIX}${manifest.version}.zip`,
    checksum: manifest.sha256,
  };
}

/** The JSON @capgo/capacitor-updater expects for each answer. */
export function appUpdateResponseBody(answer: AppUpdateAnswer): Record<string, string> {
  if (answer.kind === "update") {
    return { version: answer.version, url: answer.url, checksum: answer.checksum };
  }
  return {
    kind: "up_to_date",
    error: "no_new_version_available",
    message: "No new version available.",
  };
}

/** Streams the current bundle; anything else (old versions, updates off) is a 404. */
export function tryServeAppUpdateBundle(
  res: ServerResponse,
  method: string,
  pathname: string,
  manifest: OtaManifest | null,
  enabled: boolean,
): boolean {
  if (!enabled || manifest === null) return false;
  if (pathname !== `${APP_UPDATE_BUNDLE_PREFIX}${manifest.version}.zip`) return false;
  res.writeHead(200, {
    "content-type": "application/zip",
    "content-length": String(manifest.size),
    // A version's bytes never change.
    "cache-control": "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
  });
  if (method === "HEAD") {
    res.end();
    return true;
  }
  createReadStream(manifest.zipPath).pipe(res);
  return true;
}
