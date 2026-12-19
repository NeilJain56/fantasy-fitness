import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { getDemoLeagueDetail, loadDemoState } from "../lib/demo-engine.js";
import type { LeagueRecord, SyncVerificationStatus } from "../lib/types.js";
import { LeagueSwitcher } from "./LeagueSwitcher.js";
import { LeaguesView } from "./LeaguesView.js";

function stripTags(html: string): string {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();
}

const base = getDemoLeagueDetail(loadDemoState()).league;

function league(leagueId: string, name: string, commissionerUid = "u_other"): LeagueRecord {
  return { ...base, leagueId, name, commissionerUid, isDemo: false };
}

const threeLeagues = [
  league("lg_office", "Office Iron League", "u_me"),
  league("lg_family", "Family Step Cup"),
  league("lg_club", "Run Club Ladder"),
];

function renderSwitcher(props: Partial<Parameters<typeof LeagueSwitcher>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(LeagueSwitcher, {
      leagues: threeLeagues,
      activeLeagueId: "lg_family",
      currentUserId: "u_me",
      onSelect: vi.fn(),
      onJoinOrCreate: vi.fn(),
      ...props,
    }),
  );
}

function chipMarkup(html: string): string {
  const match = html.match(/<button[^>]*class="league-chip"[\s\S]*?<\/button>/);
  expect(match).not.toBeNull();
  return match?.[0] ?? "";
}

describe("LeagueSwitcher", () => {
  it("names the active league and shows the count and caret with 3 leagues", () => {
    const html = renderSwitcher();
    const chip = chipMarkup(html);
    expect(stripTags(chip)).toContain("Family Step Cup");
    expect(stripTags(chip)).not.toContain("Office Iron League");
    expect(chip).toContain("league-chip-count");
    expect(stripTags(chip)).toContain("3");
    expect(chip).toContain("▾");
    expect(chip).toContain('aria-haspopup="dialog"');
    expect(chip).toContain('aria-expanded="false"');
    // Sheet stays closed until tapped.
    expect(html).not.toContain('role="dialog"');
    // Not the commissioner of the active league -> no COMMISH stamp.
    expect(html).not.toContain("COMMISH");
  });

  it("lists every league with a check on the active one when the sheet is open", () => {
    const html = renderSwitcher({ defaultOpen: true });
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    for (const lg of threeLeagues) {
      expect(stripTags(html)).toContain(lg.name);
    }
    const rows = html.match(/<button[^>]*class="league-sheet-row"[^>]*>/g) ?? [];
    expect(rows).toHaveLength(3);
    const current = rows.filter((r) => r.includes('aria-current="true"'));
    expect(current).toHaveLength(1);
    const activeRow = html.match(
      /<button[^>]*class="league-sheet-row"[^>]*aria-current="true"[^>]*>[\s\S]*?<\/button>/,
    );
    expect(activeRow?.[0]).toContain("Family Step Cup");
    expect(activeRow?.[0]).toContain('aria-label="Current league"');
    expect(stripTags(html)).toContain("Join or create a league");
  });

  it("with 1 league: no caret or count, and offers Join or create another league", () => {
    const one = [threeLeagues[0] as LeagueRecord];
    const closed = renderSwitcher({ leagues: one, activeLeagueId: "lg_office" });
    const chip = chipMarkup(closed);
    expect(stripTags(chip)).toContain("Office Iron League");
    expect(chip).not.toContain("▾");
    expect(chip).not.toContain("league-chip-count");
    expect(chip).toContain("Join or create another league");
    expect(closed).toContain("COMMISH");

    const open = renderSwitcher({ leagues: one, activeLeagueId: "lg_office", defaultOpen: true });
    expect(stripTags(open)).toContain("Join or create another league");
    expect(open).toContain("league-sheet-join");
  });

  it("disables the chip while busy and renders nothing without leagues", () => {
    expect(chipMarkup(renderSwitcher({ disabled: true }))).toContain("disabled");
    expect(renderSwitcher({ leagues: [] })).toBe("");
  });

  it("falls back to the first league when the active id is not a membership", () => {
    const chip = chipMarkup(renderSwitcher({ activeLeagueId: "lg_demo" }));
    expect(stripTags(chip)).toContain("Office Iron League");
  });
});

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

function renderLeaguesHome(overrides: Record<string, unknown> = {}): string {
  const detail = getDemoLeagueDetail(loadDemoState());
  return renderToStaticMarkup(
    createElement(LeaguesView, {
      leagues: [],
      activeLeagueId: "lg_demo",
      detail,
      hasActiveLeague: false,
      syncVerified: true,
      invites: [],
      freshInviteCode: null,
      currentUserId: "u_me",
      isDemoSession: false,
      onSelectLeague: vi.fn(),
      onJumpToSettings: vi.fn(),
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
      ...overrides,
    }),
  );
}

describe("LeaguesView zero-league home", () => {
  it("shows join + create and a verified Your Sync strip linking to Settings", () => {
    const html = renderLeaguesHome({
      syncStatus: { ...unverified, verified: true, lastDeviceSyncAt: "2026-12-18T15:59:00.000Z" },
    });
    const text = stripTags(html);
    expect(text).toContain("Join Private League");
    expect(text).toContain("Create Private League");
    expect(html).toContain('class="sync-strip is-verified"');
    expect(text).toContain("Your Sync");
    expect(text).toContain("VERIFIED");
    expect(text).toContain("Last sync");
    expect(text).toContain("Open Settings");
    // No demo/sample league data pretending to be real.
    expect(text).not.toContain(getDemoLeagueDetail(loadDemoState()).league.name);
  });

  it("marks an unverified sync and has no strip once the user is in a league or in demo", () => {
    expect(stripTags(renderLeaguesHome({ syncStatus: unverified }))).toContain("NOT VERIFIED");
    expect(renderLeaguesHome({ syncStatus: unverified })).toContain("No sync yet");
    expect(renderLeaguesHome({})).not.toContain("sync-strip");
    expect(renderLeaguesHome({ syncStatus: unverified, isDemoSession: true })).not.toContain(
      "sync-strip",
    );
    expect(
      renderLeaguesHome({
        syncStatus: unverified,
        leagues: [threeLeagues[0]],
        activeLeagueId: "lg_office",
      }),
    ).not.toContain("sync-strip");
  });
});
