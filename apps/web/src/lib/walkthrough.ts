/**
 * Skippable post-sign-in setup walkthrough (docs/specs/mobile-walkthrough-and-modern-ui.md).
 *
 * Welcome → Which watch → Connect → Done. Skip (or finishing) stores a per-user flag in
 * localStorage so the walkthrough never comes back; Settings → Watch and data has the same
 * connect flow for anyone who skipped.
 */

export type WalkthroughStep = "welcome" | "watch" | "connect" | "done";

export const WALKTHROUGH_STEPS: readonly WalkthroughStep[] = [
  "welcome",
  "watch",
  "connect",
  "done",
];

export const WALKTHROUGH_DISMISSED_KEY_PREFIX = "ff_setup_walkthrough_dismissed:";

/** localStorage key holding the dismissal flag for one user. */
export function walkthroughDismissedKey(uid: string): string {
  return `${WALKTHROUGH_DISMISSED_KEY_PREFIX}${uid}`;
}

type KeyValueStore = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): KeyValueStore | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function isWalkthroughDismissed(
  uid: string,
  store: KeyValueStore | null = defaultStore(),
): boolean {
  if (!uid || !store) return false;
  try {
    return store.getItem(walkthroughDismissedKey(uid)) !== null;
  } catch {
    return false;
  }
}

/** Remembers that `uid` skipped or finished the walkthrough (`reason` is kept for debugging). */
export function markWalkthroughDismissed(
  uid: string,
  reason: "skipped" | "completed",
  store: KeyValueStore | null = defaultStore(),
): void {
  if (!uid || !store) return;
  try {
    store.setItem(walkthroughDismissedKey(uid), reason);
  } catch {
    // Storage full or blocked: the walkthrough may show again next launch, which is harmless.
  }
}

export interface WalkthroughEligibility {
  /** The read-only web viewer never shows the walkthrough. */
  mode: "app" | "web-viewer";
  signedIn: boolean;
  /** Null while the sync status has not loaded yet. */
  syncVerified: boolean | null;
  watchConnected: boolean;
  dismissed: boolean;
}

/** Signed-in app users who have not connected a watch and have not dismissed the walkthrough. */
export function shouldShowWalkthrough(input: WalkthroughEligibility): boolean {
  return (
    input.mode === "app" &&
    input.signedIn &&
    input.syncVerified === false &&
    !input.watchConnected &&
    !input.dismissed
  );
}

export function nextWalkthroughStep(step: WalkthroughStep): WalkthroughStep {
  const idx = WALKTHROUGH_STEPS.indexOf(step);
  return WALKTHROUGH_STEPS[Math.min(idx + 1, WALKTHROUGH_STEPS.length - 1)] ?? "done";
}

export function previousWalkthroughStep(step: WalkthroughStep): WalkthroughStep {
  const idx = WALKTHROUGH_STEPS.indexOf(step);
  return WALKTHROUGH_STEPS[Math.max(idx - 1, 0)] ?? "welcome";
}
