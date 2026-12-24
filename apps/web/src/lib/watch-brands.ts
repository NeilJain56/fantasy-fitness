import type { NativePlatformName, WatchBrandId } from "./native-platform.js";

/**
 * The four supported watches and their one-line setup tips, shared by the setup walkthrough and
 * Settings → Watch and data (docs/specs/mobile-walkthrough-and-modern-ui.md). Pure data only.
 */
export interface WatchBrandMeta {
  id: WatchBrandId;
  name: string;
}

export const WATCH_BRANDS: readonly WatchBrandMeta[] = [
  { id: "apple_watch", name: "Apple Watch" },
  { id: "garmin", name: "Garmin" },
  { id: "pixel_watch", name: "Pixel Watch" },
  { id: "whoop", name: "WHOOP" },
];

/**
 * The watches to offer on this platform. Pixel Watch pairs only with Android, so the iOS app
 * doesn't list it at all (App Review rejects iOS apps that point to other platforms).
 */
export function watchBrandsFor(platform: NativePlatformName): readonly WatchBrandMeta[] {
  return platform === "ios" ? WATCH_BRANDS.filter((b) => b.id !== "pixel_watch") : WATCH_BRANDS;
}

export function watchBrandName(brand: WatchBrandId): string {
  return WATCH_BRANDS.find((b) => b.id === brand)?.name ?? "Watch";
}

/** The phone's health hub: Apple Health on iOS, Health Connect on Android. */
export function healthHubName(platform: NativePlatformName): string {
  return platform === "android" ? "Health Connect" : "Apple Health";
}

/** Label of the single primary connect button. */
export function connectButtonLabel(platform: NativePlatformName): string {
  return `Connect ${healthHubName(platform)}`;
}

/**
 * Pixel Watch needs the Android app, which isn't released yet, so outside Android it is listed as
 * "Coming soon" and can't be picked.
 */
export function isBrandComingSoon(brand: WatchBrandId, platform: NativePlatformName): boolean {
  return brand === "pixel_watch" && platform !== "android";
}

/** True when the watch can't pair with this phone (Apple Watch on Android, Pixel Watch on iOS). */
export function isBrandPlatformMismatch(
  brand: WatchBrandId,
  platform: NativePlatformName,
): boolean {
  return (
    (brand === "apple_watch" && platform === "android") ||
    (brand === "pixel_watch" && platform === "ios")
  );
}

/** One short, brand-specific line shown under the Connect button. */
export function watchSetupTip(brand: WatchBrandId, platform: NativePlatformName): string {
  const hub = healthHubName(platform);
  switch (brand) {
    case "apple_watch":
      return platform === "android"
        ? "Apple Watch pairs with iPhone. Use the iOS app."
        : "Your Apple Watch already shares with Apple Health.";
    case "pixel_watch":
      return platform === "ios"
        ? "Pixel Watch pairs with Android. Use the Android app."
        : "Turn on Health Connect sync in the Pixel Watch app.";
    case "garmin":
      return `Turn on ${hub} sharing in Garmin Connect.`;
    case "whoop":
      // WHOOP writes its own step count to Apple Health, but its steps often never reach Health
      // Connect, where the phone's step count is what scores.
      return platform === "android"
        ? "Turn on Health Connect sharing in the WHOOP app. WHOOP steps often don't reach Health Connect, so the steps your phone counts are what score: keep it with you."
        : "Turn on Apple Health sharing in the WHOOP app and keep Steps on, so WHOOP's step count is what scores.";
  }
}
