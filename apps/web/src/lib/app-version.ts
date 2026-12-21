declare const __APP_VERSION__: string | undefined;

/** App version from apps/web/package.json, injected by vite.config.ts (`"dev"` in tests). */
export const APP_VERSION: string =
  typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : "dev";
