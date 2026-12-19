import type { AppTab } from "./types.js";

/**
 * League-aware navigation helpers (see docs/specs/league-aware-navigation.md).
 *
 * Pure functions only: no React, storage, or network access, so every rule can be unit tested.
 */

export interface NavTab {
  id: AppTab;
  label: string;
  mobileLabel: string;
}

/**
 * `demo-host`: the interactive demo sandbox host (web or native-on-demo).
 * `web-viewer`: the read-only production web scoreboard.
 * `app`: native shell, localhost `?platform=` preview, and the staging mock-watch preview.
 */
export type NavMode = "demo-host" | "web-viewer" | "app";

export interface NavInput {
  mode: NavMode;
  /** Native shell (or a native preview); only changes the demo-host tab set. */
  isNative: boolean;
  signedIn: boolean;
  /** Number of real (non-demo) leagues the signed-in user belongs to. */
  leagueCount: number;
  /** True while the league list has not settled yet for the current user. */
  workspaceLoading: boolean;
}

export const DEMO_TABS: readonly NavTab[] = [
  { id: "matchup", label: "Matchup", mobileLabel: "Matchup" },
  { id: "ally-sync", label: "Roster & Sync", mobileLabel: "Roster" },
  { id: "standings", label: "Standings", mobileLabel: "Standings" },
  { id: "leagues", label: "League", mobileLabel: "League" },
];

export const DEMO_MOBILE_TABS: readonly NavTab[] = [
  { id: "matchup", label: "Matchup", mobileLabel: "Matchup" },
  { id: "ally-sync", label: "Roster & Sync", mobileLabel: "Roster" },
  { id: "standings", label: "Standings", mobileLabel: "Standings" },
  { id: "leagues", label: "League", mobileLabel: "League" },
  { id: "settings", label: "Settings", mobileLabel: "Settings" },
];

/** Production app order when in a league: Matchup · Standings · Ally · Leagues · Settings. */
export const PROD_TABS: readonly NavTab[] = [
  { id: "matchup", label: "Matchup", mobileLabel: "Matchup" },
  { id: "standings", label: "Standings", mobileLabel: "Standings" },
  { id: "ally-sync", label: "Roster & Ally", mobileLabel: "Ally" },
  { id: "leagues", label: "My Leagues", mobileLabel: "Leagues" },
  { id: "settings", label: "Settings", mobileLabel: "Settings" },
];

export const WEB_VIEWER_TABS: readonly NavTab[] = [
  { id: "matchup", label: "Matchup", mobileLabel: "Matchup" },
  { id: "standings", label: "Standings", mobileLabel: "Standings" },
  { id: "ally-sync", label: "Roster & Ledger", mobileLabel: "Ledger" },
  { id: "leagues", label: "My Leagues", mobileLabel: "Leagues" },
  { id: "settings", label: "Watch & Account", mobileLabel: "Account" },
];

/** Tabs that only make sense inside a league. */
const LEAGUE_SCOPED_TABS: ReadonlySet<AppTab> = new Set<AppTab>([
  "matchup",
  "standings",
  "ally-sync",
]);

function hasSettledZeroLeagues(input: NavInput): boolean {
  return input.signedIn && !input.workspaceLoading && input.leagueCount <= 0;
}

export function computeVisibleTabs(input: NavInput): readonly NavTab[] {
  if (input.mode === "demo-host") {
    return input.isNative ? DEMO_MOBILE_TABS : DEMO_TABS;
  }
  const base = input.mode === "web-viewer" ? WEB_VIEWER_TABS : PROD_TABS;
  if (!hasSettledZeroLeagues(input)) {
    return base;
  }
  return base.filter((t) => !LEAGUE_SCOPED_TABS.has(t.id));
}

/**
 * Returns a tab that is guaranteed to be visible for `input`. Idempotent:
 * `coerceTab(coerceTab(t, i), i) === coerceTab(t, i)`.
 */
export function coerceTab(tab: AppTab, input: NavInput): AppTab {
  // Demo web has no Settings tab; the sync hub lives inside Roster & Sync.
  const candidate: AppTab =
    input.mode === "demo-host" && !input.isNative && tab === "settings" ? "ally-sync" : tab;
  const visible = computeVisibleTabs(input);
  if (visible.some((t) => t.id === candidate)) {
    return candidate;
  }
  return visible.some((t) => t.id === "leagues") ? "leagues" : (visible[0]?.id ?? "leagues");
}

/** Where to land: a valid URL tab (coerced to a visible one), else Matchup with ≥1 league, else Leagues. */
export function landingTab(urlTab: AppTab | null | undefined, input: NavInput): AppTab {
  if (urlTab) {
    return coerceTab(urlTab, input);
  }
  if (input.mode === "demo-host") {
    return "matchup";
  }
  return input.leagueCount > 0 ? "matchup" : "leagues";
}

export function shouldShowLeagueSwitcher(input: NavInput): boolean {
  return input.mode !== "demo-host" && input.signedIn && input.leagueCount >= 1;
}
