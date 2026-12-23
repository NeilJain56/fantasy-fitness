import { FirebaseAuthentication } from "@capacitor-firebase/authentication";
import { type FirebaseApp, getApps, initializeApp } from "firebase/app";
import {
  type Auth,
  GoogleAuthProvider,
  getAuth,
  getRedirectResult,
  indexedDBLocalPersistence,
  initializeAuth,
  OAuthProvider,
  revokeAccessToken,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from "firebase/auth";
import { getNativePlatform, isNativeApp } from "./native-platform.js";
import type { PublicFirebaseConfig } from "./types.js";

export interface AuthSession {
  uid: string;
  displayName: string;
  getToken: (forceRefresh?: boolean) => Promise<string>;
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

function toAuthSession(user: User): AuthSession {
  return {
    uid: user.uid,
    displayName: user.displayName?.trim() || "Manager",
    getToken: (forceRefresh?: boolean) => user.getIdToken(forceRefresh),
  };
}

export function getCanonicalLocalhostUrl(rawHref: string): string | null {
  try {
    const parsed = new URL(rawHref);
    if (parsed.hostname === "127.0.0.1") {
      parsed.hostname = "localhost";
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function initializeNativeAuth(app: FirebaseApp): Auth {
  try {
    return initializeAuth(app, { persistence: indexedDBLocalPersistence });
  } catch {
    // initializeAuth throws if auth was already initialized for this app (e.g. hot reload).
    return getAuth(app);
  }
}

export function getFirebaseAuth(config: PublicFirebaseConfig): Auth {
  if (cachedAuth) {
    return cachedAuth;
  }
  const existing = getApps().find((a) => a.name === config.projectId);
  cachedApp =
    existing ??
    initializeApp(
      {
        apiKey: config.apiKey,
        authDomain: config.authDomain,
        projectId: config.projectId,
        appId: config.appId,
        ...(config.storageBucket ? { storageBucket: config.storageBucket } : {}),
        ...(config.messagingSenderId ? { messagingSenderId: config.messagingSenderId } : {}),
      },
      config.projectId,
    );
  // Inside the iOS/Android app the WebView origin is capacitor://localhost, where getAuth()'s
  // default popup/redirect resolver loads an authDomain iframe that never settles, so the first
  // onAuthStateChanged never fires ("Checking sign-in status..." forever). Native sign-in goes
  // through the Capacitor plugin + signInWithCredential, so the app only needs local persistence.
  cachedAuth = isNativeApp() ? initializeNativeAuth(cachedApp) : getAuth(cachedApp);
  return cachedAuth;
}

export async function consumeGoogleRedirectResult(
  config: PublicFirebaseConfig,
): Promise<AuthSession | null> {
  if (isNativeApp()) {
    return null;
  }
  const auth = getFirebaseAuth(config);
  const result = await getRedirectResult(auth);
  return result?.user ? toAuthSession(result.user) : null;
}

function shouldFallbackToRedirect(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : "";
  return (
    msg.includes("popup-blocked") ||
    msg.includes("operation-not-supported-in-this-environment") ||
    msg.includes("missing initial state")
  );
}

export async function signInWithGoogle(config: PublicFirebaseConfig): Promise<AuthSession | null> {
  if (isNativeApp()) {
    const auth = getFirebaseAuth(config);
    const result = await FirebaseAuthentication.signInWithGoogle();
    const idToken = result.credential?.idToken;
    const accessToken = result.credential?.accessToken;
    if (!idToken && !accessToken) {
      throw new Error("Google Sign-In did not return a credential.");
    }
    const credential = GoogleAuthProvider.credential(idToken ?? null, accessToken ?? null);
    const cred = await signInWithCredential(auth, credential);
    return toAuthSession(cred.user);
  }

  if (typeof window !== "undefined" && window.location.hostname === "127.0.0.1") {
    const localhostUrl = getCanonicalLocalhostUrl(window.location.href);
    if (localhostUrl) {
      window.location.replace(localhostUrl);
    }
    throw new Error("Redirecting to localhost for Google Sign-In.");
  }

  const auth = getFirebaseAuth(config);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  try {
    const cred = await signInWithPopup(auth, provider);
    return toAuthSession(cred.user);
  } catch (err) {
    if (shouldFallbackToRedirect(err)) {
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw err;
  }
}

export async function signInWithApple(config: PublicFirebaseConfig): Promise<AuthSession | null> {
  if (!isNativeApp() || getNativePlatform() !== "ios") {
    throw new Error("Sign in with Apple is available in the iOS app.");
  }
  const auth = getFirebaseAuth(config);
  const result = await FirebaseAuthentication.signInWithApple();
  const idToken = result.credential?.idToken;
  if (!idToken) {
    throw new Error("Sign in with Apple did not return an identity token.");
  }
  const provider = new OAuthProvider("apple.com");
  const credential = provider.credential({
    idToken,
    ...(result.credential?.nonce ? { rawNonce: result.credential.nonce } : {}),
  });
  const cred = await signInWithCredential(auth, credential);
  return toAuthSession(cred.user);
}

export type AppleRevocationOutcome = "not-apple" | "revoked" | "cancelled" | "failed";

/** True for the plugin's "user closed the Apple sheet" error (iOS SIGN_IN_CANCELED). */
export function isAppleSignInCancelled(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const { code, message } = err as { code?: unknown; message?: unknown };
  return (
    code === "SIGN_IN_CANCELED" ||
    (typeof message === "string" && /canceled the sign-in|cancelled the sign-in/i.test(message))
  );
}

/**
 * Before deleting an account that signed in with Apple, revoke the app's Apple tokens, as Apple
 * requires: ask Apple again for a fresh authorization code (the sheet is shown once more), then
 * have Firebase revoke it. Only possible in the iOS app; elsewhere it is "not-apple" (nothing to
 * do here) for non-Apple accounts and "failed" for Apple accounts we cannot re-authorize.
 * "cancelled" means the person closed the Apple sheet, so deletion should stop.
 */
export async function revokeAppleSignInBeforeDeletion(
  config: PublicFirebaseConfig,
): Promise<AppleRevocationOutcome> {
  const auth = getFirebaseAuth(config);
  const usesApple =
    auth.currentUser?.providerData.some((p) => p.providerId === "apple.com") ?? false;
  if (!usesApple) return "not-apple";
  if (!isNativeApp() || getNativePlatform() !== "ios") return "failed";
  let authorizationCode: string | undefined;
  try {
    const result = await FirebaseAuthentication.signInWithApple({ skipNativeAuth: true });
    authorizationCode = result.credential?.authorizationCode;
  } catch (err) {
    return isAppleSignInCancelled(err) ? "cancelled" : "failed";
  }
  if (!authorizationCode) return "failed";
  try {
    await revokeAccessToken(auth, authorizationCode);
    return "revoked";
  } catch {
    return "failed";
  }
}

export async function signOutGoogle(config: PublicFirebaseConfig): Promise<void> {
  if (isNativeApp()) {
    await FirebaseAuthentication.signOut().catch(() => undefined);
  }
  const auth = getFirebaseAuth(config);
  await signOut(auth);
}

export function formatAuthErrorWithFallback(err: unknown): {
  message: string;
  standaloneUrl: string | null;
} {
  const standaloneUrl =
    !isNativeApp() && typeof window !== "undefined"
      ? (getCanonicalLocalhostUrl(window.location.href) ?? window.location.href)
      : null;
  const msg = err instanceof Error ? err.message : "Sign-in failed.";
  // User dismissed the Google account chooser: not an error worth surfacing.
  if (msg.includes("popup-closed-by-user") || msg.includes("cancelled-popup-request")) {
    return { message: "", standaloneUrl: null };
  }
  if (msg.includes("network-request-failed")) {
    return { message: "Network error. Check your connection and try again.", standaloneUrl: null };
  }
  const isPopupBlockedOrUnauthorized =
    msg.includes("popup-blocked") ||
    msg.includes("popup-closed") ||
    msg.includes("unauthorized-domain") ||
    msg.includes("operation-not-supported-in-this-environment") ||
    msg.includes("iframe");

  if (isPopupBlockedOrUnauthorized) {
    return {
      message: "Sign-in popup was blocked. Allow popups for this site or open it in your browser.",
      standaloneUrl,
    };
  }
  return { message: msg, standaloneUrl: null };
}
