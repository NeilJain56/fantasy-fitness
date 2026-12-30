import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { CapacitorConfig } from "@capacitor/cli";

// Over-the-air web updates (docs/MOBILE_RELEASE_GUIDE.md, "Over-the-air web updates").
// The built-in web bundle's version is web-L<nativeLevel>-<commit unix time>-<commit sha>. The API
// offers a newer bundle only when its native level matches and its commit is newer, so a web build
// that needs native code this binary lacks never reaches it. scripts/ota-version.sh computes the
// same string for the bundles the API serves.
function otaBundleVersion(): string {
  if (process.env.OTA_BUNDLE_VERSION) return process.env.OTA_BUNDLE_VERSION;
  // cap commands run in apps/mobile.
  const { nativeLevel } = JSON.parse(readFileSync("ota.json", "utf8"));
  let stamp = "0-dev";
  try {
    stamp = execFileSync("git", ["log", "-1", "--format=%ct-%h"], { encoding: "utf8" }).trim();
  } catch {
    // No git (for example a source tarball): the stamp sorts before every published bundle.
  }
  return `web-L${nativeLevel}-${stamp}`;
}

// Same origin the web app calls (VITE_API_BASE_URL for staging builds, else production).
// OTA_UPDATE_URL is only for testing against a local API.
const apiOrigin = (process.env.VITE_API_BASE_URL || "https://app.playscrimmage.com").replace(
  /\/+$/,
  "",
);
const updateUrl = process.env.OTA_UPDATE_URL || `${apiOrigin}/api/app-updates`;
const localUpdateServer = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(updateUrl);

const config: CapacitorConfig = {
  appId: "com.playscrimmage.app",
  appName: "Scrimmage",
  webDir: "../web/dist",
  // Matches the Classic theme canvas (--bg-canvas) so launch and any native edge never flash white.
  backgroundColor: "#edeff2",
  ios: {
    // The web layer pads for safe areas itself (env(safe-area-inset-*)), so the page, its themed
    // background, the top bar, and the bottom tab bar run edge to edge with no white bands.
    contentInset: "never",
    backgroundColor: "#edeff2",
  },
  android: {
    backgroundColor: "#edeff2",
  },
  experimental: {
    ios: {
      spm: {
        swiftToolsVersion: "6.1",
        packageTraits: {
          "@capacitor-firebase/authentication": ["Google"],
        },
        packageOptions: {
          "@capacitor-firebase/authentication": {
            symlink: true,
          },
        },
      },
    },
  },
  plugins: {
    CapacitorUpdater: {
      version: otaBundleVersion(),
      updateUrl,
      // Nothing is sent to Capgo's servers: no stats, no channels.
      statsUrl: "",
      channelUrl: "",
      // Download in the background while the app is open; switch to it the next time the app goes
      // to the background, so the screen never reloads while someone is using it.
      autoUpdate: "atBackground",
      // The web app calls notifyAppReady() once it has rendered. A bundle that fails to do that
      // within 10 s is rolled back to the previous one and deleted.
      appReadyTimeout: 10000,
      autoDeleteFailed: true,
      // A new App Store build drops downloaded bundles and starts from its own built-in one.
      resetWhenUpdate: true,
      // Versions are web-L…-… stamps, not semver; the API enforces compatibility and ordering.
      builtinMinimum: false,
      httpsOnly: !localUpdateServer,
    },
    Keyboard: {
      // Shrink the web view above the keyboard instead of letting iOS slide the whole page up,
      // which pushed the top bar under the status bar while typing.
      resize: "native",
      resizeOnFullScreen: true,
    },
    FirebaseAuthentication: {
      // Firebase JS SDK owns auth state via signInWithCredential() in apps/web/src/lib/firebase.ts
      skipNativeAuth: true,
      providers: ["google.com", "apple.com"],
    },
  },
};

export default config;
