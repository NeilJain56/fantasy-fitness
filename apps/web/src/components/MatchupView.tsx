import {
  buildMemberWeekWindow,
  DEFAULT_SCORING_RULESET,
  getMatchupWindowStatus,
  LEAGUE_MEDIAN_OPPONENT_ID,
  type MetricCategory,
} from "@fantasy-fitness/scoring-engine";
import {
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Handshake,
  Share2,
  ShieldAlert,
  X,
} from "lucide-react";
import { type TouchEvent, useRef, useState } from "react";
import {
  formatCalendarDate,
  formatCalendarRange,
  formatIrPassCount,
  formatLocalDateTime,
} from "../lib/mvp-helpers.js";
import { copyText } from "../lib/share.js";
import { buildMatchupSharePayload, exportMatchupShareCard } from "../lib/share-card.js";
import type {
  IrPreviewResponse,
  LeagueDetailResponse,
  MatchupsResponse,
  MemberProfile,
  SideScore,
  StandingsResponse,
} from "../lib/types.js";
import { useAccessibleModal } from "../lib/useAccessibleModal.js";
import { formatSleepDuration, LINEUP_SLOTS, TeamShield } from "./TeamShield.js";

export interface MatchupViewProps {
  detail: LeagueDetailResponse;
  matchupsData: MatchupsResponse;
  standingsData?: StandingsResponse | undefined;
  selectedWeek: number;
  currentUserId: string;
  onLoadIrPreview: (weekNumber: number) => Promise<IrPreviewResponse>;
  onTriggerIrPass: (weekNumber: number) => Promise<boolean>;
  /** Opens the league page's Ally sub-tab. */
  onJumpToAllyTab: () => void;
  /** Opens the league page's Manage sub-tab (commissioner only). */
  onJumpToManage?: (() => void) | undefined;
  busy: boolean;
  readOnlyViewer?: boolean | undefined;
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

const STATUS_LABEL: Record<string, string> = {
  upcoming: "Upcoming",
  live: "Live",
  correcting: "Stat corrections",
  final: "Final",
};

function allyLine(side: SideScore, profiles: Record<string, MemberProfile> | undefined): string {
  if (side.isLeagueMedian) return "League benchmark";
  if (side.allyFlex.valid && side.allyFlex.targetUserId) {
    return `Ally: ${getProfileName(profiles, side.allyFlex.targetUserId)} · ${CATEGORY_SHORT[side.allyFlex.metricCategory ?? "steps"]}`;
  }
  return "No ally pick";
}

function ScoreColumn({
  side,
  profiles,
  standingsData,
  isYou = false,
  alignRight = false,
}: {
  side: SideScore;
  profiles: Record<string, MemberProfile> | undefined;
  standingsData: StandingsResponse | undefined;
  isYou?: boolean;
  alignRight?: boolean;
}) {
  const name = getProfileName(profiles, side.userId);
  return (
    <div className={`team-score-col${alignRight ? " right" : ""}`}>
      <TeamShield
        userId={side.userId}
        displayName={name}
        size="lg"
        isLeagueMedian={side.isLeagueMedian}
      />
      <div className="team-meta-col">
        <div className="team-name-row">
          {isYou ? <span className="stamp stamp-navy">YOU</span> : null}
          <span className="team-name-lg">{name}</span>
        </div>
        <div className="team-record-line tabular">
          {formatTeamRecordLine(standingsData, side.userId, side.isLeagueMedian)}
        </div>
        <div className="team-ally-line">{allyLine(side, profiles)}</div>
        <div className="score-giant tabular">{formatPoints(side.totalPoints)}</div>
        {side.irPassApplied ? (
          <span className="team-ir-note tabular">
            IR floor {formatPoints(side.irPassFloorPoints)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

interface LineupRow {
  slot: string;
  label: string;
  isFlex?: boolean | undefined;
  leftPts: number;
  rightPts: number | null;
  leftMeta: string;
  rightMeta: string;
}

function slotPoints(side: SideScore, slot: string): number {
  const b = side.ownBreakdown;
  switch (slot) {
    case "STEP":
      return b?.categories.steps ?? 0;
    case "SLP":
      return b?.categories.sleep ?? 0;
    case "Z2":
      return b?.categories.zone2Minutes ?? 0;
    case "ACT":
      return b?.categories.activeMinutes ?? 0;
    case "STRK":
      return b?.consistencyBonusPoints ?? 0;
    case "CRDO":
      return b?.cardioTrendPoints ?? 0;
    default:
      return side.allyFlex.points;
  }
}

/**
 * The small line under each slot. Your own side has its daily stats (steps, sleep, minutes);
 * everyone else's daily stats stay private, so their rows show how many days are scored.
 */
function slotMeta(
  side: SideScore,
  slot: string,
  profiles: Record<string, MemberProfile> | undefined,
): string {
  if (side.isLeagueMedian) return "Median benchmark";
  const b = side.ownBreakdown;
  const days = b?.dailyBreakdowns ?? [];
  const resolved = `${b?.resolvedDayCount ?? 0}d scored`;
  const sum = (pick: (d: (typeof days)[number]) => number) =>
    days.reduce((total, d) => total + pick(d), 0);
  switch (slot) {
    case "STEP":
      return days.length ? `${sum((d) => d.steps).toLocaleString()} steps` : resolved;
    case "SLP": {
      if (!days.length) return resolved;
      const slept = days.filter((d) => d.sleepMinutes > 0);
      return slept.length
        ? `${formatSleepDuration(Math.round(sum((d) => d.sleepMinutes) / slept.length))} avg`
        : "No sleep logged";
    }
    case "Z2":
      return days.length ? `${sum((d) => d.zone2Minutes)} min aerobic` : resolved;
    case "ACT": {
      if (!days.length) return resolved;
      const workouts = sum((d) => d.qualifyingWorkoutCount);
      return `${sum((d) => d.activeMinutes)} min · ${workouts} workout${workouts === 1 ? "" : "s"}`;
    }
    case "STRK":
      return `${b?.consistencyStreakDays ?? 0}d streak`;
    case "CRDO":
      return (b?.cardioTrendPoints ?? 0) > 0 ? "28d trend bonus" : "28d baseline";
    default:
      return side.allyFlex.valid && side.allyFlex.targetUserId
        ? `${getProfileName(profiles, side.allyFlex.targetUserId)} · ${CATEGORY_SHORT[side.allyFlex.metricCategory ?? "steps"]}${side.allyFlex.isAutoRolledOver ? " (auto)" : ""}`
        : "No ally pick";
  }
}

function buildLineupRows(
  left: SideScore,
  right: SideScore,
  profiles: Record<string, MemberProfile> | undefined,
): LineupRow[] {
  return LINEUP_SLOTS.map((def) => ({
    slot: def.slot,
    label: def.label,
    isFlex: def.isFlex,
    leftPts: slotPoints(left, def.slot),
    rightPts: right.isLeagueMedian ? null : slotPoints(right, def.slot),
    leftMeta: slotMeta(left, def.slot, profiles),
    rightMeta: slotMeta(right, def.slot, profiles),
  }));
}

export function MatchupView({
  detail,
  matchupsData,
  standingsData,
  selectedWeek,
  currentUserId,
  onLoadIrPreview,
  onTriggerIrPass,
  onJumpToAllyTab,
  onJumpToManage,
  busy,
  readOnlyViewer = false,
}: MatchupViewProps) {
  const profiles = matchupsData.memberProfiles ?? detail.league.memberProfiles;
  const isCommissioner = detail.league.commissionerUid === currentUserId;
  const maxMembers = detail.league.maxMembers ?? 12;

  const [shareStatusLabel, setShareStatusLabel] = useState<string | null>(null);
  /** Which of this week's matchups is on screen: 0 is yours, then the rest of the league. */
  const [viewIndex, setViewIndex] = useState(0);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const [showRulesModal, setShowRulesModal] = useState<boolean>(false);
  const [irPreviewData, setIrPreviewData] = useState<IrPreviewResponse | null>(null);
  const [irModalOpen, setIrModalOpen] = useState<boolean>(false);
  const [irLoading, setIrLoading] = useState<boolean>(false);
  const [irError, setIrError] = useState<string | null>(null);

  const rulesModalRef = useRef<HTMLElement>(null);
  const irModalRef = useRef<HTMLElement>(null);

  useAccessibleModal(showRulesModal, rulesModalRef, () => setShowRulesModal(false));
  useAccessibleModal(irModalOpen, irModalRef, () => setIrModalOpen(false));

  async function handleOpenIrModal() {
    setIrError(null);
    setIrModalOpen(true);
    setIrLoading(true);
    try {
      const preview = await onLoadIrPreview(selectedWeek);
      setIrPreviewData(preview);
    } catch (err) {
      setIrPreviewData(null);
      setIrError(err instanceof Error ? err.message : "Could not load IR Pass floor preview.");
    } finally {
      setIrLoading(false);
    }
  }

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

  const selectedWindowObj =
    matchupsData.window ?? detail.weeks.find((w) => w.weekNumber === selectedWeek);
  const myMemberPrefs = detail.league.memberPreferences?.[currentUserId];
  const myPersonalTz = myMemberPrefs?.timeZone ?? detail.league.timezone;
  const myResetHour = myMemberPrefs?.dayResetHour ?? 0;
  const myPersonalWeekWindow = selectedWindowObj
    ? buildMemberWeekWindow(selectedWindowObj, myPersonalTz, myResetHour)
    : undefined;
  const myIrWindowStatus = myPersonalWeekWindow
    ? getMatchupWindowStatus(myPersonalWeekWindow, new Date().toISOString())
    : myMatchup?.status;

  const myIrUsage = detail.league.irUsageByUser[currentUserId] ?? [];
  const irRemaining = Math.max(0, detail.league.irPassesPerSeason - myIrUsage.length);
  const canApplyIr =
    myMatchup !== undefined &&
    (myIrWindowStatus === "upcoming" || myIrWindowStatus === "live") &&
    irRemaining > 0 &&
    !myIrUsage.includes(selectedWeek);
  const weekDateRangeLabel = selectedWindowObj
    ? formatCalendarRange(selectedWindowObj.startLocalDate, selectedWindowObj.endLocalDate)
    : `Week ${selectedWeek}`;

  // Your matchup comes first; swipe (or the arrows) to see the rest of the league this week.
  const orderedMatchups = myMatchup
    ? [myMatchup, ...matchupsData.matchups.filter((m) => m !== myMatchup)]
    : matchupsData.matchups;
  const viewCount = orderedMatchups.length;
  const safeIndex = Math.min(viewIndex, Math.max(0, viewCount - 1));
  const viewed = orderedMatchups[safeIndex];
  const viewingMine = viewed !== undefined && viewed === myMatchup;
  const leftSide: SideScore | undefined = viewed ? (viewingMine ? mySide : viewed.home) : undefined;
  const rightSide: SideScore | undefined = viewed
    ? viewingMine
      ? oppSide
      : viewed.away
    : undefined;
  const leftWinProb = viewed
    ? viewingMine
      ? myWinProb
      : Math.round(viewed.homeWinProbability * 100)
    : 50;
  const rightWinProb = 100 - leftWinProb;
  const lineupRows = leftSide && rightSide ? buildLineupRows(leftSide, rightSide, profiles) : [];

  function stepMatchup(delta: number) {
    setViewIndex(Math.max(0, Math.min(viewCount - 1, safeIndex + delta)));
  }

  function handleTouchStart(e: TouchEvent<HTMLElement>) {
    const t = e.touches[0];
    // Leave the left edge to the league page's back swipe.
    swipeStart.current =
      t && e.touches.length === 1 && t.clientX > 32 ? { x: t.clientX, y: t.clientY } : null;
  }

  function handleTouchEnd(e: TouchEvent<HTMLElement>) {
    const start = swipeStart.current;
    swipeStart.current = null;
    const t = e.changedTouches[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      stepMatchup(dx < 0 ? 1 : -1);
    }
  }

  async function handleShare() {
    if (!myMatchup || !mySide || !oppSide) return;
    const sharePayload = buildMatchupSharePayload({
      leagueName: detail.league.name,
      weekNumber: selectedWeek,
      status: myMatchup.status,
      dateRangeLabel: weekDateRangeLabel,
      mySide,
      oppSide,
      myWinProbPct: myWinProb,
      getName: (uid) => getProfileName(profiles, uid),
    });
    try {
      const mode = await exportMatchupShareCard(sharePayload);
      setShareStatusLabel(mode === "shared" ? "Shared" : "Saved");
    } catch {
      const summary = `Week ${selectedWeek} · ${detail.league.name}: ${getProfileName(profiles, mySide.userId)} (${formatPoints(mySide.totalPoints)}) vs ${getProfileName(profiles, oppSide.userId)} (${formatPoints(oppSide.totalPoints)}).`;
      const ok = await copyText(summary);
      setShareStatusLabel(ok ? "Copied" : "Couldn't share");
    }
    setTimeout(() => setShareStatusLabel(null), 2000);
  }

  // Before kickoff there is nothing to score yet: everyone sees the same empty state. Invites and
  // the Week 1 lock live in the commissioner's Manage tab.
  const isPreSeason =
    matchupsData.schedulePending ||
    (!detail.league.lockedSchedule?.length && detail.currentWeekNumber === 0);
  if (isPreSeason) {
    const kickoff = detail.weeks[0]?.startLocalDate ?? detail.league.seasonStartDate;
    return (
      <div className="matchup-stack">
        <section className="module" aria-label="Season not started">
          <div className="module-body preseason-empty">
            <CalendarDays size={28} aria-hidden="true" className="preseason-empty-icon" />
            <h2 className="preseason-empty-title">Season starts {formatCalendarDate(kickoff)}</h2>
            <p className="small muted" style={{ margin: 0 }}>
              Your first matchup shows up here once the schedule is set.
            </p>
            <p className="small muted tabular" style={{ margin: 0 }}>
              {detail.league.memberUids.length} of {maxMembers} managers joined
            </p>
            {isCommissioner && onJumpToManage ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onJumpToManage}>
                Invite friends
              </button>
            ) : null}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="matchup-stack">
      {matchupsData.schedulePending ? null : (
        <section
          className="module matchup-hero-module"
          aria-label="Matchup scoreboard"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {viewCount > 0 ? (
            <nav className="week-stepper matchup-pager" aria-label="Matchups this week">
              <button
                type="button"
                className="week-stepper-btn"
                aria-label="Previous matchup"
                disabled={safeIndex <= 0}
                onClick={() => stepMatchup(-1)}
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <span className="week-stepper-label tabular" aria-live="polite">
                {viewingMine ? "Your matchup" : "League matchup"} · Wk {selectedWeek}
                {viewed ? ` · ${STATUS_LABEL[viewed.status] ?? viewed.status}` : ""}
                <span className="matchup-pager-count">
                  {safeIndex + 1} of {viewCount}
                </span>
              </span>
              <button
                type="button"
                className="week-stepper-btn"
                aria-label="Next matchup"
                disabled={safeIndex >= viewCount - 1}
                onClick={() => stepMatchup(1)}
              >
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </nav>
          ) : null}

          {!myMatchup ? (
            <p className="small muted matchup-bye-note">
              You don&apos;t have a matchup in Week {selectedWeek} (bye or season complete).
            </p>
          ) : null}

          {leftSide && rightSide ? (
            <>
              <div className="matchup-banner">
                <div className="scoreboard-hero">
                  <ScoreColumn
                    side={leftSide}
                    profiles={profiles}
                    standingsData={standingsData}
                    isYou={viewingMine}
                  />
                  <div className="score-center-vs">
                    <span className="vs-pill">VS</span>
                  </div>
                  <ScoreColumn
                    side={rightSide}
                    profiles={profiles}
                    standingsData={standingsData}
                    alignRight
                  />
                </div>

                <div className="prob-bar-wrap">
                  <div className="prob-labels">
                    <span className="tabular" style={{ color: "var(--navy)" }}>
                      Win {leftWinProb}%
                    </span>
                    <span className="tabular" style={{ color: "var(--broadcast-red)" }}>
                      {rightWinProb}%
                    </span>
                  </div>
                  <div className="prob-track" aria-hidden="true">
                    <div className="prob-fill-home" style={{ width: `${leftWinProb}%` }} />
                    <div className="prob-fill-away" style={{ width: `${rightWinProb}%` }} />
                  </div>
                </div>
              </div>

              <div className="lineup-board">
                <table className="lineup-table" aria-label="Head-to-head score breakdown">
                  <colgroup>
                    <col className="col-team" />
                    <col className="col-pts" />
                    <col className="col-slot" />
                    <col className="col-pts" />
                    <col className="col-team" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">
                        {viewingMine ? "Your Team" : getProfileName(profiles, leftSide.userId)}
                      </th>
                      <th scope="col" className="num">
                        Pts
                      </th>
                      <th scope="col" className="center">
                        Slot
                      </th>
                      <th scope="col" className="left-num">
                        Pts
                      </th>
                      <th scope="col" className="right-team">
                        {viewingMine ? "Opponent" : getProfileName(profiles, rightSide.userId)}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineupRows.map((row) => {
                      const myWon = row.rightPts !== null && row.leftPts > row.rightPts;
                      const oppWon = row.rightPts !== null && row.rightPts > row.leftPts;
                      return (
                        <tr key={row.slot} className={row.isFlex ? "is-flex" : undefined}>
                          <td>
                            <div className="lineup-side">
                              <span className="lineup-side-title">{row.label}</span>
                              <span className="lineup-side-meta tabular">{row.leftMeta}</span>
                            </div>
                          </td>
                          <td className={`lineup-pts tabular${myWon ? " is-winner" : ""}`}>
                            {formatPoints(row.leftPts)}
                          </td>
                          <th scope="row" className="slot-cell">
                            <span className={`slot-tag${row.isFlex ? " is-flex" : ""}`}>
                              {row.slot}
                            </span>
                          </th>
                          <td
                            className={`lineup-pts left-pts tabular${oppWon ? " is-winner" : ""}`}
                          >
                            {row.rightPts === null ? "—" : formatPoints(row.rightPts)}
                          </td>
                          <td>
                            <div className="lineup-side right">
                              <span className="lineup-side-title">
                                {rightSide.isLeagueMedian && row.slot !== "FLEX"
                                  ? "League Median"
                                  : row.label}
                              </span>
                              <span className="lineup-side-meta tabular">{row.rightMeta}</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>
                        <span className="lineup-side-title">
                          TOTAL {leftSide.irPassApplied ? "(IR FLOOR)" : ""}
                        </span>
                      </td>
                      <td
                        className="lineup-pts tabular is-winner"
                        style={{
                          fontFamily: "var(--font-display)",
                          fontSize: "1.1rem",
                          color:
                            leftSide.totalPoints >= rightSide.totalPoints
                              ? "var(--turf-green)"
                              : undefined,
                        }}
                      >
                        {formatPoints(leftSide.totalPoints)}
                      </td>
                      <th scope="row" className="slot-cell">
                        <span className="slot-tag is-total">TOTAL</span>
                      </th>
                      <td
                        className="lineup-pts left-pts tabular is-winner"
                        style={{
                          fontFamily: "var(--font-display)",
                          fontSize: "1.1rem",
                          color:
                            rightSide.totalPoints > leftSide.totalPoints
                              ? "var(--broadcast-red)"
                              : undefined,
                        }}
                      >
                        {formatPoints(rightSide.totalPoints)}
                      </td>
                      <td className="right-team">
                        <span className="lineup-side-title">
                          TOTAL {rightSide.irPassApplied ? "(IR FLOOR)" : ""}
                        </span>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          ) : viewCount === 0 ? (
            <div className="module-body">
              <p className="muted small" style={{ margin: 0 }}>
                No matchups are scheduled for Week {selectedWeek}.
              </p>
            </div>
          ) : null}

          <div className="matchup-footer-actions">
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => setShowRulesModal(true)}
            >
              <BookOpen size={13} aria-hidden="true" />
              Scoring rules
            </button>
            <button type="button" className="btn btn-ghost btn-xs" onClick={onJumpToAllyTab}>
              <Handshake size={13} aria-hidden="true" />
              {readOnlyViewer ? "View ally pick" : "Ally pick"}
            </button>
            {!readOnlyViewer && canApplyIr ? (
              <button
                type="button"
                className="btn btn-ghost btn-xs tabular"
                disabled={busy}
                onClick={() => void handleOpenIrModal()}
              >
                <ShieldAlert size={13} aria-hidden="true" />
                IR pass ({irRemaining})
              </button>
            ) : null}
            {myMatchup && mySide && oppSide ? (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                disabled={busy}
                onClick={() => void handleShare()}
              >
                <Share2 size={13} aria-hidden="true" />
                {shareStatusLabel ?? "Share"}
              </button>
            ) : null}
          </div>
        </section>
      )}

      {showRulesModal ? (
        <div className="modal-backdrop">
          <button
            type="button"
            className="modal-scrim-close"
            aria-label="Close scoring rules modal"
            onClick={() => setShowRulesModal(false)}
          />
          <section
            ref={rulesModalRef}
            tabIndex={-1}
            className="modal-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="scoring-rules-title"
          >
            <div className="module-bar">
              <h2 id="scoring-rules-title" className="module-bar-title">
                <BookOpen size={16} aria-hidden="true" />
                Scoring Rules &amp; Weekly Caps · v
                {matchupsData.rulesetVersion ?? detail.league.activeRulesetVersion}
              </h2>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                aria-label="Close scoring rules"
                onClick={() => setShowRulesModal(false)}
              >
                <X size={14} aria-hidden="true" />
                Close
              </button>
            </div>
            <div className="modal-body">
              {(() => {
                const targetVersion =
                  matchupsData.rulesetVersion ?? detail.league.activeRulesetVersion;
                const rules =
                  detail.rulesets.find((r) => r.version === targetVersion)?.ruleset ??
                  detail.rulesets[detail.rulesets.length - 1]?.ruleset ??
                  DEFAULT_SCORING_RULESET;
                const sleepSweetMinH = (rules.sleepSweetSpotMinMinutes / 60)
                  .toFixed(1)
                  .replace(/\.0$/, "");
                const sleepSweetMaxH = (rules.sleepSweetSpotMaxMinutes / 60)
                  .toFixed(1)
                  .replace(/\.0$/, "");
                return (
                  <>
                    <p className="small muted" style={{ marginTop: 0 }}>
                      Every lineup locks weekly on your league&apos;s {detail.league.timezone}{" "}
                      Mon–Sun calendar. All scores sync automatically through the day from your
                      watch through your phone&apos;s health app.
                    </p>
                    <div className="table-scroll">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Slot</th>
                            <th>Category</th>
                            <th>Formula &amp; Caps</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td>
                              <span className="slot-tag">STEP</span>
                            </td>
                            <td>
                              <strong>Steps</strong>
                            </td>
                            <td className="tabular">
                              {rules.stepsTier1PerThousand} pt/1k up to{" "}
                              {rules.stepsTier1Cap.toLocaleString()}, then{" "}
                              {rules.stepsTier2PerThousand} pt/1k to{" "}
                              {rules.stepsTier2Cap.toLocaleString()}/day
                            </td>
                          </tr>
                          <tr>
                            <td>
                              <span className="slot-tag">SLP</span>
                            </td>
                            <td>
                              <strong>Sleep Recovery</strong>
                            </td>
                            <td className="tabular">
                              {rules.sleepModeratePoints} pts (moderate),{" "}
                              {rules.sleepSweetSpotPoints} pts ({sleepSweetMinH}–{sleepSweetMaxH}h
                              sweet spot), {rules.sleepOverMaxPoints} pts (&gt;{sleepSweetMaxH}h)
                            </td>
                          </tr>
                          <tr>
                            <td>
                              <span className="slot-tag">Z2</span>
                            </td>
                            <td>
                              <strong>Zone 2 Aerobic</strong>
                            </td>
                            <td className="tabular">
                              {rules.zone2PointsPerMinute} pt/min during recorded workouts · weekly
                              cap {rules.zone2WeeklyCapMinutes}m
                            </td>
                          </tr>
                          <tr>
                            <td>
                              <span className="slot-tag">ACT</span>
                            </td>
                            <td>
                              <strong>Active + Workouts</strong>
                            </td>
                            <td className="tabular">
                              {rules.activePointsPerMinute} pt per recorded workout minute (cap{" "}
                              {rules.activeDailyCapMinutes}
                              m/day) + {rules.workoutBonusPoints} pts per &gt;=
                              {rules.workoutBonusMinMinutes}m workout (max{" "}
                              {rules.workoutBonusDailyCap}/day)
                            </td>
                          </tr>
                          <tr>
                            <td>
                              <span className="slot-tag">STRK</span>
                            </td>
                            <td>
                              <strong>Consistency Streak</strong>
                            </td>
                            <td className="tabular">
                              +{rules.consistencyWeeklyBonus} pts at &gt;=
                              {rules.consistencyDaysThreshold} days/wk with &gt;=
                              {rules.consistencyMinActiveMinutes}m active or{" "}
                              {rules.consistencyMinSteps.toLocaleString()} steps
                            </td>
                          </tr>
                          <tr>
                            <td>
                              <span className="slot-tag">CRDO</span>
                            </td>
                            <td>
                              <strong>Cardio Trend</strong>
                            </td>
                            <td className="tabular">
                              +{rules.cardioTrendWeeklyBonus} pts/wk when your resting heart rate
                              holds or improves vs your 28-day baseline
                            </td>
                          </tr>
                          <tr>
                            <td>
                              <span className="slot-tag is-flex">FLEX</span>
                            </td>
                            <td>
                              <strong>Ally Flex Draft</strong>
                            </td>
                            <td>
                              Claim 1 category from any teammate other than this week&apos;s
                              opponent before Monday lock.
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    <p className="small muted" style={{ marginBottom: 0 }}>
                      Injury Reserve (IR): {formatIrPassCount(detail.league.irPassesPerSeason)} per
                      season grants a 70% trailing 4-week floor (or Week 1 median fallback) when
                      activated before Sunday night lock.
                    </p>
                  </>
                );
              })()}
            </div>
          </section>
        </div>
      ) : null}

      {irModalOpen ? (
        <div className="modal-backdrop">
          <button
            type="button"
            className="modal-scrim-close"
            aria-label="Close IR Pass preview modal"
            onClick={() => setIrModalOpen(false)}
          />
          <section
            ref={irModalRef}
            tabIndex={-1}
            className="modal-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ir-preview-title"
          >
            <div className="module-bar">
              <h2 id="ir-preview-title" className="module-bar-title">
                <ShieldAlert size={16} aria-hidden="true" />
                IR Pass Floor Preview · Week {selectedWeek}
              </h2>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                aria-label="Close IR Pass preview"
                onClick={() => setIrModalOpen(false)}
              >
                <X size={14} aria-hidden="true" />
                Close
              </button>
            </div>
            <div
              className="modal-body"
              style={{ display: "flex", flexDirection: "column", gap: "12px" }}
            >
              {irLoading ? (
                <p className="muted small" style={{ margin: 0 }}>
                  Calculating your 70% IR Pass floor...
                </p>
              ) : irError ? (
                <div className="alert-banner alert-error" role="alert">
                  <span>{irError}</span>
                </div>
              ) : irPreviewData ? (
                <>
                  <div className="ir-preview-box">
                    <span className="small muted">Projected Week {selectedWeek} Safety Floor</span>
                    <div
                      className="score-giant tabular"
                      style={{ color: "var(--turf-green)", margin: "4px 0" }}
                    >
                      {irPreviewData.projectedFloorPoints.toFixed(1)} PTS
                    </div>
                    <p className="small" style={{ margin: 0 }}>
                      {irPreviewData.usesLeagueMedianFallback
                        ? `Week 1 uses 70% of this week's league median (${irPreviewData.fallbackFloorPoints.toFixed(1)} pts) because no prior finalized weeks exist yet.`
                        : `Based on 70% of your prior ${irPreviewData.trailingOwnTotals.length} finalized week(s) (own points only, excluding Ally Flex): ${irPreviewData.trailingOwnTotals.map((p) => p.toFixed(1)).join(", ")}.`}
                    </p>
                  </div>

                  <div className="alert-banner alert-neutral">
                    <span className="small tabular">
                      <strong>Sunday Cutoff:</strong> Locks{" "}
                      {formatLocalDateTime(irPreviewData.locksAtUtc, myPersonalTz)} ·{" "}
                      <strong>{formatIrPassCount(irPreviewData.remainingPasses)}</strong> remaining
                      this season.
                    </span>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      gap: "8px",
                      justifyContent: "flex-end",
                      flexWrap: "wrap",
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setIrModalOpen(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-turf btn-sm"
                      disabled={busy || !irPreviewData.canApply}
                      onClick={() => {
                        void onTriggerIrPass(selectedWeek).then((ok) => {
                          if (ok) {
                            setIrModalOpen(false);
                          }
                        });
                      }}
                    >
                      Confirm &amp; Apply IR Pass
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
