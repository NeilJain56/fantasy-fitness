import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { getDemoLeagueDetail, loadDemoState } from "../lib/demo-engine.js";
import { buildLeagueCardStats, findMyRank, getLeagueWeekStatus } from "../lib/league-card.js";
import type { LeagueRecord, SyncVerificationStatus, UserProfileRecord } from "../lib/types.js";
import { LeaguesView, type LeaguesViewProps } from "./LeaguesView.js";
import {
  buildProblemReportHref,
  SETTINGS_SECTION_TITLES,
  SettingsView,
  type SettingsViewProps,
} from "./SettingsView.js";

function stripTags(html: string): string {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ")
    .trim();
}

const appSource = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
const stylesSource = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../../index.html", import.meta.url), "utf8");

const demoDetail = getDemoLeagueDetail(loadDemoState());

function league(overrides: Partial<LeagueRecord>): LeagueRecord {
  return {
    ...demoDetail.league,
    isDemo: false,
    timezone: "UTC",
    totalWeeks: 16,
    maxMembers: 12,
    memberUids: ["u_you", "u_a", "u_b", "u_c", "u_d", "u_e", "u_f", "u_g"],
    ...overrides,
  };
}

// 2026-12-20 is a Sunday: Week 3 of a season that started Monday 2026-11-30.
const NOW = new Date("2026-12-20T18:00:00.000Z");

const inSeason = league({
  leagueId: "lg_office",
  name: "Office Iron League",
  commissionerUid: "u_you",
  seasonStartDate: "2026-11-30",
});
const preSeason = league({
  leagueId: "lg_family",
  name: "Family Step Cup",
  commissionerUid: "u_other",
  seasonStartDate: "2026-12-21",
});
const finished = league({
  leagueId: "lg_old",
  name: "Summer Sweat",
  commissionerUid: "u_other",
  seasonStartDate: "2026-06-01",
  totalWeeks: 8,
});

function renderLeagues(overrides: Partial<LeaguesViewProps> = {}): string {
  return renderToStaticMarkup(
    createElement(LeaguesView, {
      leagues: [inSeason, preSeason, finished],
      currentUserId: "u_you",
      isDemoSession: false,
      onOpenLeague: vi.fn(),
      onCreateLeague: vi.fn(async () => true),
      onJoinByCode: vi.fn(async () => true),
      onRequireSignIn: vi.fn(),
      busy: false,
      now: NOW,
      ...overrides,
    }),
  );
}

function cards(html: string): string[] {
  return html.match(/<button[^>]*class="league-card[^"]*"[^>]*>[\s\S]*?<\/button>/g) ?? [];
}

const verified: SyncVerificationStatus = {
  checkedAt: "2026-12-18T16:00:00.000Z",
  status: "verified",
  verified: true,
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
} as unknown as SyncVerificationStatus;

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
      onSaveProfile: vi.fn(async () => ({ ok: true, lockedLeagueNames: [] })),
      onSaveNotifications: vi.fn(async () => true),
      onChangeTheme: vi.fn(),
      onSignOut: vi.fn(),
      onDeleteAccount: vi.fn(async () => true),
      busy: false,
      isNativeOverride: false,
      platformOverride: "web",
      ...overrides,
    }),
  );
}

/** Top-level Settings sections: [summary text, open?] in document order. */
function sections(html: string): { title: string; open: boolean }[] {
  const out: { title: string; open: boolean }[] = [];
  for (const m of html.matchAll(
    /<details class="module module-disclosure"[^>]*>\s*<summary[\s\S]*?<\/summary>/g,
  )) {
    const openTag = m[0].match(/<details[^>]*>/)?.[0] ?? "";
    const title = stripTags(
      m[0].match(/<span class="module-bar-title">[\s\S]*?<\/span>/)?.[0] ?? "",
    );
    out.push({ title, open: /\sopen=""/.test(openTag) });
  }
  return out;
}

/** HTML of the Settings section whose title is `title` (up to the next section). */
function sectionHtml(html: string, title: string): string {
  const marker = '<details class="module module-disclosure"';
  const parts = html.split(marker).map((p) => marker + p);
  return parts.find((p) => stripTags(p.slice(0, p.indexOf("</summary>"))).startsWith(title)) ?? "";
}

describe("App shell: no footer anywhere", () => {
  it("renders no footer tagline and ships no footer, ticker, or chat CSS", () => {
    expect(appSource).not.toContain("<footer");
    expect(appSource).not.toContain("Only aggregated weekly points are shared");
    for (const dead of [".app-footer", ".ticker-", ".chat-", ".reaction-btn"]) {
      expect(stylesSource, dead).not.toContain(dead);
    }
  });
});

