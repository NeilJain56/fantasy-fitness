import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  FIXTURE_USER_ID,
  fixtureDetail,
  fixtureMatchups,
  fixtureStandings,
} from "../lib/test-league-fixture.js";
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

const detail = fixtureDetail;
const week = Math.max(1, detail.currentWeekNumber);
const matchups = fixtureMatchups(week);
const standings = fixtureStandings();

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
      currentUserId: FIXTURE_USER_ID,
      onLoadIrPreview: vi.fn(),
      onTriggerIrPass: vi.fn(async () => true),
      onJumpToAllyTab: vi.fn(),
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
      currentUserId: FIXTURE_USER_ID,
      savedAllyPicksByWeek: {},
      onSaveAllyPick: vi.fn(async () => true),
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
  it("names the league and role for screen readers (the app header shows the visible title)", () => {
    const html = renderPage({ role: "commissioner", showManage: true });
    const text = stripTags(html);
    expect(html).not.toContain("league-page-back");
    expect(html).toContain('<h2 class="sr-only">');
    expect(text).toContain("Office Iron League · commissioner");
    expect(text).toContain("PANEL CONTENT");
    expect(stripTags(renderPage())).toContain("manager");
  });

  it("is an accessible tablist: Matchup · Standings · Ally · Metrics for managers (no Manage)", () => {
    const html = renderPage();
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tabpanel"');
    const tabs = html.match(/<button[^>]*role="tab"[^>]*>[^<]*<\/button>/g) ?? [];
    expect(tabs.map(stripTags)).toEqual(["Matchup", "Standings", "Ally", "Metrics"]);
    expect(tabs[0]).toContain('aria-selected="true"');
    expect(tabs[1]).toContain('aria-selected="false"');
    expect(html).not.toContain(">Manage<");
  });

  it("adds Manage only for the commissioner", () => {
    const html = renderPage({ role: "commissioner", showManage: true, activeSubTab: "manage" });
    const tabs = html.match(/<button[^>]*role="tab"[^>]*>[^<]*<\/button>/g) ?? [];
    expect(tabs.map(stripTags)).toEqual(["Matchup", "Standings", "Ally", "Metrics", "Manage"]);
    expect(tabs[4]).toContain('aria-selected="true"');
  });

  it("falls back to Matchup when a non-commissioner has Manage selected", () => {
    const html = renderPage({ activeSubTab: "manage" });
    expect(html).toMatch(/aria-selected="true"[^>]*>Matchup</);
    expect(html).not.toContain(">Manage<");
  });
});

describe("Matchup sub-tab: this week only, no schedule chrome, no chat", () => {
  it("shows your matchup first and pages through the league's matchups, not past weeks", () => {
    const html = renderMatchup();
    const text = stripTags(html);
    expect(html).toContain('aria-label="Matchups this week"');
    expect(text).toContain(`Your matchup · Wk ${week}`);
    expect(text).toMatch(/1 of \d+/);
    expect(html).toMatch(/aria-label="Previous matchup"[^>]*disabled=""/);
    expect(html).not.toContain('aria-label="Previous week"');
    expect(html).not.toContain("week-strip");
    expect(text).not.toContain("Season Schedule");
  });

  it("keeps the scoreboard, win probability, ally names and breakdown table", () => {
    const html = renderMatchup();
    const text = stripTags(html);
    expect(text).toMatch(/Win \d+%/);
    expect(text).toMatch(/Ally: |No ally pick/);
    expect(html).toContain('aria-label="Head-to-head score breakdown"');
    expect(text).not.toContain("Verified");
  });

  it("drops the busy extras: no Around the League, 7-day box score, cheer squad or top buttons", () => {
    const text = stripTags(renderMatchup());
    for (const gone of [
      "Around The League",
      "7-Day Activity Box Score",
      "CHEER SQUAD",
      "Set Ally Flex",
      "Copy Summary",
      "Sunday Lock",
      "Share Card (9:16)",
      "FLEX:",
    ]) {
      expect(text, gone).not.toContain(gone);
    }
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
    const html = renderMatchup();
    expect(html).toContain("matchup-footer-actions");
    expect(stripTags(html)).toContain("Scoring rules");
  });

  it("pre-season Matchup is an empty state with the kickoff date, no invites or roster", () => {
    const lobbyDetail = {
      ...detail,
      currentWeekNumber: 0,
      league: {
        ...detail.league,
        commissionerUid: FIXTURE_USER_ID,
        lockedSchedule: [],
      },
    };
    const html = renderMatchup({
      detail: lobbyDetail,
      onJumpToManage: vi.fn(),
    });
    const text = stripTags(html);
    expect(text).toContain("Season starts");
    expect(text).toContain("managers joined");
    expect(text).toContain("Invite friends");
    expect(text).not.toContain("Invite Link");
    expect(text).not.toContain("Scoring Rules");
    expect(html).not.toContain("roster-grid");

    const memberText = stripTags(
      renderMatchup({
        detail: { ...lobbyDetail, league: { ...lobbyDetail.league, commissionerUid: "u_other" } },
        onJumpToManage: vi.fn(),
      }),
    );
    expect(memberText).toContain("Season starts");
    expect(memberText).not.toContain("Invite friends");
  });
});

