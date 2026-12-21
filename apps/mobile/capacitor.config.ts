import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "club.fantasyfitness.app",
  appName: "Fantasy Fitness",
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
    FirebaseAuthentication: {
      // Firebase JS SDK owns auth state via signInWithCredential() in apps/web/src/lib/firebase.ts
      skipNativeAuth: true,
      providers: ["google.com", "apple.com"],
    },
  },
};

export default config;
