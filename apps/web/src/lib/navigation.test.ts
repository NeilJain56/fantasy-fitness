import { describe, expect, it } from "vitest";
import * as navigation from "./navigation.js";
import {
  coerceTab,
  computeVisibleTabs,
  DEMO_MOBILE_TABS,
  DEMO_TABS,
  landingTab,
  type NavInput,
} from "./navigation.js";
import type { AppTab } from "./types.js";

const ALL_TABS: AppTab[] = ["leagues", "matchup", "ally-sync", "standings", "settings"];

function input(overrides: Partial<NavInput> = {}): NavInput {
  return {
    mode: "app",
    isNative: true,
    signedIn: true,
    leagueCount: 0,
    workspaceLoading: false,
    ...overrides,
  };
}

const ids = (i: NavInput) => computeVisibleTabs(i).map((t) => t.id);

describe("computeVisibleTabs", () => {
  it("shows exactly Leagues + Settings for a settled zero-league app user", () => {
    expect(ids(input({ leagueCount: 0 }))).toEqual(["leagues", "settings"]);
    for (const hidden of ["matchup", "standings", "ally-sync"] as const) {
      expect(ids(input({ leagueCount: 0 }))).not.toContain(hidden);
    }
  });

  it.each([1, 3])("shows all five tabs with Matchup first at %i league(s)", (leagueCount) => {
    const tabs = computeVisibleTabs(input({ leagueCount }));
    expect(tabs.map((t) => t.id)).toEqual([
      "matchup",
      "standings",
      "ally-sync",
      "leagues",
      "settings",
    ]);
    expect(tabs.find((t) => t.id === "ally-sync")?.label).toBe("Roster & Ally");
    expect(tabs.find((t) => t.id === "ally-sync")?.mobileLabel).toBe("Ally");
  });

  it("keeps Settings visible in every non-demo-web state", () => {
    for (const mode of ["app", "web-viewer"] as const) {
      for (const leagueCount of [0, 1, 3]) {
        for (const workspaceLoading of [false, true]) {
          expect(
            ids(input({ mode, leagueCount, workspaceLoading, isNative: mode === "app" })),
          ).toContain("settings");
        }
      }
    }
    expect(ids(input({ mode: "demo-host", isNative: true }))).toContain("settings");
  });

  it("web viewer with zero leagues shows Leagues + Account (label preserved)", () => {
    const tabs = computeVisibleTabs(input({ mode: "web-viewer", isNative: false, leagueCount: 0 }));
    expect(tabs.map((t) => t.id)).toEqual(["leagues", "settings"]);
    expect(tabs.find((t) => t.id === "settings")?.mobileLabel).toBe("Account");
  });

  it("web viewer in a league shows the full ledger set", () => {
    const tabs = computeVisibleTabs(input({ mode: "web-viewer", isNative: false, leagueCount: 2 }));
    expect(tabs.map((t) => t.mobileLabel)).toEqual([
      "Matchup",
      "Standings",
      "Ledger",
      "Leagues",
      "Account",
    ]);
  });

  it("leaves the tab set unchanged while zero leagues are still loading", () => {
    const loading = ids(input({ leagueCount: 0, workspaceLoading: true }));
    expect(loading).toEqual(ids(input({ leagueCount: 1 })));
    expect(loading).toContain("matchup");
  });

  it("demo host output deep-equals the legacy demo tab arrays", () => {
    for (const leagueCount of [0, 1, 3]) {
      for (const signedIn of [false, true]) {
        expect(
          computeVisibleTabs(input({ mode: "demo-host", isNative: false, leagueCount, signedIn })),
        ).toEqual([
          { id: "matchup", label: "Matchup", mobileLabel: "Matchup" },
          { id: "ally-sync", label: "Roster & Sync", mobileLabel: "Roster" },
          { id: "standings", label: "Standings", mobileLabel: "Standings" },
          { id: "leagues", label: "League", mobileLabel: "League" },
        ]);
        expect(
          computeVisibleTabs(input({ mode: "demo-host", isNative: true, leagueCount, signedIn })),
        ).toEqual([...DEMO_TABS, { id: "settings", label: "Settings", mobileLabel: "Settings" }]);
      }
    }
    expect(DEMO_MOBILE_TABS).toHaveLength(5);
  });
});

