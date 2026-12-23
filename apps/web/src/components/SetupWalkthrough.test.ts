import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SyncVerificationStatus } from "../lib/types.js";
import {
  isWalkthroughDismissed,
  markWalkthroughDismissed,
  nextWalkthroughStep,
  previousWalkthroughStep,
  shouldShowWalkthrough,
  WALKTHROUGH_STEPS,
  type WalkthroughStep,
  walkthroughDismissedKey,
} from "../lib/walkthrough.js";
import { watchSetupTip } from "../lib/watch-brands.js";
import { LeaguesView } from "./LeaguesView.js";
import { SettingsView, type SettingsViewProps } from "./SettingsView.js";
import { SetupWalkthrough, type SetupWalkthroughProps } from "./SetupWalkthrough.js";

function stripTags(html: string): string {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ")
    .trim();
}

const unverified: SyncVerificationStatus = {
  checkedAt: "2026-12-18T16:00:00.000Z",
  status: "not_connected",
  verified: false,
  activeSource: null,
  activeDeviceLabel: null,
  lastDeviceSyncAt: null,
  watchSnapshotCount: 0,
  watchWorkoutCount: 0,
  latestPull: null,
  methods: [],
  connectedProviders: [],
  verifiedTokenCount: 0,
  realSnapshotCount: 0,
  latestSnapshotDate: null,
  latestProvenance: null,
  verifiedAt: null,
};

function renderStep(step: WalkthroughStep, overrides: Partial<SetupWalkthroughProps> = {}): string {
  return renderToStaticMarkup(
    createElement(SetupWalkthrough, {
      platform: "ios",
      selectedBrand: "garmin",
      onSelectBrand: vi.fn(),
      syncStatus: unverified,
      onConnect: vi.fn(async () => undefined),
      onCheckDataPull: vi.fn(async () => undefined),
      onFinish: vi.fn(),
      initialStep: step,
      ...overrides,
    }),
  );
}

function memoryStore() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    map,
  };
}

describe("Setup walkthrough: steps", () => {
  it("has four steps in order: welcome, watch, connect, done", () => {
    expect(WALKTHROUGH_STEPS).toEqual(["welcome", "watch", "connect", "done"]);
    expect(nextWalkthroughStep("welcome")).toBe("watch");
    expect(nextWalkthroughStep("connect")).toBe("done");
    expect(nextWalkthroughStep("done")).toBe("done");
    expect(previousWalkthroughStep("watch")).toBe("welcome");
    expect(previousWalkthroughStep("welcome")).toBe("welcome");
  });

  it("every step shows Skip at the top, step dots, and one primary button", () => {
    for (const [i, step] of WALKTHROUGH_STEPS.entries()) {
      const html = renderStep(step);
      expect(html, step).toContain('data-testid="walkthrough-skip"');
      expect(stripTags(html), step).toContain("Skip");
      expect(html, step).toContain(`aria-label="Step ${i + 1} of 4"`);
      expect(html.match(/aria-current="step"/g), step).toHaveLength(1);
      expect(html.match(/walkthrough-primary/g), step).toHaveLength(1);
      expect(html, step).toContain('role="dialog"');
    }
  });

  it("welcome: one short line and Get started", () => {
    const text = stripTags(renderStep("welcome"));
    expect(text).toContain("Welcome to Scrimmage");
    expect(text).toContain("Get started");
    expect(text).not.toContain("STEP 2 OF 3");
  });

  it("watch: four big tiles as a radio group with the selection checked", () => {
    const html = renderStep("watch", { selectedBrand: "whoop" });
    const text = stripTags(html);
    expect(text).toContain("Which watch do you use?");
    expect(html.match(/class="walkthrough-tile[ "]/g)).toHaveLength(4);
    for (const brand of ["Apple Watch", "Garmin", "Pixel Watch", "WHOOP"]) {
      expect(text).toContain(brand);
    }
    expect(html).toContain('role="radiogroup"');
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
  });

  it("watch: Pixel Watch is Coming soon and not pickable on iPhone, pickable on Android", () => {
    const ios = renderStep("watch", { selectedBrand: "apple_watch", platform: "ios" });
    expect(ios.match(/is-coming-soon/g)).toHaveLength(1);
    expect(ios).toMatch(
      /disabled=""[^>]*>.*?Pixel Watch<\/span><span class="brand-coming-soon">Coming soon/,
    );
    const android = renderStep("watch", { selectedBrand: "garmin", platform: "android" });
    expect(android).not.toContain("Coming soon");
  });

  it("connect: one primary button for the phone's health hub plus a brand tip", () => {
    const ios = stripTags(renderStep("connect", { selectedBrand: "garmin", platform: "ios" }));
    expect(ios).toContain("Connect Apple Health");
    expect(ios).toContain("Turn on Apple Health sharing in Garmin Connect.");

    const android = stripTags(
      renderStep("connect", { selectedBrand: "pixel_watch", platform: "android" }),
    );
    expect(android).toContain("Connect Health Connect");
    expect(android).toContain(watchSetupTip("pixel_watch", "android"));
  });

  it("connect: once connected, Continue plus a data pull check", () => {
    const text = stripTags(
      renderStep("connect", {
        nativeWatchState: {
          connected: true,
          permissionDenied: false,
          availabilityReason: null,
          syncing: false,
        },
      }),
    );
    expect(text).toContain("Apple Health connected");
    expect(text).toContain("Check data pull");
    expect(text).toContain("Continue");
  });

  it("connect + done: verified data shows a green Data verified check", () => {
    const verified = {
      ...unverified,
      status: "verified",
      verified: true,
    } as SyncVerificationStatus;
    const connectHtml = renderStep("connect", { syncStatus: verified });
    expect(connectHtml).toContain("walkthrough-verified");
    expect(stripTags(connectHtml)).toContain("Data verified");
    expect(stripTags(connectHtml)).not.toContain("Check data pull");
    expect(renderStep("done", { syncStatus: verified })).toContain("walkthrough-verified");
    expect(renderStep("connect")).not.toContain("walkthrough-verified");
  });

  it("done: Go to Leagues", () => {
    const text = stripTags(renderStep("done"));
    expect(text).toContain("You're all set");
    expect(text).toContain("Go to Leagues");
    expect(text).toContain("Connect anytime in Settings.");
  });
});

