import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import {
  disableBackgroundHealthSync,
  getSecureValue,
  removeSecureValue,
  setSecureValue,
  UNAVAILABLE,
} from "./background-sync";

export type NativePlatformName = "ios" | "android" | "web";
export type WatchBrandId = "apple_watch" | "garmin" | "pixel_watch" | "whoop";

const VALID_WATCH_BRANDS: readonly WatchBrandId[] = [
  "apple_watch",
  "garmin",
  "pixel_watch",
  "whoop",
];

function isWatchBrandId(value: string | null | undefined): value is WatchBrandId {
  return typeof value === "string" && (VALID_WATCH_BRANDS as readonly string[]).includes(value);
}

export const DEFAULT_PUBLIC_APP_ORIGIN = "https://app.playscrimmage.com";

const PREF_SYNC_TOKEN_KEY = "ff_native_sync_token_v1";
const PREF_SYNC_TOKEN_UID_KEY = "ff_native_sync_uid_v1";
const PREF_LAST_SYNC_AT_KEY = "ff_native_last_sync_at_v1";
const PREF_LAST_SYNC_UID_KEY = "ff_native_last_sync_uid_v1";
const PREF_WATCH_CONNECTED_KEY = "ff_native_watch_connected_v1";
const PREF_WATCH_CONNECTED_UID_KEY = "ff_native_watch_connected_uid_v1";
const PREF_WATCH_BRAND_KEY = "ff_native_watch_brand_v1";
const PREF_WATCH_BRAND_UID_KEY = "ff_native_watch_brand_uid_v1";

type ViteEnv = { VITE_API_BASE_URL?: string; VITE_PUBLIC_APP_ORIGIN?: string } | undefined;

/**
 * Vite replaces only static `import.meta.env.VITE_*` reads at build time; a dynamic key
 * (`env[name]`) stays undefined in production bundles, so each variable is read by name.
 */
function readViteEnv(name: "VITE_API_BASE_URL" | "VITE_PUBLIC_APP_ORIGIN"): string | undefined {
  const raw =
    name === "VITE_API_BASE_URL"
      ? (import.meta as unknown as { env: ViteEnv }).env?.VITE_API_BASE_URL
      : (import.meta as unknown as { env: ViteEnv }).env?.VITE_PUBLIC_APP_ORIGIN;
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : undefined;
}

function sanitizeHttpsOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username !== "" || parsed.password !== "") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getNativePlatform(): NativePlatformName {
  try {
    const p = Capacitor.getPlatform();
    if (p === "ios" || p === "android") return p;
    return "web";
  } catch {
    return "web";
  }
}

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getApiBaseUrl(): string {
  if (!isNativeApp()) {
    return "";
  }
  return sanitizeHttpsOrigin(readViteEnv("VITE_API_BASE_URL")) ?? DEFAULT_PUBLIC_APP_ORIGIN;
}

/** Native-build share origin: VITE_PUBLIC_APP_ORIGIN, else VITE_API_BASE_URL, else prod. */
export function resolveNativePublicAppOrigin(
  publicAppOrigin: string | undefined,
  apiBaseUrl: string | undefined,
): string {
  return (
    sanitizeHttpsOrigin(publicAppOrigin) ??
    sanitizeHttpsOrigin(apiBaseUrl) ??
    DEFAULT_PUBLIC_APP_ORIGIN
  );
}

/**
 * Origin used for shareable links (invite URLs). On native builds this is
 * VITE_PUBLIC_APP_ORIGIN, else VITE_API_BASE_URL (the API and web app share an
 * origin), else prod. A staging build that only sets
 * VITE_API_BASE_URL=https://app.fantasyfitness.club therefore shares staging
 * invite links rather than prod ones. On the web it is the page's own origin.
 */
export function getPublicAppOrigin(): string {
  if (isNativeApp()) {
    return resolveNativePublicAppOrigin(
      readViteEnv("VITE_PUBLIC_APP_ORIGIN"),
      readViteEnv("VITE_API_BASE_URL"),
    );
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    const origin = window.location.origin;
    if (origin.startsWith("https://") || origin.startsWith("http://")) {
      return origin;
    }
  }
  return DEFAULT_PUBLIC_APP_ORIGIN;
}

