import { useEffect } from "react";
import { markAppReady } from "../lib/live-update.js";

/**
 * Rendered after <App /> inside the root ErrorBoundary: its effect runs only once the app has
 * rendered without crashing, which is what tells the over-the-air updater to keep this bundle.
 */
export function AppReadySignal(): null {
  useEffect(() => {
    void markAppReady();
  }, []);
  return null;
}
