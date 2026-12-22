import { Share } from "@capacitor/share";
import { isNativeApp } from "./native-platform.js";

export type ShareOutcome = "shared" | "copied" | "failed";

export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens the system share sheet (native app, or the browser's Web Share API) and falls back to
 * copying `url` when neither is available. Cancelling the sheet counts as shared.
 */
export async function shareLink(params: {
  title: string;
  text: string;
  url: string;
}): Promise<ShareOutcome> {
  try {
    if (isNativeApp()) {
      await Share.share({ title: params.title, text: params.text, url: params.url });
      return "shared";
    }
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      await navigator.share({ title: params.title, text: params.text, url: params.url });
      return "shared";
    }
  } catch (err) {
    // The user dismissing the sheet is not a failure.
    if (err instanceof Error && /cancel|abort/i.test(`${err.name} ${err.message}`)) {
      return "shared";
    }
  }
  return (await copyText(params.url)) ? "copied" : "failed";
}