export function resolveSafeExternalUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username !== "" || parsed.password !== "") {
      return null;
    }
    if (isNativeApp()) {
      if (parsed.protocol !== "https:") {
        return null;
      }
      return parsed.toString();
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function openExternalUrl(rawUrl: string): Promise<void> {
  const safeUrl = resolveSafeExternalUrl(rawUrl);
  if (!safeUrl) {
    throw new Error("Blocked unsafe external URL.");
  }
  if (isNativeApp()) {
    await Browser.open({ url: safeUrl });
    return;
  }
  if (typeof window !== "undefined") {
    window.open(safeUrl, "_blank", "noopener,noreferrer");
  }
}

async function getUidScopedPref(
  valueKey: string,
  uidKey: string,
  expectedUid?: string,
): Promise<string | null> {
  try {
    const [{ value }, { value: storedUid }] = await Promise.all([
      Preferences.get({ key: valueKey }),
      Preferences.get({ key: uidKey }),
    ]);
    if (!value || value.trim().length === 0) return null;
    if (expectedUid !== undefined && storedUid !== expectedUid) {
      return null;
    }
    return value.trim();
  } catch {
    return null;
  }
}

async function setUidScopedPref(
  valueKey: string,
  uidKey: string,
  value: string,
  uid?: string,
): Promise<void> {
  // Remove value first so a mid-write interruption cannot pair a new value with a prior user's UID
  await Preferences.remove({ key: valueKey });
  if (uid !== undefined && uid.trim().length > 0) {
    await Preferences.set({ key: uidKey, value: uid.trim() });
  } else {
    await Preferences.remove({ key: uidKey });
  }
  await Preferences.set({ key: valueKey, value });
}

/**
 * The personal sync token lives in OS-protected storage (Keychain / Keystore) on app builds that
 * have it; its owner UID stays in Preferences (not secret). A token left in Preferences by an
 * older build is moved over on first read. Builds without secure storage keep using Preferences.
 */
export async function getStoredSyncToken(expectedUid?: string): Promise<string | null> {
  try {
    const secure = await getSecureValue(PREF_SYNC_TOKEN_KEY);
    if (secure === UNAVAILABLE) {
      return getUidScopedPref(PREF_SYNC_TOKEN_KEY, PREF_SYNC_TOKEN_UID_KEY, expectedUid);
    }
    const { value: storedUid } = await Preferences.get({ key: PREF_SYNC_TOKEN_UID_KEY });
    let token = secure;
    if (token === null) {
      const { value: legacy } = await Preferences.get({ key: PREF_SYNC_TOKEN_KEY });
      if (legacy && legacy.trim().length > 0) {
        token = legacy.trim();
        if (await setSecureValue(PREF_SYNC_TOKEN_KEY, token)) {
          await Preferences.remove({ key: PREF_SYNC_TOKEN_KEY });
        }
      }
    }
    if (!token) return null;
    if (expectedUid !== undefined && storedUid !== expectedUid) return null;
    return token.trim();
  } catch {
    return null;
  }
}

export async function saveStoredSyncToken(token: string, uid?: string): Promise<void> {
  const value = token.trim();
  // Clear the old token first so an interrupted write cannot pair a new UID with a prior token.
  await Promise.all([
    removeSecureValue(PREF_SYNC_TOKEN_KEY),
    Preferences.remove({ key: PREF_SYNC_TOKEN_KEY }),
  ]);
  if (uid !== undefined && uid.trim().length > 0) {
    await Preferences.set({ key: PREF_SYNC_TOKEN_UID_KEY, value: uid.trim() });
  } else {
    await Preferences.remove({ key: PREF_SYNC_TOKEN_UID_KEY });
  }
  if (!(await setSecureValue(PREF_SYNC_TOKEN_KEY, value))) {
    await Preferences.set({ key: PREF_SYNC_TOKEN_KEY, value });
  }
}

export async function clearStoredSyncToken(): Promise<void> {
  await Promise.all([
    removeSecureValue(PREF_SYNC_TOKEN_KEY),
    Preferences.remove({ key: PREF_SYNC_TOKEN_KEY }),
    Preferences.remove({ key: PREF_SYNC_TOKEN_UID_KEY }),
  ]);
}

export async function clearAllNativeWatchPrefs(): Promise<void> {
  await Promise.all([
    disableBackgroundHealthSync(),
    removeSecureValue(PREF_SYNC_TOKEN_KEY),
    Preferences.remove({ key: PREF_SYNC_TOKEN_KEY }),
    Preferences.remove({ key: PREF_SYNC_TOKEN_UID_KEY }),
    Preferences.remove({ key: PREF_LAST_SYNC_AT_KEY }),
    Preferences.remove({ key: PREF_LAST_SYNC_UID_KEY }),
    Preferences.remove({ key: PREF_WATCH_CONNECTED_KEY }),
    Preferences.remove({ key: PREF_WATCH_CONNECTED_UID_KEY }),
    Preferences.remove({ key: PREF_WATCH_BRAND_KEY }),
    Preferences.remove({ key: PREF_WATCH_BRAND_UID_KEY }),
  ]);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(PREF_WATCH_BRAND_KEY);
      window.localStorage.removeItem(PREF_WATCH_BRAND_UID_KEY);
    } catch {
      // Ignore storage access errors in private browsing.
    }
  }
}

