import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "run.cloud.fantasyfitness",
  appName: "Fantasy Fitness",
  webDir: "../web/dist",
  ios: {
    contentInset: "automatic",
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
