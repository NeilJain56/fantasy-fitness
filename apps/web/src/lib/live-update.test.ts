import { beforeEach, describe, expect, it, vi } from "vitest";

const core = vi.hoisted(() => ({
  native: false,
  available: false,
  notifyAppReady: vi.fn(async () => ({})),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => core.native,
    isPluginAvailable: (name: string) => core.available && name === "CapacitorUpdater",
  },
  registerPlugin: () => ({ notifyAppReady: core.notifyAppReady }),
}));

const { markAppReady } = await import("./live-update.js");

describe("markAppReady", () => {
  beforeEach(() => {
    core.notifyAppReady.mockClear();
    core.notifyAppReady.mockImplementation(async () => ({}));
  });

  it("does nothing in a browser", async () => {
    core.native = false;
    core.available = true;
    expect(await markAppReady()).toBe(false);
    expect(core.notifyAppReady).not.toHaveBeenCalled();
  });

  it("does nothing in an app build without the updater (1.0.0)", async () => {
    core.native = true;
    core.available = false;
    expect(await markAppReady()).toBe(false);
    expect(core.notifyAppReady).not.toHaveBeenCalled();
  });

  it("tells the updater the bundle started, and never throws", async () => {
    core.native = true;
    core.available = true;
    expect(await markAppReady()).toBe(true);
    expect(core.notifyAppReady).toHaveBeenCalledTimes(1);
    core.notifyAppReady.mockRejectedValueOnce(new Error("bridge gone"));
    expect(await markAppReady()).toBe(false);
  });
});
