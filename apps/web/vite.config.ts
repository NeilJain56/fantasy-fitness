import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@fantasy-fitness/connectors/import-parser": resolve(
        currentDir,
        "../../packages/connectors/src/import-parser.ts",
      ),
      "@fantasy-fitness/connectors/native-health": resolve(
        currentDir,
        "../../packages/connectors/src/native-health.ts",
      ),
      "@fantasy-fitness/scoring-engine": resolve(
        currentDir,
        "../../packages/scoring-engine/src/index.ts",
      ),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8080",
      "/healthz": "http://127.0.0.1:8080",
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(currentDir, "index.html"),
        frontsite: resolve(currentDir, "frontsite.html"),
      },
    },
  },
});
