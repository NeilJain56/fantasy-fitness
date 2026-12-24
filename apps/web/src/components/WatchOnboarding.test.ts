import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { fixtureDetail } from "../lib/test-league-fixture.js";
import type { SyncVerificationStatus } from "../lib/types.js";
import { LeagueManagePanel } from "./LeagueManagePanel.js";
import { LeaguesView } from "./LeaguesView.js";
import { LoginView } from "./LoginView.js";
import { SettingsView } from "./SettingsView.js";
import { WatchConnectPanel } from "./WatchConnectPanel.js";
import { WatchSyncDetails } from "./WatchSyncDetails.js";

const BANNED_COPY = [
  "Fitbit",
  "Strava",
  "CSV",
  "Studio Check-In",
  "Manual Day Entry",
  "CHOOSE A DOOR",
] as const;

function stripTags(html: string): string {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&rarr;", "→")
    .replace(/\s+/g, " ")
    .trim();
}

const verifiedWhoopStatus: SyncVerificationStatus = {
  checkedAt: "2026-12-18T16:00:00.000Z",
  status: "verified",
  verified: true,
  activeSource: "apple_healthkit",
  activeDeviceLabel: "iOS HealthKit Watch Sync",
  lastDeviceSyncAt: "2026-12-18T15:59:00.000Z",
  watchSnapshotCount: 5,
  watchWorkoutCount: 3,
  latestPull: {
    localDate: "2026-12-18",
    source: "apple_healthkit",
    steps: 0,
    sleepMinutes: 460,
    zone2Minutes: 28,
    activeMinutes: 45,
    workoutCount: 1,
    restingHr: 51,
    vo2Max: null,
  },
  methods: ["watch_token", "snapshot"],
  connectedProviders: [],
  verifiedTokenCount: 1,
  realSnapshotCount: 5,
  latestSnapshotDate: "2026-12-18",
  latestProvenance: "watch",
  verifiedAt: "2026-12-18T15:59:00.000Z",
};

