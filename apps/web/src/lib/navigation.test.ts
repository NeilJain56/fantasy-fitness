import { describe, expect, it } from "vitest";
import * as navigation from "./navigation.js";
import {
  coerceLeagueSubTab,
  coerceTab,
  computeVisibleTabs,
  type LeagueSubTab,
  landingTab,
  leagueSubTabs,
  type NavInput,
} from "./navigation.js";
import type { AppTab } from "./types.js";

const ALL_TABS: AppTab[] = ["leagues", "matchup", "ally-sync", "standings", "settings"];
const MODES = ["app", "web-viewer", "demo-host"] as const;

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

/** Every combination of mode / native / signed-in / league count / loading. */
function allInputs(): NavInput[] {
  const out: NavInput[] = [];
  for (const mode of MODES) {
    for (const isNative of [false, true]) {
      for (const signedIn of [false, true]) {
        for (const leagueCount of [0, 1, 3]) {
          for (const workspaceLoading of [false, true]) {
            out.push({ mode, isNative, signedIn, leagueCount, workspaceLoading });
          }
        }
      }
    }
  }
  return out;
}

const ids = (i: NavInput) => computeVisibleTabs(i).map((t) => t.id);

describe("computeVisibleTabs: exactly two tabs everywhere", () => {
  it("shows only Leagues + Settings in every mode, league count, and loading state", () => {
    for (const i of allInputs()) {
      expect(ids(i), JSON.stringify(i)).toEqual(["leagues", "settings"]);
    }
  });

  it("never shows the old matchup / standings / ally-sync top-level tabs", () => {
    for (const i of allInputs()) {
      for (const hidden of ["matchup", "standings", "ally-sync"] as const) {
        expect(ids(i)).not.toContain(hidden);
      }
    }
  });

  it("keeps the app labels and the web viewer's Account label", () => {
    expect(computeVisibleTabs(input({ leagueCount: 2 }))).toEqual([
      { id: "leagues", label: "Leagues", mobileLabel: "Leagues" },
      { id: "settings", label: "Settings", mobileLabel: "Settings" },
    ]);
    const viewer = computeVisibleTabs(input({ mode: "web-viewer", isNative: false }));
    expect(viewer.map((t) => t.mobileLabel)).toEqual(["Leagues", "Account"]);
    const demoWeb = computeVisibleTabs(input({ mode: "demo-host", isNative: false }));
    expect(demoWeb.map((t) => t.label)).toEqual(["Leagues", "Settings"]);
  });

  it("no longer exports the five-tab / demo tab arrays", () => {
    for (const name of ["PROD_TABS", "DEMO_TABS", "DEMO_MOBILE_TABS"]) {
      expect(name in navigation, name).toBe(false);
    }
    expect("shouldShowLeagueSwitcher" in navigation).toBe(false);
  });
});

describe("coerceTab: old deep links land on the Leagues list", () => {
  it.each(["matchup", "standings", "ally-sync"] as const)("coerces ?tab=%s to leagues", (tab) => {
    for (const i of allInputs()) {
      expect(coerceTab(tab, i)).toBe("leagues");
    }
  });

  it("keeps Leagues and Settings untouched (including demo web Settings)", () => {
    for (const i of allInputs()) {
      expect(coerceTab("leagues", i)).toBe("leagues");
      expect(coerceTab("settings", i)).toBe("settings");
    }
  });

  it("is idempotent and always returns a visible tab", () => {
    for (const i of allInputs()) {
      for (const tab of ALL_TABS) {
        const once = coerceTab(tab, i);
        expect(coerceTab(once, i)).toBe(once);
        expect(computeVisibleTabs(i).some((t) => t.id === once)).toBe(true);
      }
    }
  });
});

describe("landingTab: always the Leagues list", () => {
  it("lands on Leagues with zero, one, or many leagues in every mode", () => {
    for (const i of allInputs()) {
      expect(landingTab(null, i)).toBe("leagues");
      expect(landingTab(undefined, i)).toBe("leagues");
    }
    expect(landingTab(null, input({ leagueCount: 1 }))).toBe("leagues");
  });

  it("honors ?tab=settings and coerces legacy league tabs to Leagues", () => {
    expect(landingTab("settings", input({ leagueCount: 1 }))).toBe("settings");
    expect(landingTab("matchup", input({ leagueCount: 1 }))).toBe("leagues");
    expect(landingTab("standings", input({ mode: "web-viewer", leagueCount: 2 }))).toBe("leagues");
    expect(landingTab("ally-sync", input({ mode: "demo-host", isNative: false }))).toBe("leagues");
  });
});

describe("league page sub-tabs", () => {
  it("is Matchup · Standings · Ally, plus Manage only for the commissioner", () => {
    expect(leagueSubTabs(false).map((t) => t.label)).toEqual(["Matchup", "Standings", "Ally"]);
    expect(leagueSubTabs(true).map((t) => t.label)).toEqual([
      "Matchup",
      "Standings",
      "Ally",
      "Manage",
    ]);
  });

  it("coerces Manage to Matchup for non-commissioners and keeps valid sub-tabs", () => {
    expect(coerceLeagueSubTab("manage", false)).toBe("matchup");
    expect(coerceLeagueSubTab("manage", true)).toBe("manage");
    for (const tab of ["matchup", "standings", "ally"] as LeagueSubTab[]) {
      expect(coerceLeagueSubTab(tab, false)).toBe(tab);
    }
  });
});
