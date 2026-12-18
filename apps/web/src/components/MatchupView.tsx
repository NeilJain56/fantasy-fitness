import { LEAGUE_MEDIAN_OPPONENT_ID } from "@fantasy-fitness/scoring-engine";
import { Activity, ShieldAlert, Trophy, Users } from "lucide-react";
import type {
  LeagueDetailResponse,
  MatchupsResponse,
  MemberProfile,
  SideScore,
} from "../lib/types.js";

interface MatchupViewProps {
  detail: LeagueDetailResponse;
  matchupsData: MatchupsResponse;
  selectedWeek: number;
  onSelectWeek: (week: number) => void;
  currentUserId: string;
  onTriggerIrPass: (weekNumber: number) => Promise<void>;
  onJumpToAllyTab: () => void;
  busy: boolean;
}

function getProfileName(
  profiles: Record<string, MemberProfile> | undefined,
  userId: string,
): string {
  if (userId === LEAGUE_MEDIAN_OPPONENT_ID) {
    return "League Median";
  }
  return profiles?.[userId]?.displayName ?? userId;
}

function formatPoints(pts: number): string {
  return pts.toFixed(1);
}

function statusBadgeClass(status: string): string {
  if (status === "live") return "badge badge-live";
  if (status === "final") return "badge badge-final";
  if (status === "correcting") return "badge badge-correcting";
  return "badge badge-upcoming";
}

function provenanceBadge(provenance: string | null): string {
  if (provenance === "shortcut" || provenance === "oauth") return "badge badge-final";
  if (provenance === "manual") return "badge badge-correcting";
  if (provenance === "simulator") return "badge badge-sky";
  return "badge badge-upcoming";
}

function provenanceLabel(provenance: string | null): string {
  if (provenance === "shortcut") return "Watch";
  if (provenance === "oauth") return "Sync";
  if (provenance === "manual") return "Manual";
  if (provenance === "simulator") return "Demo";
  return "Empty";
}

