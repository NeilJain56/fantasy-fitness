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

/** One day of steps from the native `readSteps`: the day starts at the league's reset hour. */
export interface NativeDailyStepBucket {
  startDate: string;
  endDate: string;
  count: number;
}

/** Time span of a sleep session or workout that was typed in by hand. */
export interface NativeManualEntryWindow {
  kind: "sleep" | "workout";
  startDate: string;
  endDate: string;
}

export interface ReadDailyStepsOptions {
  startDate: string;
  endDate: string;
  timeZone: string;
}

interface BackgroundHealthSyncPlugin {
  configure(options: BackgroundHealthSyncConfig): Promise<BackgroundHealthSyncStatus>;
  disable(): Promise<void>;
  status(): Promise<BackgroundHealthSyncStatus>;
  readSteps(options: ReadDailyStepsOptions): Promise<{ buckets: NativeDailyStepBucket[] }>;
  readManualEntries(options: { startDate: string; endDate: string }): Promise<{
    entries: NativeManualEntryWindow[];
  }>;
  getSecureValue(options: { key: string }): Promise<{ value: string | null }>;
  setSecureValue(options: { key: string; value: string }): Promise<void>;
  removeSecureValue(options: { key: string }): Promise<void>;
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

/**
 * Daily step totals read natively: days start at `startDate`'s local time (the league's reset
 * hour) and steps typed in by hand are left out. Returns null when the native method is missing
 * (web, older app builds) so the caller can fall back; rethrows real read failures.
 */
export async function readNativeDailySteps(
  options: ReadDailyStepsOptions,
): Promise<NativeDailyStepBucket[] | null> {
  if (!isNativeApp()) return null;
  try {
    const result = await backgroundHealthSync().readSteps(options);
    return Array.isArray(result?.buckets) ? result.buckets : [];
  } catch (err: unknown) {
    if (isUnimplemented(err)) return null;
    throw err;
  }
}

/**
 * Hand-entered sleep sessions and workouts in the window, read natively (the health plugin
 * reports no manual-entry flag). Null when the native method is missing; rethrows read failures.
 */
export async function readNativeManualEntries(options: {
  startDate: string;
  endDate: string;
}): Promise<NativeManualEntryWindow[] | null> {
  if (!isNativeApp()) return null;
  try {
    const result = await backgroundHealthSync().readManualEntries(options);
    return Array.isArray(result?.entries) ? result.entries : [];
  } catch (err: unknown) {
    if (isUnimplemented(err)) return null;
    throw err;
  }
}

function isUnimplemented(err: unknown): boolean {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code: unknown }).code)
      : "";
  return code === "UNIMPLEMENTED" || code === "UNAVAILABLE";
}

/**
 * OS-protected storage for small secrets (iOS Keychain, Android Keystore encryption). Each call
 * resolves `unavailable` instead of throwing when the native methods are missing (web, older app
 * builds), so callers can fall back to Preferences.
 */
export const UNAVAILABLE = Symbol("secure-storage-unavailable");

export async function getSecureValue(key: string): Promise<string | null | typeof UNAVAILABLE> {
  if (!isNativeApp()) return UNAVAILABLE;
  try {
    const { value } = await backgroundHealthSync().getSecureValue({ key });
    return typeof value === "string" && value.length > 0 ? value : null;
  } catch (err: unknown) {
    if (isUnimplemented(err)) return UNAVAILABLE;
    throw err;
  }
}

export async function setSecureValue(key: string, value: string): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    await backgroundHealthSync().setSecureValue({ key, value });
    return true;
  } catch (err: unknown) {
    if (isUnimplemented(err)) return false;
    throw err;
  }
}

export async function removeSecureValue(key: string): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await backgroundHealthSync().removeSecureValue({ key });
  } catch {
    // Missing on older builds: nothing stored there.
  }
}