describe("Setup walkthrough: who sees it and dismissal", () => {
  const base = {
    mode: "app" as const,
    signedIn: true,
    syncVerified: false,
    watchConnected: false,
    dismissed: false,
  };

  it("shows only to signed-in app users without a watch who have not dismissed it", () => {
    expect(shouldShowWalkthrough(base)).toBe(true);
    expect(shouldShowWalkthrough({ ...base, mode: "web-viewer" })).toBe(false);
    expect(shouldShowWalkthrough({ ...base, signedIn: false })).toBe(false);
    expect(shouldShowWalkthrough({ ...base, syncVerified: true })).toBe(false);
    expect(shouldShowWalkthrough({ ...base, syncVerified: null })).toBe(false);
    expect(shouldShowWalkthrough({ ...base, watchConnected: true })).toBe(false);
    expect(shouldShowWalkthrough({ ...base, dismissed: true })).toBe(false);
  });

  it("remembers skip per user in localStorage, keyed by uid", () => {
    const store = memoryStore();
    expect(walkthroughDismissedKey("u_1")).toBe("ff_setup_walkthrough_dismissed:u_1");
    expect(isWalkthroughDismissed("u_1", store)).toBe(false);
    markWalkthroughDismissed("u_1", "skipped", store);
    expect(store.map.get("ff_setup_walkthrough_dismissed:u_1")).toBe("skipped");
    expect(isWalkthroughDismissed("u_1", store)).toBe(true);
    expect(isWalkthroughDismissed("u_2", store)).toBe(false);
    markWalkthroughDismissed("u_2", "completed", store);
    expect(isWalkthroughDismissed("u_2", store)).toBe(true);
  });

  it("tolerates missing storage", () => {
    expect(isWalkthroughDismissed("u_1", null)).toBe(false);
    expect(() => markWalkthroughDismissed("u_1", "skipped", null)).not.toThrow();
  });
});

function renderSettings(overrides: Partial<SettingsViewProps> = {}): string {
  return renderToStaticMarkup(
    createElement(SettingsView, {
      displayName: "Neil",
      timezone: "America/Los_Angeles",
      syncStatus: unverified,
      selectedBrand: "garmin",
      onSelectBrand: vi.fn(),
      onConnectNativeWatch: vi.fn(async () => undefined),
      onOpenPrivacyModal: vi.fn(),
      onCheckDataPull: vi.fn(async () => undefined),
      onSignOut: vi.fn(),
      busy: false,
      isNativeOverride: true,
      platformOverride: "ios",
      ...overrides,
    }),
  );
}

