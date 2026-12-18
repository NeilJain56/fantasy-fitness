import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@fantasy-fitness/scoring-engine": fileURLToPath(
        new URL("./packages/scoring-engine/src/index.ts", import.meta.url),
      ),
      "@fantasy-fitness/connectors/import-parser": fileURLToPath(
        new URL("./packages/connectors/src/import-parser.ts", import.meta.url),
      ),
      "@fantasy-fitness/connectors/native-health": fileURLToPath(
        new URL("./packages/connectors/src/native-health.ts", import.meta.url),
      ),
      "@fantasy-fitness/connectors": fileURLToPath(
        new URL("./packages/connectors/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts"],
    environment: "node",
  },
});
