import { ArrowLeft } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { type LeagueSubTab, leagueSubTabs } from "../lib/navigation.js";

export type LeagueRole = "commissioner" | "manager" | "demo";

export interface LeagueDetailViewProps {
  leagueName: string;
  role: LeagueRole;
  /** Shows the commissioner-only Manage sub-tab. */
  showManage: boolean;
  activeSubTab: LeagueSubTab;
  onSelectSubTab: (tab: LeagueSubTab) => void;
  onBack: () => void;
  /** Content of the active sub-tab (Matchup, Standings, Ally, or Manage). */
  children?: ReactNode;
}

const ROLE_STAMP: Record<LeagueRole, { label: string; className: string }> = {
  commissioner: { label: "COMMISSIONER", className: "stamp stamp-navy" },
  manager: { label: "MANAGER", className: "stamp stamp-upcoming" },
  demo: { label: "DEMO", className: "stamp stamp-navy" },
};

/**
 * One league's page, opened from the Leagues list (docs/specs/league-page-two-tabs.md):
 * "← Leagues" back button, league name, role stamp, and Matchup · Standings · Ally (· Manage)
 * sub-tabs. It is still under the Leagues bottom tab.
 */
export function LeagueDetailView({
  leagueName,
  role,
  showManage,
  activeSubTab,
  onSelectSubTab,
  onBack,
  children,
}: LeagueDetailViewProps) {
  const tabs = leagueSubTabs(showManage);
  const current = tabs.some((t) => t.id === activeSubTab) ? activeSubTab : "matchup";
  const stamp = ROLE_STAMP[role];

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") {
      return;
    }
    e.preventDefault();
    const idx = tabs.findIndex((t) => t.id === current);
    const nextIdx =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? tabs.length - 1
          : (idx + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    const next = tabs[nextIdx];
    if (next) {
      onSelectSubTab(next.id);
      if (typeof document !== "undefined") {
        document.getElementById(`league-subtab-${next.id}`)?.focus();
      }
    }
  }

  return (
    <div className="league-page">
      <header className="league-page-header">
        <button type="button" className="league-page-back" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          Leagues
        </button>
        <div className="league-page-title-row">
          <h2 className="league-page-title">{leagueName}</h2>
          <span className={stamp.className}>{stamp.label}</span>
        </div>
      </header>

      <div
        className="league-subtabs"
        role="tablist"
        aria-label={`${leagueName} sections`}
        onKeyDown={handleKeyDown}
      >
        {tabs.map((t) => {
          const selected = t.id === current;
          return (
            <button
              key={t.id}
              id={`league-subtab-${t.id}`}
              type="button"
              role="tab"
              className="league-subtab"
              aria-selected={selected}
              aria-controls="league-subtab-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => onSelectSubTab(t.id)}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      <div
        id="league-subtab-panel"
        className="league-subtab-panel"
        role="tabpanel"
        aria-labelledby={`league-subtab-${current}`}
      >
        {children}
      </div>
    </div>
  );
}
