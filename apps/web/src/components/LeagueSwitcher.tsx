import { Check, Plus, Trophy, X } from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LeagueRecord } from "../lib/types.js";
import { useAccessibleModal } from "../lib/useAccessibleModal.js";
import { TeamShield } from "./TeamShield.js";

export interface LeagueSwitcherProps {
  leagues: readonly LeagueRecord[];
  activeLeagueId: string;
  /** Signed-in user's uid; used for the COMMISH stamp. */
  currentUserId: string;
  /** Disable the chip while busy or loading. */
  disabled?: boolean | undefined;
  onSelect: (leagueId: string) => void;
  onJoinOrCreate: () => void;
  /** Render with the sheet already open (used by SSR tests). */
  defaultOpen?: boolean | undefined;
}

/**
 * League context bar: a tappable chip naming the active league that opens an accessible bottom
 * sheet listing every league plus a "Join or create" route back to the Leagues home.
 */
export function LeagueSwitcher({
  leagues,
  activeLeagueId,
  currentUserId,
  disabled = false,
  onSelect,
  onJoinOrCreate,
  defaultOpen = false,
}: LeagueSwitcherProps) {
  const [open, setOpen] = useState<boolean>(defaultOpen);
  const sheetRef = useRef<HTMLElement>(null);
  const close = () => setOpen(false);
  useAccessibleModal(open, sheetRef, close);

  const active = leagues.find((lg) => lg.leagueId === activeLeagueId) ?? leagues[0];
  if (!active) {
    return null;
  }
  const count = leagues.length;
  const isMulti = count >= 2;
  const isCommish = Boolean(currentUserId) && active.commissionerUid === currentUserId;
  const joinLabel = isMulti ? "Join or create a league" : "Join or create another league";
  const chipLabel = isMulti
    ? `Current league: ${active.name}. Switch between ${count} leagues`
    : `Current league: ${active.name}. Join or create another league`;

  const sheet = open ? (
    <div className="modal-backdrop league-sheet-backdrop">
      <button
        type="button"
        className="modal-scrim-close"
        aria-label="Close league switcher"
        onClick={close}
      />
      <section
        ref={sheetRef}
        tabIndex={-1}
        className="modal-sheet league-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="league-sheet-title"
      >
        <div className="module-bar">
          <h2 id="league-sheet-title" className="module-bar-title">
            <Trophy size={16} aria-hidden="true" />
            {isMulti ? "Switch League" : "Your League"}
          </h2>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            aria-label="Close league switcher"
            onClick={close}
          >
            <X size={14} aria-hidden="true" />
            Close
          </button>
        </div>
        <ul className="league-sheet-list">
          {leagues.map((lg) => {
            const isActive = lg.leagueId === active.leagueId;
            const managers = lg.memberUids.length;
            return (
              <li key={lg.leagueId}>
                <button
                  type="button"
                  className="league-sheet-row"
                  aria-current={isActive ? "true" : undefined}
                  onClick={() => {
                    close();
                    if (!isActive) {
                      onSelect(lg.leagueId);
                    }
                  }}
                >
                  <TeamShield userId={lg.leagueId} displayName={lg.name} size="sm" />
                  <span className="league-sheet-row-text">
                    <span className="league-sheet-row-name">{lg.name}</span>
                    <span className="league-sheet-row-meta tabular">
                      {managers} {managers === 1 ? "manager" : "managers"}
                      {lg.commissionerUid === currentUserId ? " · Commissioner" : ""}
                    </span>
                  </span>
                  {isActive ? (
                    <Check
                      size={18}
                      className="league-sheet-row-check"
                      aria-label="Current league"
                    />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="league-sheet-footer">
          <button
            type="button"
            className="btn btn-secondary league-sheet-join"
            onClick={() => {
              close();
              onJoinOrCreate();
            }}
          >
            <Plus size={14} aria-hidden="true" />
            {joinLabel}
          </button>
        </div>
      </section>
    </div>
  ) : null;

  return (
    <div className="league-context-bar">
      <div className="league-context-inner">
        <button
          type="button"
          className="league-chip"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={chipLabel}
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          <TeamShield userId={active.leagueId} displayName={active.name} size="xs" />
          <span className="league-chip-name">{active.name}</span>
          {isMulti ? (
            <>
              <span className="league-chip-count tabular">{count}</span>
              <span className="league-chip-caret" aria-hidden="true">
                ▾
              </span>
            </>
          ) : null}
        </button>
        {isCommish ? <span className="stamp stamp-navy">COMMISH</span> : null}
      </div>
      {sheet && typeof document !== "undefined" ? createPortal(sheet, document.body) : sheet}
    </div>
  );
}
