import { type FirebaseApp, getApps, initializeApp } from "firebase/app";
import {
  type Auth,
  GoogleAuthProvider,
  getAuth,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from "firebase/auth";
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
  cachedAuth = getAuth(cachedApp);
  return cachedAuth;
}

export async function consumeGoogleRedirectResult(
  config: PublicFirebaseConfig,
): Promise<AuthSession | null> {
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

export async function signInWithGooglePopup(config: PublicFirebaseConfig): Promise<AuthSession> {
  const session = await signInWithGoogle(config);
  if (!session) {
    throw new Error("Redirecting for Google Sign-In.");
  }
  return session;
}

export async function signOutGoogle(config: PublicFirebaseConfig): Promise<void> {
  const auth = getFirebaseAuth(config);
  await signOut(auth);
}

export function formatAuthErrorWithFallback(err: unknown): {
  message: string;
  standaloneUrl: string | null;
} {
  const standaloneUrl =
    typeof window !== "undefined"
      ? (getCanonicalLocalhostUrl(window.location.href) ?? window.location.href)
      : null;
  const msg = err instanceof Error ? err.message : "Google Sign-In failed.";
  const isPopupBlockedOrUnauthorized =
    msg.includes("popup-blocked") ||
    msg.includes("popup-closed") ||
    msg.includes("unauthorized-domain") ||
    msg.includes("operation-not-supported-in-this-environment") ||
    msg.includes("iframe");

  if (isPopupBlockedOrUnauthorized) {
    return {
      message: "Sign-in popup was blocked or the domain is not authorized yet.",
      standaloneUrl,
    };
  }
  return { message: msg, standaloneUrl: null };
}
