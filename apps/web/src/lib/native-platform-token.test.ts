import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  prefs: new Map<string, string>(),
  secure: new Map<string, string>(),
  secureAvailable: true,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => "ios", isNativePlatform: () => true },
  registerPlugin: () => ({}),
}));

vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: state.prefs.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => {
      state.prefs.set(key, value);
    },
    remove: async ({ key }: { key: string }) => {
      state.prefs.delete(key);
    },
  },
}));

vi.mock("./background-sync", () => {
  const UNAVAILABLE = Symbol("unavailable");
  return {
    UNAVAILABLE,
    disableBackgroundHealthSync: async () => {},
    getSecureValue: async (key: string) =>
      state.secureAvailable ? (state.secure.get(key) ?? null) : UNAVAILABLE,
    setSecureValue: async (key: string, value: string) => {
      if (!state.secureAvailable) return false;
      state.secure.set(key, value);
      return true;
    },
    removeSecureValue: async (key: string) => {
      state.secure.delete(key);
    },
  };
});

import { clearStoredSyncToken, getStoredSyncToken, saveStoredSyncToken } from "./native-platform";

const TOKEN_KEY = "ff_native_sync_token_v1";

describe("sync token storage", () => {
  beforeEach(() => {
    state.prefs.clear();
    state.secure.clear();
    state.secureAvailable = true;
  });

  it("keeps the token in secure storage, never in Preferences, scoped to its owner", async () => {
    await saveStoredSyncToken(" ff_sync_abc ", "uid_1");
    expect(state.secure.get(TOKEN_KEY)).toBe("ff_sync_abc");
    expect(state.prefs.has(TOKEN_KEY)).toBe(false);
    expect(await getStoredSyncToken("uid_1")).toBe("ff_sync_abc");
    expect(await getStoredSyncToken("uid_2")).toBeNull();
  });

  it("moves a token left in Preferences by an older build into secure storage", async () => {
    state.prefs.set(TOKEN_KEY, "ff_sync_legacy");
    state.prefs.set("ff_native_sync_uid_v1", "uid_1");
    expect(await getStoredSyncToken("uid_1")).toBe("ff_sync_legacy");
    expect(state.secure.get(TOKEN_KEY)).toBe("ff_sync_legacy");
    expect(state.prefs.has(TOKEN_KEY)).toBe(false);
  });

  it("falls back to Preferences on builds without secure storage", async () => {
    state.secureAvailable = false;
    await saveStoredSyncToken("ff_sync_old_build", "uid_1");
    expect(state.prefs.get(TOKEN_KEY)).toBe("ff_sync_old_build");
    expect(await getStoredSyncToken("uid_1")).toBe("ff_sync_old_build");
  });

  it("clears both locations", async () => {
    state.secure.set(TOKEN_KEY, "a");
    state.prefs.set(TOKEN_KEY, "b");
    await clearStoredSyncToken();
    expect(state.secure.size).toBe(0);
    expect(state.prefs.has(TOKEN_KEY)).toBe(false);
  });
});