describe("Ally sub-tab: only the weekly Ally pick", () => {
  it("shows the pick UI without personal stats or the sync hub", () => {
    const html = renderAlly();
    const text = stripTags(html);
    expect(text).toContain("Your ally this week");
    expect(text).not.toContain("7-Day Watch Activity Ledger");
    expect(text).not.toContain("Select Your Watch");
    expect(text).not.toContain("Watch Connection");
    expect(html).not.toContain("watch-brand-card");
  });

  it("states the week instead of a week dropdown, and drops the save button and summary line", () => {
    const html = renderAlly();
    const text = stripTags(html);
    expect(text).toMatch(/^Week \d+ · /);
    expect(html).not.toContain("ally-week-select");
    expect(html).not.toContain("<select");
    expect(text).not.toMatch(/Save Week \d+ Ally Flex/);
    expect(text).not.toMatch(/Week \d+ ally: /);
  });

  it("offers every pickable metric as a one-tap choice", () => {
    const html = renderAlly();
    expect(html.match(/type="radio"/g)?.length).toBe(4);
    const text = stripTags(html);
    for (const label of ["Steps", "Sleep", "Zone 2", "Active + workouts"]) {
      expect(text).toContain(label);
    }
  });

  it("is view-only on the web viewer: choices disabled, mobile app pointer", () => {
    const html = renderAlly({ readOnlyViewer: true });
    const text = stripTags(html);
    expect(text).toContain("Pick your ally metric in the Fantasy Fitness mobile app.");
    expect(html.match(/type="radio"[^>]*disabled/g)?.length ?? 0).toBeGreaterThan(0);
  });

  it("shows one drawn ally (never a teammate list to choose from)", () => {
    const html = renderAlly();
    const text = stripTags(html);
    expect(text).toContain("You bank 50% of the metric you pick.");
    expect(html.match(/class="ally-name"/g)?.length ?? 0).toBeLessThanOrEqual(1);
    expect(text).not.toContain("Eligible Teammate");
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

  it("lists the stored last 7 days inside the watch card, before Account", () => {
    const html = renderSettings({
      activity: { personalMetrics: [snapshot], personalWorkouts: [] },
    });
    const text = stripTags(html);
    expect(text).not.toContain("7-Day Watch Activity Ledger");
    expect(text).toContain("Latest day");
    expect(text).toContain("12,345");
    const watch = html.indexOf("Your watch");
    const days = html.indexOf("Latest day");
    const account = html.indexOf('aria-label="Account settings"');
    expect(watch).toBeGreaterThan(-1);
    expect(days).toBeGreaterThan(watch);
    expect(account).toBeGreaterThan(days);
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
