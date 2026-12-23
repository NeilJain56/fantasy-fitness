import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  platform: "ios" as "ios" | "android" | "web",
  providerIds: ["apple.com"] as string[],
  signInWithApple: vi.fn(),
  revokeAccessToken: vi.fn(async (_auth: unknown, _code: string) => undefined),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => state.platform !== "web",
    getPlatform: () => state.platform,
  },
}));

vi.mock("@capacitor-firebase/authentication", () => ({
  FirebaseAuthentication: { signInWithApple: state.signInWithApple },
}));

vi.mock("firebase/app", () => ({
  getApps: () => [],
  initializeApp: () => ({ name: "proj" }),
}));

vi.mock("firebase/auth", () => {
  const auth = {
    get currentUser() {
      return { providerData: state.providerIds.map((providerId) => ({ providerId })) };
    },
  };
  return {
    getAuth: () => auth,
    initializeAuth: () => auth,
    indexedDBLocalPersistence: {},
    GoogleAuthProvider: class {},
    OAuthProvider: class {},
    getRedirectResult: vi.fn(),
    signInWithCredential: vi.fn(),
    signInWithPopup: vi.fn(),
    signInWithRedirect: vi.fn(),
    signOut: vi.fn(),
    revokeAccessToken: state.revokeAccessToken,
  };
});

const { isAppleSignInCancelled, revokeAppleSignInBeforeDeletion } = await import("./firebase.js");

const config = {
  apiKey: "k",
  authDomain: "proj.firebaseapp.com",
  projectId: "proj",
  appId: "app",
  firestoreDatabaseId: "(default)",
};

describe("Sign in with Apple revocation before account deletion", () => {
  beforeEach(() => {
    state.platform = "ios";
    state.providerIds = ["apple.com"];
    state.signInWithApple.mockReset();
    state.revokeAccessToken.mockClear();
  });

  it("re-authorizes with Apple (without signing in again) and revokes the fresh code", async () => {
    state.signInWithApple.mockResolvedValue({ credential: { authorizationCode: "code-123" } });
    await expect(revokeAppleSignInBeforeDeletion(config)).resolves.toBe("revoked");
    expect(state.signInWithApple).toHaveBeenCalledWith({ skipNativeAuth: true });
    expect(state.revokeAccessToken).toHaveBeenCalledWith(expect.anything(), "code-123");
  });

  it("does nothing for Google accounts", async () => {
    state.providerIds = ["google.com"];
    await expect(revokeAppleSignInBeforeDeletion(config)).resolves.toBe("not-apple");
    expect(state.signInWithApple).not.toHaveBeenCalled();
  });

  it("reports a closed Apple sheet as cancelled so deletion stops", async () => {
    state.signInWithApple.mockRejectedValue(
      Object.assign(new Error("The user canceled the sign-in flow."), { code: "SIGN_IN_CANCELED" }),
    );
    await expect(revokeAppleSignInBeforeDeletion(config)).resolves.toBe("cancelled");
    expect(state.revokeAccessToken).not.toHaveBeenCalled();
  });

  it("reports failures (no code, revoke error, not on iOS) without throwing", async () => {
    state.signInWithApple.mockResolvedValue({ credential: {} });
    await expect(revokeAppleSignInBeforeDeletion(config)).resolves.toBe("failed");
    state.signInWithApple.mockResolvedValue({ credential: { authorizationCode: "c" } });
    state.revokeAccessToken.mockRejectedValueOnce(new Error("auth/invalid-credential"));
    await expect(revokeAppleSignInBeforeDeletion(config)).resolves.toBe("failed");
    expect(isAppleSignInCancelled(new Error("network"))).toBe(false);
  });
});
