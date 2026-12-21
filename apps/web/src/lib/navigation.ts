import type { AppTab } from "./types.js";

/**
 * Two-tab navigation helpers (see docs/specs/league-page-two-tabs.md).
 *
 * Every mode shows exactly two primary tabs: Leagues and Settings. Matchup, Standings, and Ally
 * live inside a league page (sub-tabs) that opens from the Leagues list. Legacy tab ids
 * (`matchup`, `standings`, `ally-sync`) still parse from old deep links and coerce to Leagues.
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
  /** Native shell (or a native preview). Kept for callers; the tab set no longer depends on it. */
  isNative: boolean;
  signedIn: boolean;
  /** Number of real (non-demo) leagues the signed-in user belongs to. */
  leagueCount: number;
  /** True while the league list has not settled yet for the current user. */
  workspaceLoading: boolean;
}

/** Native app, localhost preview, and demo host: Leagues · Settings. */
export const APP_TABS: readonly NavTab[] = [
  { id: "leagues", label: "Leagues", mobileLabel: "Leagues" },
  { id: "settings", label: "Settings", mobileLabel: "Settings" },
];

/** Read-only web viewer keeps its "Account" label for Settings. */
export const WEB_VIEWER_TABS: readonly NavTab[] = [
  { id: "leagues", label: "Leagues", mobileLabel: "Leagues" },
  { id: "settings", label: "Watch & Account", mobileLabel: "Account" },
];

/** Legacy top-level tabs that now live inside the league page. */
export const LEGACY_LEAGUE_TABS: ReadonlySet<AppTab> = new Set<AppTab>([
  "matchup",
  "standings",
  "ally-sync",
]);

export function computeVisibleTabs(input: NavInput): readonly NavTab[] {
  return input.mode === "web-viewer" ? WEB_VIEWER_TABS : APP_TABS;
}

/**
 * Returns a tab that is guaranteed to be visible for `input`: Settings stays Settings, everything
 * else (including legacy matchup / standings / ally-sync deep links) becomes Leagues. Idempotent.
 */
export function coerceTab(tab: AppTab, input: NavInput): AppTab {
  const visible = computeVisibleTabs(input);
  return visible.some((t) => t.id === tab) ? tab : "leagues";
}

/**
 * Where to land on app open: always the Leagues list (never auto-open a league, even with exactly
 * one), unless the URL explicitly asks for Settings.
 */
export function landingTab(urlTab: AppTab | null | undefined, input: NavInput): AppTab {
  return urlTab ? coerceTab(urlTab, input) : "leagues";
}

/** Sub-tabs inside a league page. `manage` is commissioner-only. */
export type LeagueSubTab = "matchup" | "standings" | "ally" | "manage";

export interface LeagueSubTabDef {
  id: LeagueSubTab;
  label: string;
}

export function leagueSubTabs(showManage: boolean): readonly LeagueSubTabDef[] {
  const base: LeagueSubTabDef[] = [
    { id: "matchup", label: "Matchup" },
    { id: "standings", label: "Standings" },
    { id: "ally", label: "Ally" },
  ];
  return showManage ? [...base, { id: "manage", label: "Manage" }] : base;
}

/** A sub-tab that exists for this viewer (Manage falls back to Matchup for non-commissioners). */
export function coerceLeagueSubTab(tab: LeagueSubTab, showManage: boolean): LeagueSubTab {
  return leagueSubTabs(showManage).some((t) => t.id === tab) ? tab : "matchup";
}
