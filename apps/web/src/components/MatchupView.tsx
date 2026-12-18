import { LEAGUE_MEDIAN_OPPONENT_ID, type MetricCategory } from "@fantasy-fitness/scoring-engine";
import { Activity, ShieldAlert, Trophy, Users } from "lucide-react";
import type {
  LeagueDetailResponse,
  MatchupsResponse,
  MemberProfile,
  SideScore,
  StandingsResponse,
} from "../lib/types.js";
import { formatSleepDuration, LINEUP_SLOTS, TeamShield } from "./TeamShield.js";

interface MatchupViewProps {
  detail: LeagueDetailResponse;
  matchupsData: MatchupsResponse;
  standingsData?: StandingsResponse | undefined;
  selectedWeek: number;
  onSelectWeek: (week: number) => void;
  currentUserId: string;
  onTriggerIrPass: (weekNumber: number) => Promise<void>;
  onJumpToAllyTab: () => void;
  busy: boolean;
}

const CATEGORY_SHORT: Record<MetricCategory, string> = {
  steps: "Steps",
  sleep: "Sleep",
  zone2Minutes: "Zone 2",
  activeMinutes: "Active",
};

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

function statusStampClass(status: string): string {
  if (status === "live") return "stamp stamp-live";
  if (status === "final") return "stamp stamp-final";
  if (status === "correcting") return "stamp stamp-correcting";
  return "stamp stamp-upcoming";
}

function provenanceStampClass(provenance: string | null): string {
  if (provenance === "shortcut" || provenance === "oauth") return "stamp stamp-turf";
  if (provenance === "manual") return "stamp stamp-correcting";
  if (provenance === "simulator") return "stamp stamp-navy";
  return "stamp stamp-upcoming";
}

function provenanceLabel(provenance: string | null): string {
  if (provenance === "shortcut") return "Watch";
  if (provenance === "oauth") return "Sync";
  if (provenance === "manual") return "Manual";
  if (provenance === "simulator") return "Demo";
  return "Empty";
}

function formatTeamRecordLine(
  standingsData: StandingsResponse | undefined,
  userId: string,
  isLeagueMedian: boolean,
): string {
  if (isLeagueMedian || userId === LEAGUE_MEDIAN_OPPONENT_ID) {
    return "Benchmark Lineup";
  }
  const entry = standingsData?.standings.find((s) => s.userId === userId);
  if (!entry || standingsData?.schedulePending || entry.gamesPlayed === 0) {
    return "Unseeded · 0-0";
  }
  const record =
    entry.ties > 0
      ? `${entry.wins}-${entry.losses}-${entry.ties}`
      : `${entry.wins}-${entry.losses}`;
  return `#${entry.rank} Seed · ${record}`;
}

