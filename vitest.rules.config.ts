import { defineConfig } from "vitest/config";

// Firestore security rules tests. They need the Firestore emulator, so they are kept out of the
// default `vitest run`; run them with `bun run test:rules` (firebase emulators:exec sets
// FIRESTORE_EMULATOR_HOST).
export default defineConfig({
  test: {
    include: ["tests/firestore-rules/**/*.test.ts"],
    environment: "node",
    testTimeout: 20_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