function detailsOpenTag(html: string, ariaLabel: string): string {
  const i = html.indexOf(`aria-label="${ariaLabel}"`);
  const start = html.lastIndexOf("<details", i);
  return html.slice(start, html.indexOf(">", i) + 1);
}

describe("Settings → Watch and data finishes setup for anyone who skipped", () => {
  it("app: watch choice and Connect button, with sync results in the same card", () => {
    const html = renderSettings();
    const text = stripTags(html);
    expect(html.match(/watch-brand-card/g)?.length).toBeGreaterThanOrEqual(4);
    expect(text).toContain("Connect Apple Health");
    expect(text).toContain("Turn on Apple Health sharing in Garmin Connect.");
    expect(text).not.toContain("Check Data Pull");
  });

  it("opens Watch and data when arriving from the Connect-your-watch nudge", () => {
    const html = renderSettings({
      onSaveProfile: vi.fn(async () => ({ ok: true, lockedLeagueNames: [] })),
      openSection: "watch",
    });
    expect(detailsOpenTag(html, "Watch and data")).toContain("open");
    expect(detailsOpenTag(html, "Profile")).not.toContain("open");
  });

  it("web viewer: read-only sync status, no connect button, points to the app", () => {
    const html = renderSettings({
      isNativeOverride: false,
      platformOverride: "web",
    });
    const text = stripTags(html);
    expect(text).not.toContain("Connect Apple Health");
    expect(text).not.toContain("Connect Health Connect");
    expect(html).not.toContain("watch-brand-card");
    expect(text).toContain("Connect your watch in the app");
    expect(text).toContain("Active source");
    expect(text).toContain("Refresh");
  });
});

describe("Leagues list never shows sync data (app and web viewer)", () => {
  for (const readOnlyViewer of [false, true]) {
    it(readOnlyViewer ? "web viewer" : "app", () => {
      const html = renderToStaticMarkup(
        createElement(LeaguesView, {
          leagues: [],
          currentUserId: "u_you",
          onOpenLeague: vi.fn(),
          onCreateLeague: vi.fn(async () => true),
          onJoinByCode: vi.fn(async () => true),
          busy: false,
          readOnlyViewer,
        }),
      );
      const text = stripTags(html);
      expect(html).not.toContain("sync-strip");
      expect(text).not.toMatch(/Your Sync|NOT VERIFIED|Verify Sync/);
      expect(text).toContain("No leagues yet");
    });
  }
});

describe("App shell (source contract): walkthrough, no sync gate page, edge-to-edge", () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const appSource = read("../App.tsx");

  it("replaced the old Verify Data Sync gate with the skippable walkthrough", () => {
    expect(existsSync(new URL("./SyncOnboardingView.tsx", import.meta.url))).toBe(false);
    expect(appSource).not.toContain("SyncOnboardingView");
    expect(appSource).not.toContain("Verify Data Sync");
    expect(appSource).toContain("<SetupWalkthrough");
    expect(appSource).toContain("!isWebViewer");
    expect(appSource).not.toContain("Signed in as");
  });

  it("shows one compact header with the page title and no stacked brand subtitle", () => {
    expect(appSource).toContain('className="page-title"');
    expect(appSource).not.toContain("brand-sub");
    expect(appSource).not.toContain("APP PREVIEW · SAMPLE DATA");
    expect(appSource).toContain("Connect your watch to start scoring");
  });

  it("fills the viewport with the themed background and pads for safe areas", () => {
    const html = read("../../index.html");
    expect(html).toContain("viewport-fit=cover");
    const modern = read("../modern.css");
    expect(modern).toMatch(/html\s*\{[^}]*background-color:\s*var\(--bg-canvas\)/);
    expect(modern).toMatch(/overscroll-behavior:\s*none/);
    expect(modern).toContain("env(safe-area-inset-top");
    expect(modern).toContain("env(safe-area-inset-bottom");
    expect(read("../main.tsx")).toContain('import "./modern.css";');
    const cap = read("../../../mobile/capacitor.config.ts");
    expect(cap).toContain('contentInset: "never"');
    expect(cap).toContain('backgroundColor: "#edeff2"');
  });
});

describe("WHOOP step source tip", () => {
  it("says WHOOP's own steps count on iPhone and phone steps count on Android", () => {
    expect(watchSetupTip("whoop", "ios")).toContain("keep Steps on");
    expect(watchSetupTip("whoop", "android")).toContain(
      "the steps your phone counts are what score",
    );
  });
});