describe("Leagues list stat cards", () => {
  it("shows Managers, Week, and Your rank tiles, with a red accent for commissioner leagues", () => {
    const html = renderLeagues({ leagueRanks: { lg_office: 2, lg_family: 1, lg_old: 4 } });
    const [office, family, old] = cards(html);
    expect(cards(html)).toHaveLength(3);

    expect(office).toContain("league-card is-commissioner");
    expect(family).not.toContain("is-commissioner");
    const officeText = stripTags(office ?? "");
    expect(officeText).toContain("Office Iron League");
    expect(officeText).toContain("COMMISSIONER");
    expect(officeText).toMatch(/Managers 8\/12/);
    expect(officeText).toMatch(/Week Wk 3 of 16/);
    expect(officeText).toMatch(/Your rank #2/);
    // One tappable button whose accessible name starts with the league name.
    expect(office).toMatch(/aria-label="Open Office Iron League\. commissioner\. Managers 8\/12/);

    // Pre-season: kickoff date instead of a week, and no rank yet even if one is known.
    const familyText = stripTags(family ?? "");
    expect(familyText).toMatch(/Week Dec 21 Kickoff/);
    expect(familyText).toMatch(/Your rank —/);
    expect(familyText).toContain("MANAGER");

    expect(stripTags(old ?? "")).toMatch(/Week Final/);
    expect(stripTags(old ?? "")).toMatch(/Your rank #4/);
  });

  it("falls back to — when the rank is unknown", () => {
    const html = renderLeagues({ leagueRanks: {} });
    expect(stripTags(cards(html)[0] ?? "")).toMatch(/Your rank —/);
    expect(stripTags(renderLeagues())).toContain("Your rank —");
  });

  it("computes week status and rank from league data", () => {
    expect(getLeagueWeekStatus(inSeason, NOW)).toEqual({
      kind: "in-season",
      week: 3,
      totalWeeks: 16,
    });
    expect(getLeagueWeekStatus(preSeason, NOW)).toEqual({
      kind: "preseason",
      kickoffDate: "2026-12-21",
    });
    expect(getLeagueWeekStatus(finished, NOW)).toEqual({ kind: "final" });
    expect(buildLeagueCardStats(inSeason, null, NOW)[2].value).toBe("—");

    const standings = {
      leagueId: "lg",
      schedulePending: false,
      memberProfiles: {},
      playoffBracket: null,
      standings: [
        { rank: 1, userId: "u_a" },
        { rank: 2, userId: "u_you" },
      ],
    } as unknown as Parameters<typeof findMyRank>[0];
    expect(findMyRank(standings, "u_you")).toBe(2);
    expect(findMyRank(standings, "u_nobody")).toBeNull();
    expect(findMyRank(standings && { ...standings, schedulePending: true }, "u_you")).toBeNull();
    expect(findMyRank(null, "u_you")).toBeNull();
  });

  it("App loads ranks lazily from standings for signed-in, non-demo leagues", () => {
    expect(appSource).toContain("leagueRanks={cardRanks}");
    expect(appSource).toContain("runWithConcurrency(pending, 2");
    expect(appSource).toMatch(/!lg\.isDemo &&/);
  });
});

describe("Settings: collapsible sections", () => {
  it("shows every section in order; only the first starts open", () => {
    const list = sections(renderSettings());
    expect(list.map((s) => s.title)).toEqual([...SETTINGS_SECTION_TITLES]);
    expect(list.map((s) => s.open)).toEqual([true, false, false, false, false, false]);
  });

  it("without a profile form (demo host) Watch and data comes first and opens", () => {
    const list = sections(
      renderSettings({
        onSaveProfile: undefined,
        onSignOut: undefined,
        onSignIn: vi.fn(),
        notificationsVariant: "hidden",
      }),
    );
    expect(list.map((s) => s.title)).toEqual([
      "Watch and data",
      "Appearance",
      "Help and support",
      "Account",
    ]);
    expect(list[0]?.open).toBe(true);
    expect(list.slice(1).every((s) => !s.open)).toBe(true);
  });

  it("keeps Data Pull Check and the watch panel under Watch and data", () => {
    const watch = sectionHtml(renderSettings(), "Watch and data");
    expect(stripTags(watch)).toContain("Check Data Pull");
    expect(stripTags(watch)).toContain("Mobile App Watch Connection");
  });
});

describe("Settings: notifications", () => {
  const profile: UserProfileRecord = {
    uid: "u_you",
    teamName: "Aces",
    timeZone: null,
    dayResetHour: null,
    notifications: { allyReminder: true, weeklyResult: false, syncProblem: true },
    updatedAt: "",
  };

  it("app: three switches reflecting the saved profile, plus the delivery note", () => {
    const html = sectionHtml(
      renderSettings({ profile, notificationsVariant: "app" }),
      "Notifications",
    );
    const switches = html.match(/<input[^>]*role="switch"[^>]*>/g) ?? [];
    expect(switches).toHaveLength(3);
    const text = stripTags(html);
    expect(text).toContain("Ally pick reminder");
    expect(text).toContain("Weekly result");
    expect(text).toContain("Sync problem");
    expect(text).toContain("Notifications are delivered to the Fantasy Fitness phone app.");
    expect(switches[0]).toContain('id="notify-allyReminder"');
    expect(switches[0]).toContain("checked");
    expect(switches[1]).toContain('id="notify-weeklyResult"');
    expect(switches[1]).not.toMatch(/\schecked=""/);
    expect(switches[2]).toContain("checked");
  });

  it("app: switches default on when the profile has no notifications yet", () => {
    const html = sectionHtml(
      renderSettings({ profile: { ...profile, notifications: undefined } }),
      "Notifications",
    );
    const switches = html.match(/<input[^>]*role="switch"[^>]*>/g) ?? [];
    expect(switches.every((s) => /\schecked=""/.test(s))).toBe(true);
  });

  it("web viewer: points to the phone app instead of switches", () => {
    const html = sectionHtml(
      renderSettings({ notificationsVariant: "web-viewer" }),
      "Notifications",
    );
    expect(stripTags(html)).toContain("Manage notifications in the Fantasy Fitness phone app.");
    expect(html).not.toContain('role="switch"');
    expect(html).toContain("mobile-app-callout");
  });

  it("demo host: no Notifications section", () => {
    const html = renderSettings({ notificationsVariant: "hidden" });
    expect(sections(html).map((s) => s.title)).not.toContain("Notifications");
    expect(html).not.toContain('role="switch"');
  });
});

describe("Settings: appearance and help", () => {
  it("offers Automatic, Classic, Dark, and Cute with the current choice checked", () => {
    const html = sectionHtml(renderSettings({ themePreference: "cute" }), "Appearance");
    const radios = html.match(/<input[^>]*type="radio"[^>]*>/g) ?? [];
    expect(radios).toHaveLength(4);
    expect(radios.map((r) => r.match(/value="([^"]+)"/)?.[1])).toEqual([
      "auto",
      "classic",
      "dark",
      "cute",
    ]);
    expect(radios[3]).toMatch(/\schecked=""/);
    expect(radios.slice(0, 3).some((r) => /\schecked=""/.test(r))).toBe(false);
    const text = stripTags(html);
    for (const label of ["Automatic", "Classic", "Dark", "Cute"]) expect(text).toContain(label);
    expect(html).toContain("theme-swatch-cute");
  });

  it("lists help rows with the right links and the app version", () => {
    const html = sectionHtml(renderSettings({ platformOverride: "ios" }), "Help and support");
    const text = stripTags(html);
    expect(text).toContain("How scoring works");
    expect(text).toContain("Help center");
    expect(text).toContain("Contact support");
    expect(text).toContain("Report a problem");
    expect(text).toMatch(/App version \S+/);
    expect(html.match(/href="https:\/\/fantasyfitness\.club\/support"/g)).toHaveLength(2);
    expect(html).toContain('href="mailto:support@fantasyfitness.club"');
    expect(html).toContain(
      'href="mailto:support@fantasyfitness.club?subject=Problem%20report&amp;body=App%20version',
    );
  });

  it("problem reports carry only the app version and platform", () => {
    const href = buildProblemReportHref("1.2.3", "android");
    expect(
      href.startsWith("mailto:support@fantasyfitness.club?subject=Problem%20report&body="),
    ).toBe(true);
    const body = decodeURIComponent(href.split("&body=")[1] ?? "");
    expect(body).toBe("App version: 1.2.3\nPlatform: android\n\nWhat happened?\n");
  });

  it("keeps Account last with Sign Out, legal links, and Delete Account", () => {
    const account = sectionHtml(renderSettings(), "Account");
    const text = stripTags(account);
    expect(text).toContain("Sign Out");
    expect(text).toContain("Privacy & Data Control");
    expect(text).toContain("Delete Account");
    expect(text).not.toContain("Muted Managers");
    expect(
      stripTags(
        sectionHtml(
          renderSettings({
            blockedUsers: [{ blockedUid: "x", displayName: "Loud Larry" }] as never,
          }),
          "Account",
        ),
      ),
    ).toContain("Muted Managers");
  });
});

describe("Theme boot script", () => {
  it("index.html applies the saved theme before the app loads", () => {
    expect(indexHtml).toContain('data-theme="classic"');
    expect(indexHtml).toContain('localStorage.getItem("ff_theme")');
    expect(indexHtml).toContain("prefers-color-scheme: dark");
    expect(indexHtml).toContain('meta[name="theme-color"]');
  });

  it("styles.css defines Dark and Cute token overrides", () => {
    expect(stylesSource).toContain('[data-theme="dark"] {');
    expect(stylesSource).toContain('[data-theme="cute"] {');
    expect(stylesSource).toMatch(/\[data-theme="cute"\] \{[\s\S]*--font-sans: "Nunito"/);
    expect(stylesSource).toMatch(/\[data-theme="cute"\] \{[\s\S]*--caps: none;/);
  });
});