describe("coerceTab", () => {
  it("sends a hidden league tab to Leagues at zero leagues", () => {
    expect(coerceTab("standings", input({ leagueCount: 0 }))).toBe("leagues");
    expect(coerceTab("matchup", input({ leagueCount: 0 }))).toBe("leagues");
    expect(coerceTab("ally-sync", input({ leagueCount: 0 }))).toBe("leagues");
    expect(coerceTab("settings", input({ leagueCount: 0 }))).toBe("settings");
  });

  it("keeps visible tabs untouched", () => {
    expect(coerceTab("standings", input({ leagueCount: 3 }))).toBe("standings");
    expect(coerceTab("matchup", input({ leagueCount: 0, workspaceLoading: true }))).toBe("matchup");
  });

  it("maps demo web settings to ally-sync but keeps settings on demo native", () => {
    expect(coerceTab("settings", input({ mode: "demo-host", isNative: false }))).toBe("ally-sync");
    expect(coerceTab("settings", input({ mode: "demo-host", isNative: true }))).toBe("settings");
  });

  it("is idempotent across every mode, count, and tab", () => {
    for (const mode of ["app", "web-viewer", "demo-host"] as const) {
      for (const isNative of [false, true]) {
        for (const leagueCount of [0, 1, 3]) {
          for (const workspaceLoading of [false, true]) {
            const i = input({ mode, isNative, leagueCount, workspaceLoading });
            for (const tab of ALL_TABS) {
              const once = coerceTab(tab, i);
              expect(coerceTab(once, i)).toBe(once);
              expect(computeVisibleTabs(i).some((t) => t.id === once)).toBe(true);
            }
          }
        }
      }
    }
  });
});

describe("landingTab", () => {
  it("lands on Matchup with leagues and Leagues without", () => {
    expect(landingTab(null, input({ leagueCount: 1 }))).toBe("matchup");
    expect(landingTab(null, input({ leagueCount: 3 }))).toBe("matchup");
    expect(landingTab(null, input({ leagueCount: 0 }))).toBe("leagues");
    expect(landingTab(null, input({ mode: "demo-host", leagueCount: 0 }))).toBe("matchup");
  });

  it("honors a valid URL tab", () => {
    expect(landingTab("settings", input({ leagueCount: 0 }))).toBe("settings");
    expect(landingTab("standings", input({ leagueCount: 2 }))).toBe("standings");
    expect(landingTab("standings", input({ leagueCount: 0 }))).toBe("leagues");
  });

  it("preserves base tabs while signed out so URL deep-link tabs survive sign-in", () => {
    expect(computeVisibleTabs(input({ signedIn: false, leagueCount: 0 })).map((t) => t.id)).toEqual(
      ["matchup", "standings", "ally-sync", "leagues", "settings"],
    );
    expect(
      computeVisibleTabs(
        input({ mode: "web-viewer", isNative: false, signedIn: false, leagueCount: 0 }),
      ).map((t) => t.id),
    ).toEqual(["matchup", "standings", "ally-sync", "leagues", "settings"]);
  });
});

describe("League tab is the only league switcher", () => {
  it("exports no header league-toggle helper", () => {
    expect("shouldShowLeagueSwitcher" in navigation).toBe(false);
  });

  it("keeps a Leagues tab in every signed-in mode, including with zero leagues", () => {
    for (const leagueCount of [0, 1, 3]) {
      const app = computeVisibleTabs(input({ leagueCount }));
      expect(app.find((t) => t.id === "leagues")).toMatchObject({
        label: "Leagues",
        mobileLabel: "Leagues",
      });
      const viewer = computeVisibleTabs(
        input({ mode: "web-viewer", isNative: false, leagueCount }),
      );
      expect(viewer.some((t) => t.id === "leagues")).toBe(true);
    }
  });
});
