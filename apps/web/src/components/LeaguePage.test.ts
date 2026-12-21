import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  DEMO_USER_ID,
  getDemoLeagueDetail,
  getDemoMatchups,
  getDemoStandings,
  loadDemoState,
} from "../lib/demo-engine.js";
import type { PersonalSnapshotEntry, SyncVerificationStatus } from "../lib/types.js";
import { AllyPickView, type AllyPickViewProps } from "./AllyPickView.js";
import {
  EDGE_SWIPE_START_PX,
  isBackSwipe,
  LeagueDetailView,
  type LeagueDetailViewProps,
} from "./LeagueDetailView.js";
import { MatchupView, type MatchupViewProps } from "./MatchupView.js";
import { SettingsView, type SettingsViewProps } from "./SettingsView.js";

function stripTags(html: string): string {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ")
    .trim();
}

const state = loadDemoState();
const detail = getDemoLeagueDetail(state);
const week = Math.max(1, detail.currentWeekNumber);
const matchups = getDemoMatchups(state, week);
const standings = getDemoStandings(state, false);

function renderPage(overrides: Partial<LeagueDetailViewProps> = {}): string {
  return renderToStaticMarkup(
    createElement(
      LeagueDetailView,
      {
        leagueName: "Office Iron League",
        role: "manager",
        showManage: false,
        activeSubTab: "matchup",
        onSelectSubTab: vi.fn(),
        onBack: vi.fn(),
        ...overrides,
      },
      createElement("p", null, "PANEL CONTENT"),
    ),
  );
}

function renderMatchup(overrides: Partial<MatchupViewProps> = {}): string {
  return renderToStaticMarkup(
    createElement(MatchupView, {
      detail,
      matchupsData: matchups,
      standingsData: standings,
      selectedWeek: week,
      onSelectWeek: vi.fn(),
      currentUserId: DEMO_USER_ID,
      isDemoSession: true,
      freshInviteCode: null,
      inviteCount: 0,
      onLoadIrPreview: vi.fn(),
      onTriggerIrPass: vi.fn(async () => true),
      onJumpToAllyTab: vi.fn(),
      onMintAndCopyInvite: vi.fn(async () => null),
      busy: false,
      ...overrides,
    }),
  );
}

function renderAlly(overrides: Partial<AllyPickViewProps> = {}): string {
  return renderToStaticMarkup(
    createElement(AllyPickView, {
      detail,
      matchupsData: matchups,
      selectedWeek: week,
      currentUserId: DEMO_USER_ID,
      savedAllyPicksByWeek: {},
      onSaveAllyPick: vi.fn(async () => undefined),
      busy: false,
      ...overrides,
    }),
  );
}

const verified: SyncVerificationStatus = {
  checkedAt: "2026-12-18T16:00:00.000Z",
  status: "verified",
  verified: true,
  activeSource: "apple_healthkit",
  activeDeviceLabel: null,
  lastDeviceSyncAt: null,
  watchSnapshotCount: 1,
  watchWorkoutCount: 0,
  latestPull: null,
  methods: [],
  connectedProviders: [],
  verifiedTokenCount: 0,
  realSnapshotCount: 1,
  latestSnapshotDate: "2026-12-18",
  latestProvenance: "watch",
  verifiedAt: "2026-12-18T16:00:00.000Z",
};

