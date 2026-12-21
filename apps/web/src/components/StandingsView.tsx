import {
  LEAGUE_MEDIAN_OPPONENT_ID,
  type PlayoffSeedMatchup,
} from "@fantasy-fitness/scoring-engine";
import { Award, GitBranch } from "lucide-react";
import { Fragment } from "react";
import type { MemberProfile, StandingsResponse } from "../lib/types.js";
import { TeamShield } from "./TeamShield.js";

interface StandingsViewProps {
  standingsData: StandingsResponse;
  includeProvisional: boolean;
  onToggleProvisional: (next: boolean) => void;
  currentUserId: string;
  useLeagueMedian: boolean;
  consolationBracketName?: string | undefined;
}

export function isUnresolvedBracketBye(pm: PlayoffSeedMatchup): pm is PlayoffSeedMatchup & {
  byeUserId: string;
} {
  return Boolean(pm.byeUserId && !pm.awayUserId);
}

function displayNameFor(
  profiles: Record<string, MemberProfile>,
  userId: string | null | undefined,
): string {
  if (!userId) return "TBD";
  if (userId === LEAGUE_MEDIAN_OPPONENT_ID) return "League Median";
  return profiles[userId]?.displayName ?? userId;
}

function renderBracketMatchupCard(pm: PlayoffSeedMatchup, profiles: Record<string, MemberProfile>) {
  const homeName = displayNameFor(profiles, pm.homeUserId);
  const awayName = displayNameFor(profiles, pm.awayUserId);
  const byeName = displayNameFor(profiles, pm.byeUserId);
  const unresolvedBye = isUnresolvedBracketBye(pm);

  return (
    <div key={pm.matchupId} className="bracket-match">
      <div
        className="small muted tabular"
        style={{
          marginBottom: "6px",
          fontWeight: 700,
          textTransform: "var(--caps)" as "uppercase",
          letterSpacing: "calc(0.04em * var(--tracking))",
          fontSize: "0.72rem",
        }}
      >
        Week {pm.weekNumber} · {pm.label}
      </div>
      {unresolvedBye ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            flexWrap: "wrap",
            fontWeight: 700,
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "7px" }}>
            <TeamShield userId={pm.byeUserId} displayName={byeName} size="xs" />
            {pm.homeSeed ? <span className="tabular">#{pm.homeSeed}</span> : null} {byeName}
          </span>
          <span className="stamp stamp-navy">FIRST-ROUND BYE</span>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "7px",
              fontWeight: 700,
            }}
          >
            {pm.homeUserId ? (
              <TeamShield userId={pm.homeUserId} displayName={homeName} size="xs" />
            ) : null}
            <span>
              {pm.homeSeed ? <span className="tabular">#{pm.homeSeed} </span> : null}
              {homeName}
            </span>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "7px",
              fontWeight: 700,
            }}
          >
            {pm.awayUserId ? (
              <TeamShield userId={pm.awayUserId} displayName={awayName} size="xs" />
            ) : null}
            <span>
              {pm.awaySeed ? <span className="tabular">#{pm.awaySeed} </span> : null}
              {awayName}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export function StandingsView({
  standingsData,
  includeProvisional,
  onToggleProvisional,
  currentUserId,
  useLeagueMedian,
  consolationBracketName,
}: StandingsViewProps) {
  const playoffCutoff = standingsData.playoffBracket?.playoffTeams ?? 4;
  const championshipMatches =
    standingsData.playoffBracket?.matchups.filter((m) => m.bracket === "championship") ?? [];
  const consolationMatches =
    standingsData.playoffBracket?.matchups.filter((m) => m.bracket === "toilet_bowl") ?? [];
  const consolationTitle =
    standingsData.consolationBracketName?.trim() ||
    consolationBracketName?.trim() ||
    "Redemption Cup";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="module">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <Award size={16} aria-hidden="true" />
            League Standings
          </h2>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              cursor: "pointer",
              minHeight: "44px",
              padding: "4px 11px",
              borderRadius: "var(--radius-sm)",
              background: "var(--bg-surface)",
              border: "1px solid var(--border-strong)",
              color: "var(--ink-primary)",
              fontSize: "0.8rem",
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
        <div className="module-subbar">
          <span>
            Top {playoffCutoff} qualify for the Championship Bracket.{" "}
            {useLeagueMedian
              ? "Odd-player weeks add a League Median benchmark matchup."
              : "Pure head-to-head pairings each week."}
          </span>
          <span className="stamp stamp-turf tabular">Top {playoffCutoff} Playoff Seeds</span>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>RK</th>
                <th>Team</th>
                <th className="num">W-L-T</th>
                <th className="num col-optional">Win %</th>
                <th className="num">PF</th>
                <th className="num col-optional">PA</th>
                <th className="num col-optional">Diff</th>
                <th className="num col-optional">Strk</th>
              </tr>
            </thead>
            <tbody>
              {standingsData.standings.map((row) => {
                const isSelf = row.userId === currentUserId;
                const isPlayoffSeed = row.rank <= playoffCutoff;
                const showCutoffDivider =
                  row.rank === playoffCutoff && standingsData.standings.length > playoffCutoff;
                const teamName = displayNameFor(standingsData.memberProfiles, row.userId);
                const rowClasses = [isPlayoffSeed ? "row-playoff" : "", isSelf ? "row-self" : ""]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <Fragment key={row.userId}>
                    <tr className={rowClasses || undefined}>
                      <td
                        className="tabular"
                        style={{
                          fontFamily: "var(--font-display)",
                          fontWeight: 800,
                          fontSize: "0.98rem",
                        }}
                      >
                        {row.rank}
                      </td>
                      <td style={{ fontWeight: isSelf ? 800 : 600 }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                          <TeamShield userId={row.userId} displayName={teamName} size="sm" />
                          <span>{teamName}</span>
                          {isSelf ? <span className="stamp stamp-navy">YOU</span> : null}
                        </span>
                      </td>
                      <td className="num tabular" style={{ fontWeight: 700 }}>
                        {row.wins}-{row.losses}-{row.ties}
                      </td>
                      <td className="num tabular col-optional">{(row.winPct * 100).toFixed(0)}%</td>
                      <td className="num tabular">{row.pointsFor.toFixed(1)}</td>
                      <td className="num tabular col-optional">{row.pointsAgainst.toFixed(1)}</td>
                      <td
                        className="num tabular col-optional"
                        style={{
                          fontWeight: 700,
                          color: row.pointDiff >= 0 ? "var(--turf-green)" : "var(--broadcast-red)",
                        }}
                      >
                        {row.pointDiff >= 0 ? "+" : ""}
                        {row.pointDiff.toFixed(1)}
                      </td>
                      <td className="num tabular col-optional">{row.streak || "—"}</td>
                    </tr>
                    {showCutoffDivider ? (
                      <tr className="playoff-cutoff-row">
                        <td colSpan={8}>Playoff Cutoff — Top {playoffCutoff} Advance</td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {standingsData.playoffBracket ? (
        <div className="grid-2">
          <section className="module">
            <div className="module-bar">
              <h3 className="module-bar-title">
                <GitBranch size={16} aria-hidden="true" />
                Championship Bracket
              </h3>
              <span className="stamp stamp-final tabular">
                Weeks {standingsData.playoffBracket.startWeek}–
                {standingsData.playoffBracket.endWeek}
              </span>
            </div>
            <div
              className="module-body"
              style={{ display: "flex", flexDirection: "column", gap: "10px" }}
            >
              {championshipMatches.map((pm) =>
                renderBracketMatchupCard(pm, standingsData.memberProfiles),
              )}
            </div>
          </section>

          <section className="module">
            <div className="module-bar">
              <h3 className="module-bar-title">{consolationTitle}</h3>
              <span className="stamp stamp-correcting">Consolation</span>
            </div>
            <div
              className="module-body"
              style={{ display: "flex", flexDirection: "column", gap: "10px" }}
            >
              {consolationMatches.length === 0 ? (
                <p className="muted small" style={{ margin: 0 }}>
                  All managers currently qualify for the championship bracket.
                </p>
              ) : (
                consolationMatches.map((pm) =>
                  renderBracketMatchupCard(pm, standingsData.memberProfiles),
                )
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