export function MatchupView({
  detail,
  matchupsData,
  selectedWeek,
  onSelectWeek,
  currentUserId,
  onTriggerIrPass,
  onJumpToAllyTab,
  busy,
}: MatchupViewProps) {
  const profiles = matchupsData.memberProfiles ?? detail.league.memberProfiles;
  const myMatchup = matchupsData.matchups.find(
    (m) => m.home.userId === currentUserId || m.away.userId === currentUserId,
  );

  const isCallerHome = myMatchup ? myMatchup.home.userId === currentUserId : true;
  const mySide: SideScore | undefined = myMatchup
    ? isCallerHome
      ? myMatchup.home
      : myMatchup.away
    : undefined;
  const oppSide: SideScore | undefined = myMatchup
    ? isCallerHome
      ? myMatchup.away
      : myMatchup.home
    : undefined;

  const myWinProb = myMatchup
    ? Math.round((isCallerHome ? myMatchup.homeWinProbability : myMatchup.awayWinProbability) * 100)
    : 50;
  const oppWinProb = 100 - myWinProb;

  const myIrUsage = detail.league.irUsageByUser[currentUserId] ?? [];
  const irRemaining = Math.max(0, detail.league.irPassesPerSeason - myIrUsage.length);
  const canApplyIr =
    myMatchup !== undefined &&
    myMatchup.status !== "final" &&
    irRemaining > 0 &&
    !myIrUsage.includes(selectedWeek);

  const dailyRows = mySide?.ownBreakdown?.dailyBreakdowns ?? [];

  const aroundLeagueCard = (
    <section className="card">
      <div className="section-header">
        <h3 className="section-title">
          <Users size={17} aria-hidden="true" />
          Around The League
        </h3>
        <span className="muted small">{matchupsData.matchups.length} matchups</span>
      </div>
      {matchupsData.matchups.length === 0 ? (
        <p className="muted small" style={{ marginBottom: 0 }}>
          No matchups are scheduled for Week {selectedWeek}.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {matchupsData.matchups.map((m) => (
            <div
              key={`${m.weekNumber}-${m.home.userId}-${m.away.userId}`}
              style={{
                padding: "10px 12px",
                borderRadius: "10px",
                background: "var(--bg-subtle)",
                border: "1px solid var(--border-subtle)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: "0.86rem" }}>
                  {getProfileName(profiles, m.home.userId)} vs{" "}
                  {getProfileName(profiles, m.away.userId)}
                </div>
                <div className="muted small">
                  Ally: {m.home.allyFlex.points.toFixed(1)} · {m.away.allyFlex.points.toFixed(1)}
                </div>
              </div>
              <div className="tabular" style={{ fontWeight: 800, fontSize: "0.95rem" }}>
                {formatPoints(m.home.totalPoints)} – {formatPoints(m.away.totalPoints)}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      <section className="card">
        <div className="section-header" style={{ marginBottom: "10px" }}>
          <h2 className="section-title">
            <Trophy size={18} aria-hidden="true" />
            Season Schedule · {detail.league.name}
          </h2>
          <span className="muted small tabular">
            Current Week: {detail.currentWeekNumber} / {detail.league.totalWeeks} · Rules v
            {matchupsData.rulesetVersion ?? detail.league.activeRulesetVersion}
          </span>
        </div>
        <div className="week-strip">
          {detail.weeks.map((w) => {
            const isSelected = w.weekNumber === selectedWeek;
            const isPlayoff = w.weekNumber > detail.league.regularSeasonWeeks;
            return (
              <button
                key={w.weekNumber}
                type="button"
                className="week-chip"
                aria-pressed={isSelected}
                onClick={() => onSelectWeek(w.weekNumber)}
              >
                <span style={{ fontWeight: 800, fontSize: "0.85rem" }}>
                  {isPlayoff ? `PO W${w.weekNumber}` : `Week ${w.weekNumber}`}
                </span>
                <span className="muted" style={{ fontSize: "0.72rem" }}>
                  {w.startLocalDate.slice(5)} – {w.endLocalDate.slice(5)}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {matchupsData.schedulePending ? (
        <section className="card-elevated">
          <h2 className="section-title">Schedule Pending</h2>
          <p className="muted" style={{ marginBottom: 0 }}>
            Invite at least one teammate to generate your head-to-head schedule and activate weekly
            scoreboard tracking.
          </p>
        </section>
      ) : !myMatchup || !mySide || !oppSide ? (
        <>
          <section className="card-elevated">
            <div className="section-header">
              <h2 className="section-title">Bye Week / No Active Matchup</h2>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onJumpToAllyTab}>
                Ally Flex & Watch Sync
              </button>
            </div>
            <p className="muted" style={{ marginBottom: 0 }}>
              You do not have an active head-to-head pairing in Week {selectedWeek} (playoff bye or
              postseason complete). League-wide scores appear below.
            </p>
          </section>
          {aroundLeagueCard}
        </>
      ) : (
        <>
          <section className="card-elevated" aria-label="Featured matchup scoreboard">
            <div className="section-header">
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <span className={statusBadgeClass(myMatchup.status)}>{myMatchup.status}</span>
                <span className="small muted">
                  Week {selectedWeek} ({matchupsData.window?.startLocalDate} to{" "}
                  {matchupsData.window?.endLocalDate})
                </span>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onJumpToAllyTab}
                >
                  Ally Flex & Watch Sync
                </button>
                {canApplyIr ? (
                  <button
                    type="button"
                    className="btn btn-emerald btn-sm"
                    disabled={busy}
                    onClick={() => void onTriggerIrPass(selectedWeek)}
                  >
                    <ShieldAlert size={15} aria-hidden="true" />
                    Apply IR Pass ({irRemaining} left)
                  </button>
                ) : null}
              </div>
            </div>

            <div className="scoreboard-hero">
              <div className="team-score-col">
                <span className="badge badge-final" style={{ alignSelf: "flex-start" }}>
                  YOU
                </span>
                <div className="team-name-lg">{getProfileName(profiles, mySide.userId)}</div>
                <div className="score-giant tabular">{formatPoints(mySide.totalPoints)}</div>
                {mySide.irPassApplied ? (
                  <span className="badge badge-correcting" style={{ alignSelf: "flex-start" }}>
                    IR Floor: {formatPoints(mySide.irPassFloorPoints)}
                  </span>
                ) : null}
              </div>

              <div className="vs-pill">VS</div>

              <div className="team-score-col right">
                <span
                  className={oppSide.isLeagueMedian ? "badge badge-sky" : "badge badge-upcoming"}
                >
                  {oppSide.isLeagueMedian ? "MEDIAN BENCHMARK" : "OPPONENT"}
                </span>
                <div className="team-name-lg">{getProfileName(profiles, oppSide.userId)}</div>
                <div className="score-giant tabular">{formatPoints(oppSide.totalPoints)}</div>
                {oppSide.irPassApplied ? (
                  <span className="badge badge-correcting">
                    IR Floor: {formatPoints(oppSide.irPassFloorPoints)}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="prob-bar-wrap">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "0.78rem",
                  fontWeight: 700,
                }}
              >
                <span className="tabular" style={{ color: "#34d399" }}>
                  Win Odds: {myWinProb}%
                </span>
                <span className="tabular" style={{ color: "#fb7185" }}>
                  {oppWinProb}% Win Odds
                </span>
              </div>
              <div className="prob-track" aria-hidden="true">
                <div className="prob-fill-home" style={{ width: `${myWinProb}%` }} />
                <div className="prob-fill-away" style={{ width: `${oppWinProb}%` }} />
              </div>
            </div>
          </section>

          <div className="grid-2">
            <section className="card">
              <div className="section-header">
                <h3 className="section-title">
                  <Activity size={17} aria-hidden="true" />
                  Box Score Comparison
                </h3>
                <span className="muted small">Universal scoring breakdown</span>
              </div>
              <div>
                {[
                  {
                    key: "steps",
                    label: "Steps",
                    mine: mySide.ownBreakdown?.categories.steps ?? 0,
                    theirs: oppSide.ownBreakdown?.categories.steps ?? 0,
                  },
                  {
                    key: "sleep",
                    label: "Sleep Recovery",
                    mine: mySide.ownBreakdown?.categories.sleep ?? 0,
                    theirs: oppSide.ownBreakdown?.categories.sleep ?? 0,
                  },
                  {
                    key: "zone2Minutes",
                    label: "Zone 2 Aerobic",
                    mine: mySide.ownBreakdown?.categories.zone2Minutes ?? 0,
                    theirs: oppSide.ownBreakdown?.categories.zone2Minutes ?? 0,
                  },
                  {
                    key: "activeMinutes",
                    label: "Active + Workouts",
                    mine: mySide.ownBreakdown?.categories.activeMinutes ?? 0,
                    theirs: oppSide.ownBreakdown?.categories.activeMinutes ?? 0,
                  },
                  {
                    key: "streak",
                    label: "Consistency Streak",
                    mine: mySide.ownBreakdown?.consistencyBonusPoints ?? 0,
                    theirs: oppSide.ownBreakdown?.consistencyBonusPoints ?? 0,
                  },
                  {
                    key: "cardio",
                    label: "Cardio Trend Bonus",
                    mine: mySide.ownBreakdown?.cardioTrendPoints ?? 0,
                    theirs: oppSide.ownBreakdown?.cardioTrendPoints ?? 0,
                  },
                  {
                    key: "allyFlex",
                    label: `Ally Flex (${
                      mySide.allyFlex.valid && mySide.allyFlex.targetUserId
                        ? `${getProfileName(profiles, mySide.allyFlex.targetUserId)} · ${mySide.allyFlex.metricCategory}`
                        : "Unassigned"
                    })`,
                    mine: mySide.allyFlex.points,
                    theirs: oppSide.allyFlex.points,
                  },
                ].map((row) => (
                  <div className="category-row" key={row.key}>
                    <span style={{ fontWeight: 600, fontSize: "0.88rem" }}>{row.label}</span>
                    <span className="tabular" style={{ fontWeight: 800, color: "#34d399" }}>
                      {formatPoints(row.mine)}
                    </span>
                    <span
                      className="tabular muted"
                      style={{ fontWeight: 700, minWidth: "48px", textAlign: "right" }}
                    >
                      {formatPoints(row.theirs)}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {aroundLeagueCard}
          </div>

          <section className="card">
            <div className="section-header">
              <h3 className="section-title">Your 7-Day Activity Ledger</h3>
              <span className="muted small">
                Teammates' raw daily biometrics stay hidden; only your own days appear below.
              </span>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Source</th>
                    <th>Steps</th>
                    <th>Sleep</th>
                    <th>Zone 2</th>
                    <th>Active</th>
                    <th>Workouts</th>
                    <th>Day Pts</th>
                  </tr>
                </thead>
                <tbody>
                  {dailyRows.map((d) => (
                    <tr key={d.localDate}>
                      <td className="tabular">{d.localDate}</td>
                      <td>
                        <span className={provenanceBadge(d.provenance)}>
                          {provenanceLabel(d.provenance)}
                        </span>
                      </td>
                      <td className="tabular">{d.steps.toLocaleString()}</td>
                      <td className="tabular">{d.sleepMinutes}m</td>
                      <td className="tabular">{d.zone2Minutes}m</td>
                      <td className="tabular">{d.activeMinutes}m</td>
                      <td className="tabular">{d.qualifyingWorkoutCount}</td>
                      <td className="tabular" style={{ fontWeight: 800, color: "#34d399" }}>
                        {d.dailyTotalPoints.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