export async function getSelectedWatchBrand(expectedUid?: string): Promise<WatchBrandId | null> {
  if (!isNativeApp() && typeof window !== "undefined") {
    try {
      const value = window.localStorage.getItem(PREF_WATCH_BRAND_KEY);
      const storedUid = window.localStorage.getItem(PREF_WATCH_BRAND_UID_KEY);
      if (isWatchBrandId(value)) {
        if (expectedUid === undefined || storedUid === expectedUid) {
          return value;
        }
        return null;
      }
    } catch {
      // Fall through to Preferences helper
    }
  }
  const value = await getUidScopedPref(PREF_WATCH_BRAND_KEY, PREF_WATCH_BRAND_UID_KEY, expectedUid);
  return isWatchBrandId(value) ? value : null;
}

export async function setSelectedWatchBrand(brand: WatchBrandId, uid?: string): Promise<void> {
  if (!isNativeApp() && typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(PREF_WATCH_BRAND_KEY);
      if (uid !== undefined && uid.trim().length > 0) {
        window.localStorage.setItem(PREF_WATCH_BRAND_UID_KEY, uid.trim());
      } else {
        window.localStorage.removeItem(PREF_WATCH_BRAND_UID_KEY);
      }
      window.localStorage.setItem(PREF_WATCH_BRAND_KEY, brand);
    } catch {
      // Ignore storage access errors in private browsing.
    }
    return;
  }
  await setUidScopedPref(PREF_WATCH_BRAND_KEY, PREF_WATCH_BRAND_UID_KEY, brand, uid);
}

export async function getLastNativeSyncAt(expectedUid?: string): Promise<string | null> {
  return getUidScopedPref(PREF_LAST_SYNC_AT_KEY, PREF_LAST_SYNC_UID_KEY, expectedUid);
}

export async function setLastNativeSyncAt(iso: string, uid?: string): Promise<void> {
  await setUidScopedPref(PREF_LAST_SYNC_AT_KEY, PREF_LAST_SYNC_UID_KEY, iso, uid);
}

export async function getNativeWatchConnected(expectedUid?: string): Promise<boolean> {
  const value = await getUidScopedPref(
    PREF_WATCH_CONNECTED_KEY,
    PREF_WATCH_CONNECTED_UID_KEY,
    expectedUid,
  );
  return value === "1";
}

export async function setNativeWatchConnected(connected: boolean, uid?: string): Promise<void> {
  if (connected) {
    await setUidScopedPref(PREF_WATCH_CONNECTED_KEY, PREF_WATCH_CONNECTED_UID_KEY, "1", uid);
    return;
  }
  await Promise.all([
    Preferences.remove({ key: PREF_WATCH_CONNECTED_KEY }),
    Preferences.remove({ key: PREF_WATCH_CONNECTED_UID_KEY }),
  ]);
}

