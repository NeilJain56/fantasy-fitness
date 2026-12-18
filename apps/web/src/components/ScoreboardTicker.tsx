import { ChevronLeft, ChevronRight } from "lucide-react";
import type { MatchupsResponse, MemberProfile } from "../lib/types.js";
import { TeamShield } from "./TeamShield.js";

interface ScoreboardTickerProps {
  selectedWeek: number;
  totalWeeks: number;
  matchupsData: MatchupsResponse;
  memberProfiles: Record<string, MemberProfile>;
  currentUserId: string;
  onSelectWeek: (weekNumber: number) => void;
  onJumpToMatchup: () => void;
}

function shortTeamLabel(
  profiles: Record<string, MemberProfile>,
  userId: string,
  isMedian: boolean,
): string {
  if (isMedian) {
    return "League Median";
  }
  const raw = profiles[userId]?.displayName ?? userId;
  return raw.replace(/\s*\([^)]*\)\s*/g, "").trim() || raw;
}

function statusMeta(status: string): { label: string; color: string } {
  if (status === "live") return { label: "LIVE", color: "#CC0000" };
  if (status === "final") return { label: "FINAL", color: "#157347" };
  if (status === "correcting") return { label: "CORR", color: "#B45309" };
  return { label: "SCHED", color: "#4B5563" };
}

export function ScoreboardTicker({
  selectedWeek,
  totalWeeks,
  matchupsData,
  memberProfiles,
  currentUserId,
  onSelectWeek,
  onJumpToMatchup,
}: ScoreboardTickerProps) {
  const profiles = matchupsData.memberProfiles ?? memberProfiles;

  return (
    <section className="ticker-bar" aria-label="League scoreboard ticker">
      <div className="ticker-inner">
        <div className="ticker-controls">
          <button
            type="button"
            className="ticker-nav-btn"
            aria-label="Previous week"
            disabled={selectedWeek <= 1}
            onClick={() => onSelectWeek(selectedWeek - 1)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span className="ticker-week-tag tabular">WK {selectedWeek}</span>
          <button
            type="button"
            className="ticker-nav-btn"
            aria-label="Next week"
            disabled={selectedWeek >= totalWeeks}
            onClick={() => onSelectWeek(selectedWeek + 1)}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="ticker-track">
          {matchupsData.schedulePending || matchupsData.matchups.length === 0 ? (
            <div className="ticker-empty">
              Schedule pending — invite teammates to activate Week {selectedWeek} scoreboard ticker.
            </div>
          ) : (
            matchupsData.matchups.map((m) => {
              const isMine = m.home.userId === currentUserId || m.away.userId === currentUserId;
              const homeName = shortTeamLabel(profiles, m.home.userId, m.home.isLeagueMedian);
              const awayName = shortTeamLabel(profiles, m.away.userId, m.away.isLeagueMedian);
              const homeLeading = m.home.totalPoints > m.away.totalPoints;
              const awayLeading = m.away.totalPoints > m.home.totalPoints;
              const meta = statusMeta(m.status);

              return (
                <button
                  key={`${m.weekNumber}-${m.home.userId}-${m.away.userId}`}
                  type="button"
                  className={`ticker-game${isMine ? " is-mine" : ""}`}
                  onClick={onJumpToMatchup}
                >
                  <div className="ticker-game-meta">
                    <span style={{ color: meta.color }}>{meta.label}</span>
                    {isMine ? <span style={{ color: "var(--navy)" }}>YOUR MATCHUP</span> : null}
                  </div>
                  <div className={`ticker-side${homeLeading ? " is-leading" : ""}`}>
                    <span className="ticker-side-name">
                      <TeamShield
                        userId={m.home.userId}
                        displayName={homeName}
                        size="xs"
                        isLeagueMedian={m.home.isLeagueMedian}
                      />
                      <span>{homeName}</span>
                    </span>
                    <span className="ticker-side-score tabular">
                      {m.home.totalPoints.toFixed(1)}
                    </span>
                  </div>
                  <div className={`ticker-side${awayLeading ? " is-leading" : ""}`}>
                    <span className="ticker-side-name">
                      <TeamShield
                        userId={m.away.userId}
                        displayName={awayName}
                        size="xs"
                        isLeagueMedian={m.away.isLeagueMedian}
                      />
                      <span>{awayName}</span>
                    </span>
                    <span className="ticker-side-score tabular">
                      {m.away.totalPoints.toFixed(1)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
