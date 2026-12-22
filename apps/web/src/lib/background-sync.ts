import { Capacitor, registerPlugin } from "@capacitor/core";

function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * App-local native plugin (iOS `BackgroundHealthSyncPlugin.swift`, Android
 * `BackgroundHealthSyncPlugin.kt`). When configured, the OS wakes the app to upload new health
 * samples to `/api/ingest/native-raw` even when the app is closed: iOS through HealthKit background
 * delivery, Android through a periodic WorkManager job. Matchup scores then stay current without
 * the player opening the app.
 */
export interface BackgroundHealthSyncConfig {
  apiBaseUrl: string;
  token: string;
  timeZone: string;
  dayResetHour: number;
}

export interface BackgroundHealthSyncStatus {
  enabled: boolean;
  /** Android only: whether the background-read Health Connect permission is granted. */
  backgroundReadGranted?: boolean;
  lastRunAt?: string;
  lastResult?: string;
}

interface BackgroundHealthSyncPlugin {
  configure(options: BackgroundHealthSyncConfig): Promise<BackgroundHealthSyncStatus>;
  disable(): Promise<void>;
  status(): Promise<BackgroundHealthSyncStatus>;
}

let plugin: BackgroundHealthSyncPlugin | null = null;

/** Registered on first use so importing this module has no side effects. */
function backgroundHealthSync(): BackgroundHealthSyncPlugin {
  plugin ??= registerPlugin<BackgroundHealthSyncPlugin>("BackgroundHealthSync");
  return plugin;
}

/** Saves what native background syncs need and turns them on. Never throws. */
export async function configureBackgroundHealthSync(
  config: BackgroundHealthSyncConfig,
): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await backgroundHealthSync().configure(config);
  } catch {
    // Older native builds lack the plugin; foreground syncs still work.
  }
}

/** Stops background syncs and forgets the stored token (sign-out, disconnect). Never throws. */
export async function disableBackgroundHealthSync(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await backgroundHealthSync().disable();
  } catch {
    // Plugin missing on older builds: nothing to disable.
  }
}

export async function getBackgroundHealthSyncStatus(): Promise<BackgroundHealthSyncStatus | null> {
  if (!isNativeApp()) return null;
  try {
    return await backgroundHealthSync().status();
  } catch {
    return null;
  }
}