export function getNativeDeviceSyncLabel(platform: NativePlatformName): string {
  if (platform === "ios") return "iOS HealthKit Watch Sync";
  if (platform === "android") return "Android Health Connect Watch Sync";
  return "Web Watch Sync";
}

const PREF_SYNC_DEVICE_ID_KEY = "ff_sync_device_id";

/**
 * A random id for this install of the app, sent when minting a sync token so the server only
 * replaces this install's token. Without it a second phone, an iPad, or an older build left on the
 * same phone would revoke this install's token whenever it minted its own, breaking background sync.
 * Not tied to the user and not derived from any hardware identifier.
 */
export async function getSyncDeviceId(): Promise<string> {
  try {
    const { value } = await Preferences.get({ key: PREF_SYNC_DEVICE_ID_KEY });
    if (value && /^[A-Za-z0-9_-]{8,64}$/.test(value)) return value;
    const fresh = crypto.randomUUID();
    await Preferences.set({ key: PREF_SYNC_DEVICE_ID_KEY, value: fresh });
    return fresh;
  } catch {
    return crypto.randomUUID();
  }
}

export interface EnsureSyncTokenDeps {
  getStoredToken: (expectedUid?: string) => Promise<string | null>;
  saveToken: (token: string, uid?: string) => Promise<void>;
  getDeviceId: () => Promise<string>;
  fetchFn: typeof fetch;
  apiBaseUrl: string;
}

const DEFAULT_ENSURE_TOKEN_DEPS: EnsureSyncTokenDeps = {
  getStoredToken: getStoredSyncToken,
  saveToken: saveStoredSyncToken,
  getDeviceId: getSyncDeviceId,
  fetchFn: (...args) => fetch(...args),
  apiBaseUrl: "",
};

interface EnsureSyncTokenOptions {
  forceRotate?: boolean | undefined;
  /** The token the server just rejected. A different stored token is a newer one: reuse it. */
  rejectedToken?: string | undefined;
  userId?: string | undefined;
  deps?: Partial<EnsureSyncTokenDeps> | undefined;
}

// The app can start several syncs at once (app open, Sync Now, Connect). They share one token
// request so two of them never mint back to back and revoke each other's token.
let tokenRequestInFlight: Promise<string> | null = null;

export async function ensureNativeSyncToken(
  getFirebaseIdToken: () => Promise<string>,
  platform: NativePlatformName,
  options?: EnsureSyncTokenOptions,
): Promise<string> {
  while (tokenRequestInFlight) {
    await tokenRequestInFlight.catch(() => undefined);
  }
  const request = resolveSyncToken(getFirebaseIdToken, platform, options);
  tokenRequestInFlight = request;
  try {
    return await request;
  } finally {
    if (tokenRequestInFlight === request) tokenRequestInFlight = null;
  }
}

async function resolveSyncToken(
  getFirebaseIdToken: () => Promise<string>,
  platform: NativePlatformName,
  options: EnsureSyncTokenOptions | undefined,
): Promise<string> {
  const deps: EnsureSyncTokenDeps = {
    ...DEFAULT_ENSURE_TOKEN_DEPS,
    apiBaseUrl: getApiBaseUrl(),
    ...options?.deps,
  };

  const existing = await deps.getStoredToken(options?.userId);
  if (existing) {
    if (!options?.forceRotate) return existing;
    if (options.rejectedToken !== undefined && existing !== options.rejectedToken) return existing;
  }

  const idToken = await getFirebaseIdToken();
  const deviceId = await deps.getDeviceId();
  const label = getNativeDeviceSyncLabel(platform);
  const res = await deps.fetchFn(`${deps.apiBaseUrl}/api/tokens/ingest`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${idToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      label,
      replaceExistingWithLabel: true,
      deviceId,
    }),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    token?: string;
    error?: string;
  };
  if (!res.ok || typeof payload.token !== "string" || payload.token.length === 0) {
    throw new Error(payload.error ?? `Failed to provision sync token (${res.status}).`);
  }
  await deps.saveToken(payload.token, options?.userId);
  return payload.token;
}