const tokenOnlyNoDataStatus: SyncVerificationStatus = {
  checkedAt: "2026-12-18T16:00:00.000Z",
  status: "token_only_no_data",
  verified: false,
  activeSource: null,
  activeDeviceLabel: "Android Health Connect Watch Sync",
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

describe("4-watch onboarding, WatchSyncDetails & Web Scoreboard SSR contracts", () => {
  it("renders all 4 supported wearables and zero banned legacy copy in WatchConnectPanel", () => {
    const html = renderToStaticMarkup(
      createElement(WatchConnectPanel, {
        timezone: "America/Los_Angeles",
        selectedBrand: "pixel_watch",
        onSelectBrand: vi.fn(),
        isNativeOverride: true,
        platformOverride: "android",
      }),
    );
    const text = stripTags(html);

    for (const brand of ["Apple Watch", "Garmin", "Pixel Watch", "WHOOP"]) {
      expect(text).toContain(brand);
    }
    expect(text).toContain("Turn on Health Connect sync in the Pixel Watch app.");
    expect(text).not.toContain("Coming soon");

    const iosHtml = renderToStaticMarkup(
      createElement(WatchConnectPanel, {
        timezone: "America/Los_Angeles",
        selectedBrand: "apple_watch",
        onSelectBrand: vi.fn(),
        isNativeOverride: true,
        platformOverride: "ios",
      }),
    );
    expect(iosHtml).not.toContain("is-coming-soon");
    expect(stripTags(iosHtml)).not.toContain("Pixel Watch");
    expect(stripTags(iosHtml)).not.toContain("Health Connect");
    for (const banned of BANNED_COPY) {
      expect(text.toLowerCase()).not.toContain(banned.toLowerCase());
    }
  });

  it("renders the verified latest day including WHOOP 0-step day and optional resting HR", () => {
    const html = renderToStaticMarkup(
      createElement(WatchSyncDetails, {
        timezone: "America/Los_Angeles",
        selectedBrand: "whoop",
        syncStatus: verifiedWhoopStatus,
      }),
    );
    const text = stripTags(html);

    expect(text).toContain("DATA COMING IN");
    expect(text).not.toContain("Check Data Pull");
    expect(text).toContain("Steps 0");
    expect(text).toContain("Resting HR");
    expect(text).toContain("51 bpm");
    expect(text).toContain("7h 40m");
    for (const banned of BANNED_COPY) {
      expect(text.toLowerCase()).not.toContain(banned.toLowerCase());
    }
  });

  it("renders 0 RECORDS FOUND troubleshooting tailored to the selected watch", () => {
    const html = renderToStaticMarkup(
      createElement(WatchSyncDetails, {
        timezone: "America/Los_Angeles",
        selectedBrand: "garmin",
        syncStatus: tokenOnlyNoDataStatus,
        lastPullNoData: true,
      }),
    );
    const text = stripTags(html);

    expect(text).toContain("0 RECORDS FOUND");
    expect(text).toContain("Garmin Connect");
    expect(text).toContain("Connected Apps");
  });

  it("renders Web LoginView with WEB SCOREBOARD badge, Copy Invite Code, and MobileAppCallout", () => {
    const webHtml = renderToStaticMarkup(
      createElement(LoginView, {
        busy: false,
        bannerError: null,
        authFallbackUrl: null,
        bannerSuccess: null,
        pendingJoinCode: "ff_inv_web123",
        invitePreview: {
          valid: true,
          status: "VALID",
          leagueName: "Morning Crew",
        },
        invitePreviewLoading: false,
        mobileApps: { iosAppUrl: null, androidAppUrl: null },
        onDismissPendingInvite: vi.fn(),
        onSignInGoogle: vi.fn(),
        onSignInApple: vi.fn(),
        onOpenPrivacyModal: vi.fn(),
        isNativeOverride: false,
        platformOverride: "web",
      }),
    );
    const webText = stripTags(webHtml);
    expect(webText).toContain("WEB SCOREBOARD");
    expect(webText).toContain("ff_inv_web123");
    expect(webText).toContain("Copy Invite Code");
    expect(webText).toContain("New to Scrimmage? Get the mobile app");
    expect(webText).toContain("Mobile beta links are shared with your league invite.");

    const nativeHtml = renderToStaticMarkup(
      createElement(LoginView, {
        busy: false,
        bannerError: null,
        authFallbackUrl: null,
        bannerSuccess: null,
        pendingJoinCode: null,
        invitePreview: null,
        invitePreviewLoading: false,
        onDismissPendingInvite: vi.fn(),
        onSignInGoogle: vi.fn(),
        onSignInApple: vi.fn(),
        onOpenPrivacyModal: vi.fn(),
        isNativeOverride: true,
        platformOverride: "ios",
      }),
    );
    expect(stripTags(nativeHtml)).not.toContain("WEB SCOREBOARD");
    expect(stripTags(nativeHtml)).toContain("Continue with Apple");
    // Relative legal links open nothing inside the native app, so they must be absolute.
    expect(nativeHtml).toContain('href="https://playscrimmage.com/privacy"');
    expect(nativeHtml).toContain('href="https://playscrimmage.com/terms"');
    expect(nativeHtml).not.toMatch(/href="\/(privacy|terms)"/);
  });

  it("renders native SettingsView with WatchConnectPanel and web SettingsView as read-only Mobile App Watch Connection", () => {
    const nativeHtml = renderToStaticMarkup(
      createElement(SettingsView, {
        displayName: "Neil",
        timezone: "America/Los_Angeles",
        syncStatus: verifiedWhoopStatus,
        selectedBrand: "whoop",
        onSelectBrand: vi.fn(),
        onOpenPrivacyModal: vi.fn(),
        onCheckDataPull: vi.fn(async () => undefined),
        onSignOut: vi.fn(),
        busy: false,
        isNativeOverride: true,
        platformOverride: "ios",
      }),
    );
    expect(nativeHtml).toContain("watch-brand-card");
    expect(stripTags(nativeHtml)).toContain("Your watch");
    expect(stripTags(nativeHtml)).not.toContain("Check Data Pull");
    expect(stripTags(nativeHtml)).toContain("DATA COMING IN");

    const webHtml = renderToStaticMarkup(
      createElement(SettingsView, {
        displayName: "Neil",
        timezone: "America/Los_Angeles",
        syncStatus: verifiedWhoopStatus,
        selectedBrand: "whoop",
        onSelectBrand: vi.fn(),
        onOpenPrivacyModal: vi.fn(),
        onCheckDataPull: vi.fn(async () => undefined),
        onSignOut: vi.fn(),
        busy: false,
        isNativeOverride: false,
        platformOverride: "web",
      }),
    );
    const webText = stripTags(webHtml);
    expect(webHtml).not.toContain("watch-brand-card");
    expect(webText).toContain("Connect your watch in the app");
    expect(webText).toContain("Apple Health (iOS)");
    expect(webText).not.toContain("Check Data Pull");
    expect(webText).toContain("Refresh");
    expect(webText).toContain("DATA COMING IN");
    expect(webText).toContain("Privacy & Data Control");
  });

  it("gates mutations in the read-only web viewer LeaguesView and league info panel", () => {
    const detail = fixtureDetail;
    const leaguesHtml = renderToStaticMarkup(
      createElement(LeaguesView, {
        leagues: [detail.league],
        currentUserId: "u_you",
        onOpenLeague: vi.fn(),
        onCreateLeague: vi.fn(async () => true),
        onJoinByCode: vi.fn(async () => true),
        busy: false,
        readOnlyViewer: true,
        mobileApps: { iosAppUrl: null, androidAppUrl: null },
      }),
    );
    const leaguesText = stripTags(leaguesHtml);
    expect(leaguesText).toContain("Create or join in the app");
    expect(leaguesHtml).not.toContain('id="new-lg-name"');
    expect(leaguesHtml).not.toContain('id="join-invite-code"');

    const infoHtml = renderToStaticMarkup(
      createElement(LeagueManagePanel, {
        detail: {
          ...detail,
          league: { ...detail.league, commissionerUid: "u_you" },
        },
        shareInvite: null,
        currentUserId: "u_you",
        variant: "manage",
        onResetInvite: vi.fn(async () => undefined),
        onPublishRuleset: vi.fn(async () => undefined),
        onUpdateLeagueSettings: vi.fn(async () => true),
        onDropMember: vi.fn(async () => true),
        onLockSchedule: vi.fn(async () => undefined),
        onLeaveLeague: vi.fn(async () => true),
        onDeleteLeague: vi.fn(async () => true),
        busy: false,
        readOnlyViewer: true,
      }),
    );
    const infoText = stripTags(infoHtml);
    // Even a commissioner on the web viewer only gets the read-only League Info module.
    expect(infoText).toContain("League Info");
    expect(infoText).toContain("Scoring rules");
    expect(infoText).toContain("League Roster");
    expect(infoText).not.toContain("Manage League");
    expect(infoHtml).not.toContain('id="inv-uses"');
    expect(infoText).not.toContain("Delete League");
  });

  it("renders store compliance controls (Delete Account, Support links) and no mute list", () => {
    const settingsHtml = renderToStaticMarkup(
      createElement(SettingsView, {
        displayName: "Neil",
        timezone: "America/Los_Angeles",
        syncStatus: verifiedWhoopStatus,
        selectedBrand: "whoop",
        onSelectBrand: vi.fn(),
        onOpenPrivacyModal: vi.fn(),
        onCheckDataPull: vi.fn(async () => undefined),
        onSignOut: vi.fn(),
        onDeleteAccount: vi.fn(async () => true),
        busy: false,
        isNativeOverride: true,
        platformOverride: "ios",
      }),
    );
    const settingsText = stripTags(settingsHtml);
    expect(settingsText).not.toContain("Muted Managers");
    expect(settingsText).not.toContain("Unmute");
    expect(settingsText).toContain("Delete Account");
    expect(settingsHtml).toContain("https://playscrimmage.com/support");
    expect(settingsHtml).toContain("https://playscrimmage.com/privacy");
    expect(settingsHtml).toContain("https://playscrimmage.com/terms");

    const emptySettingsHtml = renderToStaticMarkup(
      createElement(SettingsView, {
        displayName: "Neil",
        timezone: "America/Los_Angeles",
        syncStatus: verifiedWhoopStatus,
        selectedBrand: "whoop",
        onSelectBrand: vi.fn(),
        onOpenPrivacyModal: vi.fn(),
        onCheckDataPull: vi.fn(async () => undefined),
        onSignOut: vi.fn(),
        busy: false,
        isNativeOverride: true,
        platformOverride: "ios",
      }),
    );
    expect(stripTags(emptySettingsHtml)).not.toContain("Muted Managers");
    expect(stripTags(emptySettingsHtml)).not.toContain("Delete Account");
  });
});