export function MatchupView({
  detail,
  matchupsData,
  standingsData,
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

  // Aggregate caller's own weekly metrics from their own daily breakdowns only.
  const myStepsTotal = dailyRows.reduce((sum, d) => sum + d.steps, 0);
  const mySleepDays = dailyRows.filter((d) => d.sleepMinutes > 0);
  const mySleepAvgMin =
    mySleepDays.length > 0
      ? Math.round(mySleepDays.reduce((sum, d) => sum + d.sleepMinutes, 0) / mySleepDays.length)
      : 0;
  const myZone2Total = dailyRows.reduce((sum, d) => sum + d.zone2Minutes, 0);
  const myActiveTotal = dailyRows.reduce((sum, d) => sum + d.activeMinutes, 0);
  const myWorkoutsTotal = dailyRows.reduce((sum, d) => sum + d.qualifyingWorkoutCount, 0);

  const myDisplayName = mySide ? getProfileName(profiles, mySide.userId) : "";
  const oppDisplayName = oppSide ? getProfileName(profiles, oppSide.userId) : "";

  const myResolvedDays = mySide?.ownBreakdown?.resolvedDayCount ?? 0;
  const myStreakDays = mySide?.ownBreakdown?.consistencyStreakDays ?? 0;
  const oppResolvedDays = oppSide?.ownBreakdown?.resolvedDayCount ?? 0;
  const oppStreakDays = oppSide?.ownBreakdown?.consistencyStreakDays ?? 0;

  const margin = mySide && oppSide ? mySide.totalPoints - oppSide.totalPoints : 0;
  const marginLabel =
    Math.abs(margin) < 0.05 ? "TIED" : `${margin > 0 ? "+" : ""}${margin.toFixed(1)} PTS`;

  const lineupRows =
    mySide && oppSide
      ? LINEUP_SLOTS.map((slotDef) => {
          if (slotDef.slot === "STEP") {
            return {
              ...slotDef,
              myPts: mySide.ownBreakdown?.categories.steps ?? 0,
              oppPts: oppSide.isLeagueMedian ? null : (oppSide.ownBreakdown?.categories.steps ?? 0),
              myMeta: `${myStepsTotal.toLocaleString()} steps · ${myResolvedDays}d`,
              oppMeta: oppSide.isLeagueMedian ? "Median benchmark" : `${oppResolvedDays}d resolved`,
            };
          }
          if (slotDef.slot === "SLP") {
            return {
              ...slotDef,
              myPts: mySide.ownBreakdown?.categories.sleep ?? 0,
              oppPts: oppSide.isLeagueMedian ? null : (oppSide.ownBreakdown?.categories.sleep ?? 0),
              myMeta:
                mySleepAvgMin > 0 ? `${formatSleepDuration(mySleepAvgMin)} avg` : "No sleep logged",
              oppMeta: oppSide.isLeagueMedian ? "Median benchmark" : `${oppResolvedDays}d resolved`,
            };
          }
          if (slotDef.slot === "Z2") {
            return {
              ...slotDef,
              myPts: mySide.ownBreakdown?.categories.zone2Minutes ?? 0,
              oppPts: oppSide.isLeagueMedian
                ? null
                : (oppSide.ownBreakdown?.categories.zone2Minutes ?? 0),
              myMeta: `${myZone2Total} min aerobic`,
              oppMeta: oppSide.isLeagueMedian ? "Median benchmark" : `${oppResolvedDays}d resolved`,
            };
          }
          if (slotDef.slot === "ACT") {
            return {
              ...slotDef,
              myPts: mySide.ownBreakdown?.categories.activeMinutes ?? 0,
              oppPts: oppSide.isLeagueMedian
                ? null
                : (oppSide.ownBreakdown?.categories.activeMinutes ?? 0),
              myMeta: `${myActiveTotal} min · ${myWorkoutsTotal} workout${myWorkoutsTotal === 1 ? "" : "s"}`,
              oppMeta: oppSide.isLeagueMedian ? "Median benchmark" : `${oppResolvedDays}d resolved`,
            };
          }
          if (slotDef.slot === "STRK") {
            return {
              ...slotDef,
              myPts: mySide.ownBreakdown?.consistencyBonusPoints ?? 0,
              oppPts: oppSide.isLeagueMedian
                ? null
                : (oppSide.ownBreakdown?.consistencyBonusPoints ?? 0),
              myMeta: `${myStreakDays}d streak`,
              oppMeta: oppSide.isLeagueMedian ? "Median benchmark" : `${oppStreakDays}d streak`,
            };
          }
          if (slotDef.slot === "CRDO") {
            const myCardioPts = mySide.ownBreakdown?.cardioTrendPoints ?? 0;
            return {
              ...slotDef,
              myPts: myCardioPts,
              oppPts: oppSide.isLeagueMedian
                ? null
                : (oppSide.ownBreakdown?.cardioTrendPoints ?? 0),
              myMeta: myCardioPts > 0 ? "28d trend bonus" : "Baseline trend",
              oppMeta: oppSide.isLeagueMedian ? "Median benchmark" : "Cardio trend",
            };
          }
          const myAllyLabel =
            mySide.allyFlex.valid && mySide.allyFlex.targetUserId
              ? `${getProfileName(profiles, mySide.allyFlex.targetUserId)} · ${CATEGORY_SHORT[mySide.allyFlex.metricCategory ?? "steps"]}`
              : "Unassigned (Draft in Roster)";
          const oppAllyLabel = oppSide.isLeagueMedian
            ? "Median benchmark"
            : oppSide.allyFlex.valid && oppSide.allyFlex.targetUserId
              ? `${getProfileName(profiles, oppSide.allyFlex.targetUserId)} · ${CATEGORY_SHORT[oppSide.allyFlex.metricCategory ?? "steps"]}`
              : "Unassigned";
          return {
            ...slotDef,
            myPts: mySide.allyFlex.points,
            oppPts: oppSide.isLeagueMedian ? null : oppSide.allyFlex.points,
            myMeta: myAllyLabel,
            oppMeta: oppAllyLabel,
          };
        })
      : [];

  const aroundLeagueCard = (
    <section className="module">
      <div className="module-bar">
        <h3 className="module-bar-title">
          <Users size={16} aria-hidden="true" />
          Around The League
        </h3>
        <span className="module-bar-sub tabular">
          Week {selectedWeek} · {matchupsData.matchups.length} matchups
        </span>
      </div>
      {matchupsData.matchups.length === 0 ? (
        <div className="module-body">
          <p className="muted small" style={{ margin: 0 }}>
            No matchups are scheduled for Week {selectedWeek}.
          </p>
        </div>
      ) : (
        <div>
          {matchupsData.matchups.map((m) => {
            const isMine = m.home.userId === currentUserId || m.away.userId === currentUserId;
            const homeName = getProfileName(profiles, m.home.userId);
            const awayName = getProfileName(profiles, m.away.userId);
            const homeWon = m.home.totalPoints > m.away.totalPoints;
            const awayWon = m.away.totalPoints > m.home.totalPoints;
            return (
              <div
                key={`${m.weekNumber}-${m.home.userId}-${m.away.userId}`}
                className={`around-row${isMine ? " is-mine" : ""}`}
              >
                <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "4px" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      fontSize: "0.84rem",
                      fontWeight: homeWon ? 800 : 600,
                    }}
                  >
                    <TeamShield
                      userId={m.home.userId}
                      displayName={homeName}
                      size="xs"
                      isLeagueMedian={m.home.isLeagueMedian}
                    />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{homeName}</span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      fontSize: "0.84rem",
                      fontWeight: awayWon ? 800 : 600,
                    }}
                  >
                    <TeamShield
                      userId={m.away.userId}
                      displayName={awayName}
                      size="xs"
                      isLeagueMedian={m.away.isLeagueMedian}
                    />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{awayName}</span>
                  </div>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div
                    className="tabular"
                    style={{
                      fontFamily: "var(--font-display)",
                      fontSize: "1.1rem",
                      fontWeight: 800,
                      lineHeight: 1.15,
                    }}
                  >
                    <div style={{ color: homeWon ? "var(--ink-primary)" : "var(--ink-secondary)" }}>
                      {formatPoints(m.home.totalPoints)}
                    </div>
                    <div style={{ color: awayWon ? "var(--ink-primary)" : "var(--ink-secondary)" }}>
                      {formatPoints(m.away.totalPoints)}
                    </div>
                  </div>
                  <div className="muted tabular" style={{ fontSize: "0.7rem", marginTop: "2px" }}>
                    FLEX +{m.home.allyFlex.points.toFixed(1)} / +{m.away.allyFlex.points.toFixed(1)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="module">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <Trophy size={16} aria-hidden="true" />
            Season Schedule · {detail.league.name}
          </h2>
          <span className="module-bar-sub tabular">
            Week {detail.currentWeekNumber} / {detail.league.totalWeeks} · Rules v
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
                className="week-tile"
                aria-pressed={isSelected}
                onClick={() => onSelectWeek(w.weekNumber)}
              >
                <span className="week-tile-label tabular">
                  {isPlayoff ? `PO W${w.weekNumber}` : `WK ${w.weekNumber}`}
                </span>
                <span className="week-tile-dates tabular">
                  {w.startLocalDate.slice(5)} – {w.endLocalDate.slice(5)}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {matchupsData.schedulePending ? (
        <section className="module">
          <div className="module-bar">
            <h2 className="module-bar-title">Schedule Pending</h2>
          </div>
          <div className="module-body">
            <p className="muted" style={{ margin: 0 }}>
              Invite at least one teammate to generate your head-to-head schedule and activate
              weekly scoreboard tracking.
            </p>
          </div>
        </section>
      ) : !myMatchup || !mySide || !oppSide ? (
        <>
          <section className="module">
            <div className="module-bar">
              <h2 className="module-bar-title">Bye Week / No Active Matchup</h2>
              <button type="button" className="btn btn-dark btn-sm" onClick={onJumpToAllyTab}>
                Ally Flex & Watch Sync
              </button>
            </div>
            <div className="module-body">
              <p className="muted" style={{ margin: 0 }}>
                You do not have an active head-to-head pairing in Week {selectedWeek} (playoff bye
                or postseason complete). League-wide scores appear below.
              </p>
            </div>
          </section>
          {aroundLeagueCard}
        </>
      ) : (
        <>
          <section className="module" aria-label="Featured matchup scoreboard">
            <div className="module-bar">
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <span className={statusStampClass(myMatchup.status)}>{myMatchup.status}</span>
                <h2
                  className="module-bar-title tabular"
                  style={{ fontSize: "0.96rem", fontWeight: 700 }}
                >
                  Week {selectedWeek} · {matchupsData.window?.startLocalDate} to{" "}
                  {matchupsData.window?.endLocalDate}
                </h2>
                <span className="stamp stamp-dark tabular">
                  Rules v{matchupsData.rulesetVersion ?? detail.league.activeRulesetVersion}
                </span>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-dark btn-sm" onClick={onJumpToAllyTab}>
                  Set Ally Flex
                </button>
                {canApplyIr ? (
                  <button
                    type="button"
                    className="btn btn-turf btn-sm tabular"
                    disabled={busy}
                    onClick={() => void onTriggerIrPass(selectedWeek)}
                  >
                    <ShieldAlert size={15} aria-hidden="true" />
                    Apply IR Pass ({irRemaining} left)
                  </button>
                ) : null}
              </div>
            </div>

            <div className="matchup-banner">
              <div className="scoreboard-hero">
                <div className="team-score-col">
                  <TeamShield userId={mySide.userId} displayName={myDisplayName} size="lg" />
                  <div className="team-meta-col">
                    <div className="team-name-row">
                      <span className="team-name-lg">{myDisplayName}</span>
                      <span className="stamp stamp-navy">YOU</span>
                    </div>
                    <div className="team-record-line tabular">
                      {formatTeamRecordLine(standingsData, mySide.userId, false)}
                    </div>
                    <div className="score-giant tabular">{formatPoints(mySide.totalPoints)}</div>
                    {mySide.irPassApplied ? (
                      <span
                        className="stamp stamp-correcting tabular"
                        style={{ alignSelf: "flex-start" }}
                      >
                        IR Floor: {formatPoints(mySide.irPassFloorPoints)}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="score-center-vs">
                  <span className="vs-pill">VS</span>
                  <span
                    className="tabular"
                    style={{
                      fontFamily: "var(--font-display)",
                      fontSize: "0.78rem",
                      fontWeight: 700,
                      color:
                        margin > 0.05
                          ? "var(--turf-green)"
                          : margin < -0.05
                            ? "var(--broadcast-red)"
                            : "var(--ink-secondary)",
                    }}
                  >
                    {marginLabel}
                  </span>
                </div>

                <div className="team-score-col right">
                  <TeamShield
                    userId={oppSide.userId}
                    displayName={oppDisplayName}
                    size="lg"
                    isLeagueMedian={oppSide.isLeagueMedian}
                  />
                  <div className="team-meta-col">
                    <div className="team-name-row">
                      <span className="stamp stamp-upcoming">
                        {oppSide.isLeagueMedian ? "MEDIAN" : "OPP"}
                      </span>
                      <span className="team-name-lg">{oppDisplayName}</span>
                    </div>
                    <div className="team-record-line tabular">
                      {formatTeamRecordLine(standingsData, oppSide.userId, oppSide.isLeagueMedian)}
                    </div>
                    <div className="score-giant tabular">{formatPoints(oppSide.totalPoints)}</div>
                    {oppSide.irPassApplied ? (
                      <span
                        className="stamp stamp-correcting tabular"
                        style={{ alignSelf: "flex-end" }}
                      >
                        IR Floor: {formatPoints(oppSide.irPassFloorPoints)}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="prob-bar-wrap">
                <div className="prob-labels">
                  <span className="tabular" style={{ color: "var(--navy)" }}>
                    YOU WIN PROB: {myWinProb}%
                  </span>
                  <span className="tabular" style={{ color: "var(--broadcast-red)" }}>
                    OPP WIN PROB: {oppWinProb}%
                  </span>
                </div>
                <div className="prob-track" aria-hidden="true">
                  <div className="prob-fill-home" style={{ width: `${myWinProb}%` }} />
                  <div className="prob-fill-away" style={{ width: `${oppWinProb}%` }} />
                </div>
              </div>
            </div>

            <section className="lineup-board" aria-label="Head-to-head box score lineup">
              <div className="lineup-header">
                <div>Your Team</div>
                <div style={{ textAlign: "right" }}>Pts</div>
                <div style={{ textAlign: "center" }}>Slot</div>
                <div>Pts</div>
                <div style={{ textAlign: "right" }}>Opponent</div>
              </div>

              {lineupRows.map((row) => {
                const oppVal = row.oppPts;
                const myWon = oppVal !== null && row.myPts > oppVal;
                const oppWon = oppVal !== null && oppVal > row.myPts;
                return (
                  <div key={row.slot} className={`lineup-row${row.isFlex ? " is-flex" : ""}`}>
                    <div className="lineup-side">
                      <span className="lineup-side-title">{row.label}</span>
                      <span className="lineup-side-meta tabular">{row.myMeta}</span>
                    </div>
                    <div className={`lineup-pts tabular${myWon ? " is-winner" : ""}`}>
                      {formatPoints(row.myPts)}
                    </div>
                    <div className="slot-cell">
                      <span className={`slot-tag${row.isFlex ? " is-flex" : ""}`}>{row.slot}</span>
                    </div>
                    <div className={`lineup-pts left-pts tabular${oppWon ? " is-winner" : ""}`}>
                      {oppVal === null ? "—" : formatPoints(oppVal)}
                    </div>
                    <div className="lineup-side right">
                      <span className="lineup-side-title">
                        {oppSide.isLeagueMedian && row.slot !== "FLEX"
                          ? "League Median"
                          : row.label}
                      </span>
                      <span className="lineup-side-meta tabular">{row.oppMeta}</span>
                    </div>
                  </div>
                );
              })}

              <div className="lineup-total-row">
                <div className="lineup-side">
                  <span className="lineup-side-title">
                    YOUR TOTAL {mySide.irPassApplied ? "(IR FLOOR)" : ""}
                  </span>
                </div>
                <div
                  className="lineup-pts tabular is-winner"
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: "1.1rem",
                    color:
                      mySide.totalPoints >= oppSide.totalPoints ? "var(--turf-green)" : undefined,
                  }}
                >
                  {formatPoints(mySide.totalPoints)}
                </div>
                <div className="slot-cell">
                  <span className="slot-tag is-total">TOTAL</span>
                </div>
                <div
                  className="lineup-pts left-pts tabular is-winner"
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: "1.1rem",
                    color:
                      oppSide.totalPoints > mySide.totalPoints ? "var(--broadcast-red)" : undefined,
                  }}
                >
                  {formatPoints(oppSide.totalPoints)}
                </div>
                <div className="lineup-side right">
                  <span className="lineup-side-title">
                    {oppSide.isLeagueMedian ? "MEDIAN TOTAL" : "OPPONENT TOTAL"}
                  </span>
                </div>
              </div>
            </section>
          </section>

          <div className="grid-2">
            <section className="module">
              <div className="module-bar">
                <h3 className="module-bar-title">
                  <Activity size={16} aria-hidden="true" />
                  Your 7-Day Activity Box Score
                </h3>
                <span className="module-bar-sub tabular">{dailyRows.length} days</span>
              </div>
              <div className="module-subbar">
                <span>
                  Teammates&apos; raw daily biometrics stay hidden; only your own days appear below.
                </span>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Source</th>
                      <th className="num">Steps</th>
                      <th className="num">Sleep</th>
                      <th className="num">Zone 2</th>
                      <th className="num">Active</th>
                      <th className="num">Wkts</th>
                      <th className="num">Day Pts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyRows.map((d) => (
                      <tr key={d.localDate}>
                        <td className="tabular">{d.localDate}</td>
                        <td>
                          <span className={provenanceStampClass(d.provenance)}>
                            {provenanceLabel(d.provenance)}
                          </span>
                        </td>
                        <td className="num tabular">{d.steps.toLocaleString()}</td>
                        <td className="num tabular">{formatSleepDuration(d.sleepMinutes)}</td>
                        <td className="num tabular">{d.zone2Minutes}m</td>
                        <td className="num tabular">{d.activeMinutes}m</td>
                        <td className="num tabular">{d.qualifyingWorkoutCount}</td>
                        <td
                          className="num tabular"
                          style={{ fontWeight: 800, color: "var(--turf-green)" }}
                        >
                          {d.dailyTotalPoints.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={7}>Own Score Total (incl. Zone 2 / Streak / Cardio)</td>
                      <td
                        className="num tabular"
                        style={{ color: "var(--ink-primary)", fontWeight: 800 }}
                      >
                        {formatPoints(mySide.ownBreakdown?.ownTotalPoints ?? 0)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            {aroundLeagueCard}
          </div>
        </>
      )}
    </div>
  );
}
