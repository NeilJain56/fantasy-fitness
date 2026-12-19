import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { getDemoLeagueDetail, getDemoMessages, loadDemoState } from "../lib/demo-engine.js";
import type { SyncVerificationStatus } from "../lib/types.js";
import { DataPullCheckCard } from "./DataPullCheckCard.js";
import { LeagueChatCard } from "./LeagueChatCard.js";
import { LeaguesView } from "./LeaguesView.js";
import { LoginView } from "./LoginView.js";
import { SettingsView } from "./SettingsView.js";
import { SyncOnboardingView } from "./SyncOnboardingView.js";
import { WatchConnectPanel } from "./WatchConnectPanel.js";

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

describe("4-watch onboarding, DataPullCheckCard & Web Scoreboard SSR contracts", () => {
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
    expect(text).toContain("Pixel Watch companion app → Health Connect");
    for (const banned of BANNED_COPY) {
      expect(text.toLowerCase()).not.toContain(banned.toLowerCase());
    }
  });

  it("renders DATA PULL VERIFIED receipt including WHOOP 0-step day and optional resting HR", () => {
    const html = renderToStaticMarkup(
      createElement(DataPullCheckCard, {
        timezone: "America/Los_Angeles",
        selectedBrand: "whoop",
        syncStatus: verifiedWhoopStatus,
        onCheckDataPull: vi.fn(async () => undefined),
        showContinueBar: true,
        pendingJoinCode: "ff_inv_demo123",
        onContinue: vi.fn(),
      }),
    );
    const text = stripTags(html);

    expect(text).toContain("DATA PULL VERIFIED");
    expect(text).toContain("Check Data Pull");
    expect(text).toContain("Steps 0");
    expect(text).toContain("5 watch day(s)");
    expect(text).toContain("3 watch workout(s) synced");
    expect(text).toContain("Resting HR");
    expect(text).toContain("51 bpm");
    expect(text).toContain("7h 40m");
    expect(text).toContain("Continue to League Invite");
    for (const banned of BANNED_COPY) {
      expect(text.toLowerCase()).not.toContain(banned.toLowerCase());
    }
  });

  it("renders 0 RECORDS FOUND troubleshooting tailored to the selected watch", () => {
    const html = renderToStaticMarkup(
      createElement(DataPullCheckCard, {
        timezone: "America/Los_Angeles",
        selectedBrand: "garmin",
        syncStatus: tokenOnlyNoDataStatus,
        lastPullNoData: true,
        onCheckDataPull: vi.fn(async () => undefined),
      }),
    );
    const text = stripTags(html);

    expect(text).toContain("0 RECORDS FOUND");
    expect(text).toContain("Garmin Connect");
    expect(text).toContain("Connected Apps");
    expect(text).toContain("Check Data Pull");
  });

  it("renders web SyncOnboardingView as mobile app handoff (with store links, Copy Invite Code, and Check Data Pull) without interactive watch buttons", () => {
    const html = renderToStaticMarkup(
      createElement(SyncOnboardingView, {
        displayName: "Neil",
        timezone: "America/Los_Angeles",
        syncStatus: tokenOnlyNoDataStatus,
        selectedBrand: "apple_watch",
        onSelectBrand: vi.fn(),
        pendingJoinCode: "ff_inv_abc999",
        invitePreview: {
          valid: true,
          status: "VALID",
          leagueName: "Iron Crew",
        },
        mobileApps: {
          iosAppUrl: "https://apps.apple.com/app/id1234567890",
          androidAppUrl: "https://play.google.com/store/apps/details?id=club.fantasyfitness.app",
        },
        onOpenPrivacyModal: vi.fn(),
        onCheckDataPull: vi.fn(async () => undefined),
        busy: false,
        isNativeOverride: false,
        platformOverride: "web",
      }),
    );
    const text = stripTags(html);

    expect(text).toContain("Finish Setup in the Mobile App");
    expect(text).toContain("WEB VIEWER");
    expect(text).toContain("ff_inv_abc999");
    expect(text).toContain("Copy Invite Code");
    expect(text).toContain("Iron Crew");
    expect(text).toContain("Download on the App Store");
    expect(text).toContain("Get it on Google Play");
    expect(text).toContain("Already Set Up on Your Phone?");
    expect(text).toContain("Check Data Pull");
    expect(text).toContain("Privacy & Data Control");
    expect(html).not.toContain("watch-brand-card");
    for (const brand of ["Apple Watch", "Garmin", "Pixel Watch", "WHOOP"]) {
      expect(text).toContain(brand);
    }
    for (const banned of BANNED_COPY) {
      expect(text.toLowerCase()).not.toContain(banned.toLowerCase());
    }
  });

  it("renders native SyncOnboardingView with 2x2 watch picker and DataPullCheckCard", () => {
    const html = renderToStaticMarkup(
      createElement(SyncOnboardingView, {
        displayName: "Neil",
        timezone: "America/Los_Angeles",
        syncStatus: tokenOnlyNoDataStatus,
        selectedBrand: "apple_watch",
        onSelectBrand: vi.fn(),
        pendingJoinCode: null,
        invitePreview: null,
        onOpenPrivacyModal: vi.fn(),
        onCheckDataPull: vi.fn(async () => undefined),
        busy: false,
        isNativeOverride: true,
        platformOverride: "ios",
      }),
    );
    expect(html).toContain("watch-brand-card");
    expect(stripTags(html)).toContain("Step 2 of 3");
    expect(stripTags(html)).toContain("Check Data Pull");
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
    expect(webText).toContain("New to Fantasy Fitness? Get the mobile app");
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
    expect(stripTags(nativeHtml)).toContain("Manage Watch Connection");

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
    expect(webText).toContain("Mobile App Watch Connection");
    expect(webText).toContain("Apple Health (iOS)");
    expect(webText).toContain("Check Data Pull");
    expect(webText).toContain("Privacy & Data Control");
  });

  it("gates mutations in read-only LeaguesView and LeagueChatCard on web viewer mode", () => {
    const demoState = loadDemoState();
    const detail = getDemoLeagueDetail(demoState);
    const leaguesHtml = renderToStaticMarkup(
      createElement(LeaguesView, {
        leagues: [detail.league],
        activeLeagueId: detail.league.leagueId,
        detail,
        hasActiveLeague: true,
        syncVerified: true,
        invites: [],
        freshInviteCode: null,
        currentUserId: "u_you",
        isDemoSession: false,
        onSelectLeague: vi.fn(),
        onCreateLeague: vi.fn(async () => true),
        onJoinByCode: vi.fn(async () => true),
        onMintInvite: vi.fn(async () => undefined),
        onRevokeInvite: vi.fn(async () => undefined),
        onPublishRuleset: vi.fn(async () => undefined),
        onUpdateMyTeamName: vi.fn(async () => true),
        onUpdateMemberPrefs: vi.fn(async () => true),
        onUpdateLeagueSettings: vi.fn(async () => true),
        onDropMember: vi.fn(async () => true),
        onLockSchedule: vi.fn(async () => undefined),
        onLeaveLeague: vi.fn(async () => true),
        onDeleteLeague: vi.fn(async () => true),
        onRequireSignIn: vi.fn(),
        busy: false,
        readOnlyViewer: true,
        mobileApps: { iosAppUrl: null, androidAppUrl: null },
      }),
    );
    const leaguesText = stripTags(leaguesHtml);
    expect(leaguesText).toContain("Create or Join Leagues in the Mobile App");
    expect(leaguesText).toContain("Scoring Ruleset Versions");
    expect(leaguesText).toContain("League Roster");
    expect(leaguesHtml).not.toContain('id="new-lg-name"');
    expect(leaguesHtml).not.toContain('id="join-invite-code"');

    const chatHtml = renderToStaticMarkup(
      createElement(LeagueChatCard, {
        messages: getDemoMessages(demoState),
        selectedWeek: 3,
        timeZone: detail.league.timezone,
        currentUserId: "u_you",
        isCommissioner: true,
        loading: false,
        busy: false,
        weekFilter: "all",
        onChangeWeekFilter: vi.fn(),
        onRefresh: vi.fn(),
        onPostMessage: vi.fn(async () => true),
        onToggleReaction: vi.fn(async () => undefined),
        onDeleteMessage: vi.fn(async () => undefined),
        readOnlyViewer: true,
      }),
    );
    const chatText = stripTags(chatHtml);
    expect(chatText).toContain("READ-ONLY ON WEB");
    expect(chatText).toContain("Read-only on web");
    expect(chatHtml).not.toContain('id="locker-room-input"');
    expect(chatHtml).not.toContain("chat-delete-btn");
  });

  it("renders store compliance controls (Delete Account, Muted Managers, Support links, and chat Report/Mute)", () => {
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
        blockedUsers: [
          {
            blockedUid: "uid_spam",
            displayName: "Noisy Manager",
            blockedAt: "2026-10-12T00:00:00.000Z",
          },
        ],
        onUnmuteUser: vi.fn(async () => undefined),
        onDeleteAccount: vi.fn(async () => true),
        busy: false,
        isNativeOverride: true,
        platformOverride: "ios",
      }),
    );
    const settingsText = stripTags(settingsHtml);
    expect(settingsText).toContain("Muted Managers");
    expect(settingsText).toContain("Noisy Manager");
    expect(settingsText).toContain("Unmute");
    expect(settingsText).toContain("Delete Account");
    expect(settingsHtml).toContain("https://fantasyfitness.club/support");
    expect(settingsHtml).toContain("https://fantasyfitness.club/privacy");
    expect(settingsHtml).toContain("https://fantasyfitness.club/terms");

    const demoState = loadDemoState();
    const detail = getDemoLeagueDetail(demoState);
    const activeChatHtml = renderToStaticMarkup(
      createElement(LeagueChatCard, {
        messages: getDemoMessages(demoState),
        selectedWeek: 3,
        timeZone: detail.league.timezone,
        currentUserId: "u_you",
        isCommissioner: false,
        loading: false,
        busy: false,
        weekFilter: "all",
        onChangeWeekFilter: vi.fn(),
        onRefresh: vi.fn(),
        onPostMessage: vi.fn(async () => true),
        onToggleReaction: vi.fn(async () => undefined),
        onDeleteMessage: vi.fn(async () => undefined),
        onReportMessage: vi.fn(async () => true),
        onMuteAuthor: vi.fn(async () => undefined),
      }),
    );
    expect(activeChatHtml).toContain("Report message");
    expect(activeChatHtml).toContain("Mute ");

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
        blockedUsers: [],
        busy: false,
        isNativeOverride: true,
        platformOverride: "ios",
      }),
    );
    expect(stripTags(emptySettingsHtml)).not.toContain("Muted Managers");
    expect(stripTags(emptySettingsHtml)).not.toContain("Delete Account");

    const readonlyChatHtml = renderToStaticMarkup(
      createElement(LeagueChatCard, {
        messages: getDemoMessages(demoState),
        selectedWeek: 3,
        timeZone: detail.league.timezone,
        currentUserId: "u_you",
        isCommissioner: false,
        loading: false,
        busy: false,
        weekFilter: "all",
        onChangeWeekFilter: vi.fn(),
        onRefresh: vi.fn(),
        onPostMessage: vi.fn(async () => true),
        onToggleReaction: vi.fn(async () => undefined),
        onDeleteMessage: vi.fn(async () => undefined),
        onReportMessage: vi.fn(async () => true),
        onMuteAuthor: vi.fn(async () => undefined),
        readOnlyViewer: true,
      }),
    );
    expect(readonlyChatHtml).not.toContain("Report message");
    expect(readonlyChatHtml).not.toContain("Mute ");
  });
});
