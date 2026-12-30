import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * Over-the-air web updates (@capgo/capacitor-updater, configured in apps/mobile/capacitor.config.ts).
 * After switching to a downloaded bundle the plugin waits for notifyAppReady(); if it doesn't come
 * within appReadyTimeout it rolls back to the previous bundle and deletes the bad one. Only the
 * methods used here are declared, so the web app doesn't depend on the plugin's npm package.
 */
interface CapacitorUpdaterPlugin {
  notifyAppReady(): Promise<unknown>;
}

const PLUGIN_NAME = "CapacitorUpdater";
let plugin: CapacitorUpdaterPlugin | null = null;

/**
 * Tells the updater this bundle started. Does nothing in a browser or in an app build without the
 * plugin (1.0.0 and earlier). Never throws.
 */
export async function markAppReady(): Promise<boolean> {
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable(PLUGIN_NAME)) return false;
    plugin ??= registerPlugin<CapacitorUpdaterPlugin>(PLUGIN_NAME);
    await plugin.notifyAppReady();
    return true;
  } catch {
    return false;
  }
}