function renderSettings(overrides: Partial<SettingsViewProps> = {}): string {
  return renderToStaticMarkup(
    createElement(SettingsView, {
      displayName: "Neil",
      timezone: "America/Los_Angeles",
      syncStatus: verified,
      selectedBrand: "apple_watch",
      onSelectBrand: vi.fn(),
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

describe("League page header + sub-tabs", () => {
  it("has the league name and a role stamp, and no on-screen back button", () => {
    const html = renderPage({ role: "commissioner", showManage: true });
    const text = stripTags(html);
    expect(html).not.toContain("league-page-back");
    expect(text).not.toMatch(/←\s*Leagues/);
    expect(html).toContain('class="league-page-title"');
    expect(text).toContain("Office Iron League");
    expect(text).toContain("COMMISSIONER");
    expect(text).toContain("PANEL CONTENT");
    expect(stripTags(renderPage())).toContain("MANAGER");
    expect(stripTags(renderPage({ role: "demo" }))).toContain("DEMO");
  });

  it("is an accessible tablist: Matchup · Standings · Ally for managers (no Manage)", () => {
    const html = renderPage();
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tabpanel"');
    const tabs = html.match(/<button[^>]*role="tab"[^>]*>[^<]*<\/button>/g) ?? [];
    expect(tabs.map(stripTags)).toEqual(["Matchup", "Standings", "Ally"]);
    expect(tabs[0]).toContain('aria-selected="true"');
    expect(tabs[1]).toContain('aria-selected="false"');
    expect(html).not.toContain(">Manage<");
  });

  it("adds Manage only for the commissioner", () => {
    const html = renderPage({ role: "commissioner", showManage: true, activeSubTab: "manage" });
    const tabs = html.match(/<button[^>]*role="tab"[^>]*>[^<]*<\/button>/g) ?? [];
    expect(tabs.map(stripTags)).toEqual(["Matchup", "Standings", "Ally", "Manage"]);
    expect(tabs[3]).toContain('aria-selected="true"');
  });

  it("falls back to Matchup when a non-commissioner has Manage selected", () => {
    const html = renderPage({ activeSubTab: "manage" });
    expect(html).toMatch(/aria-selected="true"[^>]*>Matchup</);
    expect(html).not.toContain(">Manage<");
  });
});

describe("Matchup sub-tab: this week only, no schedule chrome, no chat", () => {
  it("has a compact week stepper instead of the season schedule strip", () => {
    const html = renderMatchup();
    const text = stripTags(html);
    expect(html).toContain('aria-label="Matchup week"');
    expect(text).toContain(`This week (Wk ${week})`);
    expect(html).toContain('aria-label="Previous week"');
    expect(html).toContain('aria-label="Next week"');
    expect(html).not.toContain("week-strip");
    expect(html).not.toContain("week-tile");
    expect(text).not.toContain("Season Schedule");
  });

  it("labels past weeks as Wk N and disables Next past this week", () => {
    const html = renderMatchup({
      selectedWeek: 1,
      matchupsData: getDemoMatchups(state, 1),
    });
    const text = stripTags(html);
    expect(text).toContain("Wk 1");
    expect(text).not.toContain("This week (Wk 1)");
    expect(html).toMatch(/aria-label="Previous week"[^>]*disabled=""/);
    const atCurrent = renderMatchup();
    expect(atCurrent).toMatch(/aria-label="Next week"[^>]*disabled=""/);
  });

  it("never shows 'Week X / N' or 'Rules vN' labels", () => {
    const text = stripTags(renderMatchup());
    expect(text).not.toMatch(/Week \d+ \/ \d+/);
    expect(text).not.toMatch(/Rules v\d/);
  });

  it("has no league chat", () => {
    const html = renderMatchup();
    const text = stripTags(html);
    expect(text).not.toContain("Locker Room");
    expect(html).not.toContain("chat-");
    expect(html).not.toContain("locker-room-input");
  });

  it("keeps the scoring rules entry point reachable", () => {
    expect(stripTags(renderMatchup())).toContain("Scoring Rules");
  });

  it("pre-season lobby shows roster, invite link, and kickoff but not Lock Week 1 Schedule", () => {
    const lobbyDetail = {
      ...detail,
      currentWeekNumber: 0,
      league: {
        ...detail.league,
        isDemo: false,
        commissionerUid: DEMO_USER_ID,
        lockedSchedule: [],
      },
    };
    const html = renderMatchup({
      detail: lobbyDetail,
      isDemoSession: false,
      onJumpToManage: vi.fn(),
    });
    const text = stripTags(html);
    expect(text).toContain("Pre-Season League Lobby");
    expect(text).toContain("Week 1 Kickoff");
    expect(text).toContain("Mint & Copy Invite Link");
    expect(text).toContain("Manage Invites");
    expect(html).toContain("roster-grid");
    expect(text).not.toContain("Lock Week 1 Schedule");
  });
});

describe("Ally sub-tab: only the weekly Ally pick", () => {
  it("shows the pick UI without personal stats or the sync hub", () => {
    const html = renderAlly();
    const text = stripTags(html);
    expect(text).toContain("Weekly Ally Flex Slot");
    expect(text).not.toContain("7-Day Watch Activity Ledger");
    expect(text).not.toContain("Select Your Watch");
    expect(text).not.toContain("Watch Connection");
    expect(html).not.toContain("watch-brand-card");
  });

  it("is view-only on the web viewer: current pick + mobile app pointer, no save", () => {
    const html = renderAlly({ readOnlyViewer: true });
    const text = stripTags(html);
    expect(text).toContain(
      "Draft or update your weekly Ally Flex pick in the Fantasy Fitness mobile app",
    );
    expect(text).not.toMatch(/Save Week \d+ Ally Flex/);
    expect(html).not.toContain('class="ally-card"');
    expect(stripTags(renderAlly())).toMatch(/Save Week \d+ Ally Flex/);
  });
});

describe("Settings: personal watch stats live under the watch connection", () => {
  const snapshot: PersonalSnapshotEntry = {
    userId: "u_you",
    localDate: "2026-12-18",
    steps: 12345,
    sleepMinutes: 420,
    zone2Minutes: 30,
    activeMinutes: 55,
    workoutMinutes: 30,
    provenance: "watch",
  };

  it("renders the 7-day ledger after the watch section and before Account", () => {
    const html = renderSettings({
      activity: {
        personalMetrics: [snapshot],
        personalWorkouts: [],
        metricsRange: { from: "2026-12-12", to: "2026-12-18" },
        timeZone: "America/Los_Angeles",
        currentUserId: "u_you",
        onCheckDataPull: vi.fn(async () => undefined),
        checking: false,
      },
    });
    const text = stripTags(html);
    expect(text).toContain("7-Day Watch Activity Ledger");
    expect(text).toContain("12,345");
    const watch = html.indexOf("Manage Watch Connection");
    const ledger = html.indexOf("7-Day Watch Activity Ledger");
    const account = html.indexOf('aria-label="Account settings"');
    expect(watch).toBeGreaterThan(-1);
    expect(ledger).toBeGreaterThan(watch);
    expect(account).toBeGreaterThan(ledger);
  });

  it("demo host on web: inline watch picker + demo ledger, Sign In instead of Sign Out", () => {
    const html = renderSettings({
      isNativeOverride: false,
      platformOverride: "web",
      showInlineSyncHub: true,
      onSignOut: undefined,
      onSignIn: vi.fn(),
      activity: {
        personalMetrics: [],
        personalWorkouts: [],
        metricsRange: null,
        timeZone: detail.league.timezone,
        currentUserId: DEMO_USER_ID,
        demoMatchups: matchups,
        onCheckDataPull: vi.fn(async () => undefined),
        checking: false,
      },
    });
    const text = stripTags(html);
    expect(text).toContain("Select Your Watch");
    expect(html).toContain("watch-brand-card");
    expect(text).toContain("7-Day Watch Activity Ledger");
    expect(text).toContain("DEMO");
    expect(text).toContain("Sign In");
    expect(text).not.toContain("Sign Out");
  });
});

describe("App shell (source contract): two tabs, no ticker, no chat", () => {
  const appSource = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");

  it("deleted the week ticker and league chat components", () => {
    expect(existsSync(new URL("./ScoreboardTicker.tsx", import.meta.url))).toBe(false);
    expect(existsSync(new URL("./LeagueChatCard.tsx", import.meta.url))).toBe(false);
    expect(existsSync(new URL("./AllyAndSyncView.tsx", import.meta.url))).toBe(false);
    expect(appSource).not.toContain("ScoreboardTicker");
    expect(appSource).not.toContain("LeagueChatCard");
    expect(appSource).not.toContain("listLeagueMessages");
    expect(appSource).not.toContain("postLeagueMessage");
  });

  it("renders league content only inside the league page", () => {
    expect(appSource).toContain("<LeagueDetailView");
    expect(appSource).not.toMatch(/activeTab === "(matchup|standings|ally-sync)"/);
    expect(appSource).not.toContain('setActiveTab("matchup")');
  });
});

describe("League page back swipe", () => {
  it("accepts a clear right swipe and rejects short, vertical, or leftward ones", () => {
    expect(isBackSwipe(90, 10)).toBe(true);
    expect(isBackSwipe(70, 0)).toBe(true);
    expect(isBackSwipe(60, 0)).toBe(false);
    expect(isBackSwipe(90, 80)).toBe(false);
    expect(isBackSwipe(-120, 0)).toBe(false);
    expect(EDGE_SWIPE_START_PX).toBeLessThanOrEqual(40);
  });
});
