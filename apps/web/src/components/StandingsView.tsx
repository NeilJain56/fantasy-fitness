import { LEAGUE_MEDIAN_OPPONENT_ID } from "@fantasy-fitness/scoring-engine";
import { Award, GitBranch } from "lucide-react";
import type { MemberProfile, StandingsResponse } from "../lib/types.js";

interface StandingsViewProps {
  standingsData: StandingsResponse;
  includeProvisional: boolean;
  onToggleProvisional: (next: boolean) => void;
  currentUserId: string;
  useLeagueMedian: boolean;
}

function displayNameFor(
  profiles: Record<string, MemberProfile>,
  userId: string | null | undefined,
): string {
  if (!userId) return "TBD";
  if (userId === LEAGUE_MEDIAN_OPPONENT_ID) return "League Median";
  return profiles[userId]?.displayName ?? userId;
}

export function StandingsView({
  standingsData,
  includeProvisional,
  onToggleProvisional,
  currentUserId,
  useLeagueMedian,
}: StandingsViewProps) {
  const playoffCutoff = standingsData.playoffBracket?.playoffTeams ?? 4;
  const championshipMatches =
    standingsData.playoffBracket?.matchups.filter((m) => m.bracket === "championship") ?? [];
  const toiletBowlMatches =
    standingsData.playoffBracket?.matchups.filter((m) => m.bracket === "toilet_bowl") ?? [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      <section className="card-elevated">
        <div className="section-header">
          <div>
            <h2 className="section-title">
              <Award size={18} aria-hidden="true" />
              League Standings
            </h2>
            <p className="muted small" style={{ margin: "4px 0 0" }}>
              Top {playoffCutoff} qualify for the Championship Bracket.{" "}
              {useLeagueMedian
                ? "Odd-player weeks add a League Median benchmark matchup."
                : "Pure head-to-head pairings each week."}
            </p>
          </div>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              cursor: "pointer",
              minHeight: "44px",
              padding: "6px 12px",
              borderRadius: "10px",
              background: "var(--bg-subtle)",
              border: "1px solid var(--border-subtle)",
              fontSize: "0.84rem",
              fontWeight: 700,
            }}
          >
            <input
              type="checkbox"
              checked={includeProvisional}
              onChange={(e) => onToggleProvisional(e.target.checked)}
            />
            Include Live Week Scores
          </label>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Seed</th>
                <th>Manager</th>
                <th>W-L-T</th>
                <th>Win %</th>
                <th>PF</th>
                <th>PA</th>
                <th>Diff</th>
                <th>Streak</th>
              </tr>
            </thead>
            <tbody>
              {standingsData.standings.map((row) => {
                const isSelf = row.userId === currentUserId;
                const isCutoffRow = row.rank === playoffCutoff;
                return (
                  <tr key={row.userId} className={isCutoffRow ? "playoff-cutoff" : undefined}>
                    <td className="tabular" style={{ fontWeight: 800 }}>
                      #{row.rank}
                    </td>
                    <td style={{ fontWeight: isSelf ? 800 : 600 }}>
                      {displayNameFor(standingsData.memberProfiles, row.userId)}{" "}
                      {isSelf ? <span className="badge badge-final">YOU</span> : null}
                    </td>
                    <td className="tabular">
                      {row.wins}-{row.losses}-{row.ties}
                    </td>
                    <td className="tabular">{(row.winPct * 100).toFixed(0)}%</td>
                    <td className="tabular">{row.pointsFor.toFixed(1)}</td>
                    <td className="tabular">{row.pointsAgainst.toFixed(1)}</td>
                    <td
                      className="tabular"
                      style={{ color: row.pointDiff >= 0 ? "#34d399" : "#fb7185" }}
                    >
                      {row.pointDiff >= 0 ? "+" : ""}
                      {row.pointDiff.toFixed(1)}
                    </td>
                    <td>{row.streak || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {standingsData.playoffBracket ? (
        <div className="grid-2">
          <section className="card">
            <div className="section-header">
              <h3 className="section-title">
                <GitBranch size={17} aria-hidden="true" />
                Championship Bracket
              </h3>
              <span className="badge badge-final">
                Weeks {standingsData.playoffBracket.startWeek}–
                {standingsData.playoffBracket.endWeek}
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {championshipMatches.map((pm) => (
                <div
                  key={pm.matchupId}
                  style={{
                    padding: "12px",
                    borderRadius: "10px",
                    background: "var(--bg-subtle)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <div className="small muted" style={{ marginBottom: "6px" }}>
                    Week {pm.weekNumber} · {pm.label}
                  </div>
                  {pm.byeUserId ? (
                    <div style={{ fontWeight: 700 }}>
                      #{pm.homeSeed} {displayNameFor(standingsData.memberProfiles, pm.byeUserId)}{" "}
                      <span className="badge badge-sky">FIRST-ROUND BYE</span>
                    </div>
                  ) : (
                    <div style={{ fontWeight: 700 }}>
                      {pm.homeSeed ? `#${pm.homeSeed} ` : ""}
                      {displayNameFor(standingsData.memberProfiles, pm.homeUserId)} vs{" "}
                      {pm.awaySeed ? `#${pm.awaySeed} ` : ""}
                      {displayNameFor(standingsData.memberProfiles, pm.awayUserId)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="card">
            <div className="section-header">
              <h3 className="section-title">Toilet Bowl Consolation</h3>
              <span className="badge badge-correcting">Consolation</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {toiletBowlMatches.length === 0 ? (
                <p className="muted small">
                  All managers currently qualify for the championship bracket.
                </p>
              ) : (
                toiletBowlMatches.map((pm) => (
                  <div
                    key={pm.matchupId}
                    style={{
                      padding: "12px",
                      borderRadius: "10px",
                      background: "var(--bg-subtle)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div className="small muted" style={{ marginBottom: "6px" }}>
                      Week {pm.weekNumber} · {pm.label}
                    </div>
                    <div style={{ fontWeight: 700 }}>
                      {pm.homeSeed ? `#${pm.homeSeed} ` : ""}
                      {displayNameFor(standingsData.memberProfiles, pm.homeUserId)} vs{" "}
                      {pm.awaySeed ? `#${pm.awaySeed} ` : ""}
                      {displayNameFor(standingsData.memberProfiles, pm.awayUserId)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
