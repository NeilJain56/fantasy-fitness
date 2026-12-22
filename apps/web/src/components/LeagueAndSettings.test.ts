import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchMyProfile, updateMyProfile } from "../lib/api.js";
import { fixtureDetail } from "../lib/test-league-fixture.js";
import type { LeagueRecord, SyncVerificationStatus, UserProfileRecord } from "../lib/types.js";
import { LeagueManagePanel, type LeagueManagePanelProps } from "./LeagueManagePanel.js";
import { LeaguesView, type LeaguesViewProps } from "./LeaguesView.js";
import { buildProfilePatch, SettingsView, type SettingsViewProps } from "./SettingsView.js";

function stripTags(html: string): string {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ")
    .trim();
}

function countOf(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** Opening tags of every <details> element, in document order. */
/** The <details> whose summary contains `label` (non-greedy up to its own summary end). */
function detailsOpenTagFor(html: string, label: string): string | null {
  const re = /<details[^>]*>\s*<summary[\s\S]*?<\/summary>/g;
  for (const m of html.matchAll(re)) {
    if (stripTags(m[0]).includes(label)) {
      return m[0].match(/<details[^>]*>/)?.[0] ?? null;
    }
  }
  return null;
}

function realLeague(leagueId: string, name: string, commissionerUid: string): LeagueRecord {
  return { ...fixtureDetail.league, leagueId, name, commissionerUid };
}

const leagues = [
  realLeague("lg_office", "Office Iron League", "u_you"),
  realLeague("lg_family", "Family Step Cup", "u_other"),
];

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

function renderLeagues(overrides: Partial<LeaguesViewProps> = {}): string {
  return renderToStaticMarkup(
    createElement(LeaguesView, {
      leagues,
      currentUserId: "u_you",
      onOpenLeague: vi.fn(),
      onCreateLeague: vi.fn(async () => true),
      onJoinByCode: vi.fn(async () => true),
      busy: false,
      ...overrides,
    }),
  );
}

function renderManage(
  league: LeagueRecord,
  overrides: Partial<LeagueManagePanelProps> = {},
): string {
  return renderToStaticMarkup(
    createElement(LeagueManagePanel, {
      detail: { ...fixtureDetail, league, currentWeekNumber: 0 },
      shareInvite: {
        inviteId: "inv_1",
        inviteCode: "K7QX-2MXP",
        memberCount: league.memberUids.length,
        maxMembers: 12,
        scheduleLocked: false,
      },
      currentUserId: "u_you",
      variant: league.commissionerUid === "u_you" ? "manage" : "details",
      onResetInvite: vi.fn(async () => undefined),
      onPublishRuleset: vi.fn(async () => undefined),
      onUpdateLeagueSettings: vi.fn(async () => true),
      onDropMember: vi.fn(async () => true),
      onLockSchedule: vi.fn(async () => undefined),
      onLeaveLeague: vi.fn(async () => true),
      onDeleteLeague: vi.fn(async () => true),
      busy: false,
      ...overrides,
    }),
  );
}

function renderSettings(overrides: Partial<SettingsViewProps> = {}): string {
  return renderToStaticMarkup(
    createElement(SettingsView, {
      displayName: "Neil",
      timezone: "America/Los_Angeles",
      syncStatus: { ...unverified, verified: true },
      selectedBrand: "apple_watch",
      onSelectBrand: vi.fn(),
      onOpenPrivacyModal: vi.fn(),
      onCheckDataPull: vi.fn(async () => undefined),
      onSignOut: vi.fn(),
      onDeleteAccount: vi.fn(async () => true),
      busy: false,
      isNativeOverride: false,
      platformOverride: "web",
      ...overrides,
    }),
  );
}

describe("Leagues list: Your leagues · Join · Create (no league tools)", () => {
  it("lists leagues with name, role, member count; Join and Create are collapsed with ≥1 league", () => {
    const html = renderLeagues();
    const text = stripTags(html);
    expect(text).toContain("Your Leagues");
    expect(text).toContain("Join a League");
    expect(text).toContain("Create a League");
    expect(text).toContain("Office Iron League");
    expect(text).toContain("Family Step Cup");

    const rows = html.match(/<button[^>]*class="league-card[^"]*"[^>]*>[\s\S]*?<\/button>/g);
    expect(rows).toHaveLength(2);
    expect(rows?.[0]).toContain('aria-label="Open Office Iron League.');
    expect(stripTags(rows?.[0] ?? "")).toContain("COMMISSIONER");
    expect(stripTags(rows?.[1] ?? "")).toContain("MANAGER");
    expect(stripTags(rows?.[0] ?? "")).toMatch(/Managers \d+\/\d+/);
    // No "active league" marker: the list never auto-selects a league.
    expect(text).not.toContain("ACTIVE");
    expect(html).not.toContain('aria-current="true"');

    expect(detailsOpenTagFor(html, "Join a League")).not.toContain("open");
    expect(detailsOpenTagFor(html, "Create a League")).not.toContain("open");
  });

  it("has no Manage League / League Details module (it moved into the league page)", () => {
    for (const html of [renderLeagues(), renderLeagues({ readOnlyViewer: true })]) {
      const text = stripTags(html);
      expect(text).not.toContain("Manage League");
      expect(text).not.toContain("League Details");
      expect(text).not.toContain("League Info");
      expect(text).not.toContain("Delete League");
      expect(text).not.toContain("Leave League");
      expect(html).not.toContain('id="inv-uses"');
      expect(html).not.toContain('id="edit-lg-name"');
    }
  });

  it("never shows personal team-name / timezone settings (they live in Settings)", () => {
    for (const html of [
      renderLeagues(),
      renderLeagues({ leagues: [] }),
      renderManage(leagues[0] as LeagueRecord),
      renderManage(leagues[1] as LeagueRecord),
    ]) {
      const text = stripTags(html);
      expect(html).not.toContain('id="edit-team-name"');
      expect(html).not.toContain('id="edit-my-tz"');
      expect(html).not.toContain('id="edit-my-reset-hour"');
      expect(text).not.toContain("Team Display Name");
      expect(text).not.toContain("Personal Timezone");
      expect(text).not.toContain("Day Reset Hour");
    }
  });

  it("Create shows name, start date, timezone and Long/Short season length; everything else is under Advanced options", () => {
    const html = renderLeagues();
    const createStart = html.indexOf("Create a League");
    const advancedStart = html.indexOf("Advanced options");
    expect(createStart).toBeGreaterThan(-1);
    expect(advancedStart).toBeGreaterThan(createStart);
    for (const id of ["new-lg-name", "new-lg-start", "new-lg-tz"]) {
      const at = html.indexOf(`id="${id}"`);
      expect(at, id).toBeGreaterThan(createStart);
      expect(at, id).toBeLessThan(advancedStart);
    }
    const text = stripTags(html);
    const seasonLengthAt = html.indexOf("Season Length");
    expect(seasonLengthAt).toBeGreaterThan(createStart);
    expect(seasonLengthAt).toBeLessThan(advancedStart);
    expect(text).toContain("16 weeks: 13 regular + 3 playoff");
    // One league type: no scoring presets and no custom week counts.
    expect(html).not.toContain("preset-card");
    for (const id of ["new-lg-total", "new-lg-reg"]) {
      expect(html.indexOf(`id="${id}"`), id).toBe(-1);
    }
    for (const id of ["new-lg-cap", "new-lg-corr", "new-lg-ir"]) {
      expect(html.indexOf(`id="${id}"`), id).toBeGreaterThan(advancedStart);
    }
    expect(detailsOpenTagFor(html, "Advanced options")).toContain("is-inset");
    expect(detailsOpenTagFor(html, "Advanced options")).not.toContain("open");
  });

  it("Join + Create start collapsed (even with zero leagues), and no sync data on the Leagues list", () => {
    const html = renderLeagues({ leagues: [] });
    const text = stripTags(html);
    expect(detailsOpenTagFor(html, "Join a League")).not.toMatch(/\bopen\b/);
    expect(detailsOpenTagFor(html, "Create a League")).not.toMatch(/\bopen\b/);
    expect(text).toContain("No leagues yet");
    expect(text).not.toContain("Office Iron League");
    expect(html).not.toContain("sync-strip");
    expect(text).not.toContain("Your Sync");
    expect(text).not.toMatch(/VERIFIED|Verify Sync|Last sync/);
  });

  it("join form is never gated on sync (setup is skippable)", () => {
    const html = renderLeagues({ leagues: [] });
    expect(html).toContain('id="join-invite-code"');
    expect(html).toContain('id="new-lg-name"');
  });

  it("with leagues: league cards and no sync data", () => {
    const html = renderLeagues();
    const text = stripTags(html);
    expect(text).toContain("Office Iron League");
    expect(html).not.toContain("sync-strip");
    expect(text).not.toContain("Your Sync");
  });
});

describe("League page tools (LeagueManagePanel)", () => {
  it("manager: collapsed League Info with read-only roster and Leave League, no commissioner tools", () => {
    const html = renderManage(leagues[1] as LeagueRecord);
    const text = stripTags(html);
    expect(text).toContain("League Info");
    expect(detailsOpenTagFor(html, "League Info")).not.toContain("open");
    expect(text).toContain("League Roster");
    expect(text).toContain("Leave League");
    expect(text).not.toContain("Manage League");
    expect(html).not.toContain('id="inv-uses"');
    expect(html).not.toContain('id="edit-lg-name"');
    expect(text).not.toContain("Delete League");
    expect(html).not.toContain(">Drop<");
  });

  it("commissioner Manage: invite card open, other tool groups collapsed, incl. Lock Season Schedule", () => {
    const html = renderManage(leagues[0] as LeagueRecord);
    const text = stripTags(html);
    expect(text).toContain("Manage League");
    expect(html).toContain('aria-label="Manage league"');
    expect(detailsOpenTagFor(html, "Invite friends")).toMatch(/\sopen(=|\s|>)/);
    for (const group of ["League settings", "Scoring rules", "League Roster"]) {
      expect(detailsOpenTagFor(html, group), group).toMatch(/class="disclosure-group/);
      expect(detailsOpenTagFor(html, group), group).not.toMatch(/\sopen(=|\s|>)/);
    }
    expect(detailsOpenTagFor(html, "Delete league")).toContain("is-danger");
    expect(html).toContain('id="edit-lg-name"');
    for (const label of [
      "K7QX-2MXP",
      "Share invite link",
      "Copy link",
      "Copy code",
      "Reset link",
    ]) {
      expect(text, label).toContain(label);
    }
    expect(text).not.toContain("Mint Invite Code");
    expect(text).toContain("Lock Season Schedule");
    expect(text).toContain("Delete League");
  });

  it("commissioner Manage hides the invite card once the schedule is locked", () => {
    const league = leagues[0] as LeagueRecord;
    const html = renderManage({
      ...league,
      lockedSchedule: [{ weekNumber: 1, pairs: [] }] as unknown as LeagueRecord["lockedSchedule"],
    });
    expect(stripTags(html)).not.toContain("Invite friends");
  });

  it("web viewer: read-only League Info without Leave League", () => {
    const html = renderManage(leagues[1] as LeagueRecord, {
      readOnlyViewer: true,
      variant: "details",
    });
    const text = stripTags(html);
    expect(text).toContain("League Info");
    expect(text).not.toContain("Leave League");
    expect(text).not.toContain("Manage League");
  });
});

describe("Settings: profile, sign out, and the single privacy & legal area", () => {
  const savedProfile: UserProfileRecord = {
    uid: "u_you",
    teamName: "Neil's Night Owls",
    timeZone: "America/Chicago",
    dayResetHour: 4,
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  it("renders the Profile form (team name, time zone with league default, day reset hour)", () => {
    const html = renderSettings({ profile: savedProfile, onSaveProfile: vi.fn() });
    const text = stripTags(html);
    expect(text).toContain("Profile");
    expect(text).toContain("Applies to all your leagues");
    expect(html).toContain('id="profile-team-name"');
    expect(html).toMatch(/id="profile-team-name"[^>]*value="Neil&#x27;s Night Owls"/);
    expect(html).toMatch(/<option value=""[^>]*>Use league default<\/option>/);
    expect(html).toMatch(/<option value="America\/Chicago" selected="">/);
    expect(html).toMatch(/<option value="4" selected="">4:00 AM \(Night-Shift Cutoff\)<\/option>/);
    expect(countOf(html, 'id="profile-reset-hour"')).toBe(1);
    expect(countOf(html, '<option value="12"')).toBeGreaterThan(0);
    expect(text).toContain("Save Profile");
  });

  it("prefills the team name from the league/session fallback when no profile exists", () => {
    const html = renderSettings({
      profile: null,
      defaultTeamName: "Iron Neil",
      onSaveProfile: vi.fn(),
    });
    expect(html).toMatch(/id="profile-team-name"[^>]*value="Iron Neil"/);
  });

  it("hides the Profile form without a save handler (signed out)", () => {
    const html = renderSettings({});
    expect(html).not.toContain('id="profile-team-name"');
  });

  it("keeps Sign Out in the Account section", () => {
    const text = stripTags(renderSettings({}));
    expect(countOf(text, "Sign Out")).toBe(1);
  });

  it("shows Privacy & Data Control and the legal links exactly once, next to Delete Account", () => {
    for (const native of [false, true]) {
      const html = renderSettings({
        isNativeOverride: native,
        platformOverride: native ? "ios" : "web",
      });
      const text = stripTags(html);
      expect(countOf(text, "Privacy & Data Control"), `native=${native}`).toBe(1);
      expect(countOf(html, "https://fantasyfitness.club/privacy")).toBe(1);
      expect(countOf(html, "https://fantasyfitness.club/terms")).toBe(1);
      // Support appears once in Privacy & legal (Help and support has its own Help center rows).
      const accountHtml = html.slice(html.indexOf('aria-label="Account settings"'));
      expect(countOf(accountHtml, "https://fantasyfitness.club/support")).toBe(1);
      const legal = html.indexOf('aria-label="Privacy and legal"');
      const del = html.indexOf("Delete Account");
      expect(legal).toBeGreaterThan(-1);
      expect(del).toBeGreaterThan(legal);
      expect(html).not.toContain("sync-privacy-link");
    }
  });
});

describe("buildProfilePatch", () => {
  const saved: UserProfileRecord = {
    uid: "u",
    teamName: "Aces",
    timeZone: null,
    dayResetHour: null,
    updatedAt: "",
  };

  it("sends only changed fields and maps the league-default option to null", () => {
    expect(buildProfilePatch(saved, { teamName: " Aces ", timeZone: "", resetHour: "0" })).toEqual({
      patch: {},
      nameValid: true,
      dirty: false,
    });
    expect(
      buildProfilePatch(saved, { teamName: "Aces", timeZone: "America/Denver", resetHour: "4" })
        .patch,
    ).toEqual({ timeZone: "America/Denver", dayResetHour: 4 });
    expect(
      buildProfilePatch(
        { ...saved, timeZone: "America/Denver" },
        { teamName: "Aces", timeZone: "", resetHour: "0" },
      ).patch,
    ).toEqual({ timeZone: null });
    expect(
      buildProfilePatch(null, { teamName: "  Night   Owls ", timeZone: "", resetHour: "0" }),
    ).toEqual({ patch: { teamName: "Night Owls" }, nameValid: true, dirty: true });
  });

  it("validates the 2–40 character team name", () => {
    expect(
      buildProfilePatch(saved, { teamName: "A", timeZone: "", resetHour: "0" }).nameValid,
    ).toBe(false);
    expect(
      buildProfilePatch(saved, { teamName: "x".repeat(41), timeZone: "", resetHour: "0" })
        .nameValid,
    ).toBe(false);
  });
});

describe("profile api client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("GETs and PATCHes /api/me/profile with the bearer token", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            profile: { uid: "u", teamName: "Aces", timeZone: null, dayResetHour: 4, updatedAt: "" },
            leaguesUpdated: 2,
            lockedLeagueIds: ["lg_a"],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const got = await fetchMyProfile("tok");
    expect(got.profile.teamName).toBe("Aces");
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/me/profile",
      expect.objectContaining({ method: "GET", headers: { authorization: "Bearer tok" } }),
    );

    const res = await updateMyProfile("tok", { teamName: "Aces", dayResetHour: 4 });
    expect(res.lockedLeagueIds).toEqual(["lg_a"]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/me/profile",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ teamName: "Aces", dayResetHour: 4 }),
      }),
    );
  });
});

describe("App shell (source contract)", () => {
  // App.tsx boots auth/storage on import, so its header/footer contract is asserted on source.
  const appSource = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");

  it("has no top league toggle", () => {
    expect(appSource).not.toContain("LeagueSwitcher");
    expect(appSource).not.toContain("shouldShowLeagueSwitcher");
    expect(existsSync(new URL("./LeagueSwitcher.tsx", import.meta.url))).toBe(false);
  });

  it("only shows header Sign Out when there is no Settings tab", () => {
    expect(appSource).toContain(
      'const showHeaderSignOut = !visibleTabs.some((t) => t.id === "settings");',
    );
    const mainHeader = appSource.slice(appSource.lastIndexOf('<header className="top-header">'));
    const headerEnd = mainHeader.indexOf("</header>");
    const header = mainHeader.slice(0, headerEnd);
    expect(header).toContain("{showHeaderSignOut ? (");
    expect(countOf(header, "Sign Out")).toBe(1);
  });

  it("has no in-app footer at all (no tagline, no Privacy button)", () => {
    expect(appSource).not.toContain("<footer");
    expect(appSource).not.toContain("app-footer");
    expect(appSource).not.toContain("Private wearable matchups");
  });
});
