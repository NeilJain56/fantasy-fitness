import {
  buildMemberWeekWindow,
  DEFAULT_SCORING_RULESET,
  getMatchupWindowStatus,
  LEAGUE_MEDIAN_OPPONENT_ID,
  type MetricCategory,
} from "@fantasy-fitness/scoring-engine";
import {
  Activity,
  BookOpen,
  Calendar,
  Check,
  Copy,
  Lock,
  Share2,
  ShieldAlert,
  Sparkles,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { downloadLeagueReminderIcs } from "../lib/calendar-ics.js";
import {
  buildAllyHypeMessage,
  buildJoinShareUrl,
  describeSyncTrust,
  formatCalendarDate,
  formatCalendarRange,
  formatIrPassCount,
  formatLocalDateTime,
  formatLockCountdown,
} from "../lib/mvp-helpers.js";
import { getPublicAppOrigin } from "../lib/native-platform.js";
import { buildMatchupSharePayload, exportMatchupShareCard } from "../lib/share-card.js";
import type {
  AllowedMessageReaction,
  IrPreviewResponse,
  LeagueDetailResponse,
  LeagueMessageRecord,
  MatchupsResponse,
  MemberProfile,
  SideScore,
  StandingsResponse,
} from "../lib/types.js";
import { useAccessibleModal } from "../lib/useAccessibleModal.js";
import { LeagueChatCard } from "./LeagueChatCard.js";
import { MobileAppCallout } from "./MobileAppCallout.js";
import { formatSleepDuration, LINEUP_SLOTS, TeamShield } from "./TeamShield.js";

interface MatchupViewProps {
  detail: LeagueDetailResponse;
  matchupsData: MatchupsResponse;
  standingsData?: StandingsResponse | undefined;
  selectedWeek: number;
  onSelectWeek: (week: number) => void;
  currentUserId: string;
  isDemoSession: boolean;
  freshInviteCode: string | null;
  inviteCount: number;
  onLoadIrPreview: (weekNumber: number) => Promise<IrPreviewResponse>;
  onTriggerIrPass: (weekNumber: number) => Promise<boolean>;
  onJumpToAllyTab: () => void;
  onJumpToLeaguesTab: () => void;
  onUpdateMyTeamName: (displayName: string) => Promise<boolean>;
  onMintAndCopyInvite: () => Promise<string | null>;
  onLockSchedule: () => Promise<void>;
  chatMessages: LeagueMessageRecord[];
  chatLoading: boolean;
  chatWeekFilter: "week" | "all";
  onChangeChatWeekFilter: (mode: "week" | "all") => void;
  onRefreshChat: () => void;
  onPostChatMessage: (body: string, weekNumber?: number) => Promise<boolean>;
  onToggleChatReaction: (messageId: string, emoji: AllowedMessageReaction) => Promise<void>;
  onDeleteChatMessage: (messageId: string) => Promise<void>;
  onReportChatMessage?: ((messageId: string) => Promise<boolean>) | undefined;
  onMuteChatAuthor?: ((authorUid: string, authorName: string) => Promise<void>) | undefined;
  busy: boolean;
  readOnlyViewer?: boolean | undefined;
  mobileApps?:
    | {
        iosAppUrl: string | null;
        androidAppUrl: string | null;
      }
    | undefined;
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
  if (provenance === "watch" || provenance === "shortcut" || provenance === "oauth") {
    return "stamp stamp-turf";
  }
  if (provenance === "manual") return "stamp stamp-correcting";
  if (provenance === "simulator") return "stamp stamp-navy";
  return "stamp stamp-upcoming";
}

function provenanceLabel(provenance: string | null): string {
  if (provenance === "watch" || provenance === "shortcut") return "Watch";
  if (provenance === "oauth") return "Synced";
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
  isDemoSession,
  freshInviteCode,
  inviteCount,
  onLoadIrPreview,
  onTriggerIrPass,
  onJumpToAllyTab,
  onJumpToLeaguesTab,
  onUpdateMyTeamName,
  onMintAndCopyInvite,
  onLockSchedule,
  chatMessages,
  chatLoading,
  chatWeekFilter,
  onChangeChatWeekFilter,
  onRefreshChat,
  onPostChatMessage,
  onToggleChatReaction,
  onDeleteChatMessage,
  onReportChatMessage,
  onMuteChatAuthor,
  busy,
  readOnlyViewer = false,
  mobileApps,
}: MatchupViewProps) {
  const profiles = matchupsData.memberProfiles ?? detail.league.memberProfiles;
  const isCommissioner = detail.league.commissionerUid === currentUserId;
  const myStoredName = profiles[currentUserId]?.displayName ?? "";
  const maxMembers = detail.league.maxMembers ?? 12;

  const [lobbyTeamName, setLobbyTeamName] = useState<string>(myStoredName);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [shareStatusLabel, setShareStatusLabel] = useState<string | null>(null);
  const [showRulesModal, setShowRulesModal] = useState<boolean>(false);
  const [irPreviewData, setIrPreviewData] = useState<IrPreviewResponse | null>(null);
  const [irModalOpen, setIrModalOpen] = useState<boolean>(false);
  const [irLoading, setIrLoading] = useState<boolean>(false);
  const [irError, setIrError] = useState<string | null>(null);

  const rulesModalRef = useRef<HTMLElement>(null);
  const irModalRef = useRef<HTMLElement>(null);

  useAccessibleModal(showRulesModal, rulesModalRef, () => setShowRulesModal(false));
  useAccessibleModal(irModalOpen, irModalRef, () => setIrModalOpen(false));

  useEffect(() => {
    setLobbyTeamName(myStoredName);
  }, [myStoredName]);

  async function handleCopyText(key: string, text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
  }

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
  const oppWinProb = 100 - myWinProb;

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
  const isIrClosedWindow =
    myMatchup !== undefined &&
    myIrWindowStatus === "correcting" &&
    !mySide?.irPassApplied &&
    irRemaining > 0;

  const dailyRows = mySide?.ownBreakdown?.dailyBreakdowns ?? [];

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

  const mySyncTrustMeta = describeSyncTrust(mySide?.ownBreakdown?.syncTrust, false);
  const oppSyncTrustMeta = describeSyncTrust(
    oppSide?.ownBreakdown?.syncTrust,
    oppSide?.isLeagueMedian ?? false,
  );

  const myResolvedDays = mySide?.ownBreakdown?.resolvedDayCount ?? 0;
  const myStreakDays = mySide?.ownBreakdown?.consistencyStreakDays ?? 0;
  const oppResolvedDays = oppSide?.ownBreakdown?.resolvedDayCount ?? 0;
  const oppStreakDays = oppSide?.ownBreakdown?.consistencyStreakDays ?? 0;

  const margin = mySide && oppSide ? mySide.totalPoints - oppSide.totalPoints : 0;
  const marginLabel =
    Math.abs(margin) < 0.05 ? "TIED" : `${margin > 0 ? "+" : ""}${margin.toFixed(1)} PTS`;

  const weekDateRangeLabel = selectedWindowObj
    ? formatCalendarRange(selectedWindowObj.startLocalDate, selectedWindowObj.endLocalDate)
    : `Week ${selectedWeek}`;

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
              myMeta: myCardioPts > 0 ? "28d trend bonus" : "28d baseline",
              oppMeta: oppSide.isLeagueMedian ? "Median benchmark" : "Cardio trend",
            };
          }
          const myAllyLabel =
            mySide.allyFlex.valid && mySide.allyFlex.targetUserId
              ? `${getProfileName(profiles, mySide.allyFlex.targetUserId)} · ${CATEGORY_SHORT[mySide.allyFlex.metricCategory ?? "steps"]}${mySide.allyFlex.isAutoRolledOver ? " (Auto)" : ""}`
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
          Week {selectedWeek} · {matchupsData.matchups.length} matchup
          {matchupsData.matchups.length === 1 ? "" : "s"}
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

  const chatSection = (
    <LeagueChatCard
      messages={chatMessages}
      selectedWeek={selectedWeek}
      timeZone={detail.league.timezone}
      currentUserId={currentUserId}
      isCommissioner={isCommissioner}
      loading={chatLoading}
      busy={busy}
      weekFilter={chatWeekFilter}
      onChangeWeekFilter={onChangeChatWeekFilter}
      onRefresh={onRefreshChat}
      onPostMessage={onPostChatMessage}
      onToggleReaction={onToggleChatReaction}
      onDeleteMessage={onDeleteChatMessage}
      onReportMessage={onReportChatMessage}
      onMuteAuthor={onMuteChatAuthor}
      readOnlyViewer={readOnlyViewer}
    />
  );

  return (
    <div className="matchup-stack">
      <section className="module schedule-module">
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
                  {formatCalendarRange(w.startLocalDate, w.endLocalDate)}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {matchupsData.schedulePending ||
      (detail.league.memberUids.length >= 2 &&
        !detail.league.lockedSchedule?.length &&
        detail.currentWeekNumber === 0 &&
        !detail.league.isDemo) ? (
        <section className="module matchup-hero-module" aria-label="Pre-season league lobby">
          <div className="module-bar">
            <h2 className="module-bar-title">
              <Users size={16} aria-hidden="true" />
              Pre-Season League Lobby
            </h2>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <span className="stamp stamp-correcting">PRE-SEASON</span>
              <span className="module-bar-sub tabular">
                {detail.league.memberUids.length}/{maxMembers} ENROLLED
              </span>
            </div>
          </div>
          <div className="module-subbar">
            <span className="tabular">
              Week 1 Kickoff:{" "}
              {formatCalendarDate(detail.weeks[0]?.startLocalDate ?? detail.league.seasonStartDate)}
            </span>
            {detail.weeks[0] ? (
              <span
                className="stamp stamp-navy tabular"
                title={formatLocalDateTime(detail.weeks[0].allyPickLockUtc, detail.league.timezone)}
              >
                Week 1 Ally {formatLockCountdown(detail.weeks[0].allyPickLockUtc).label}
              </span>
            ) : null}
          </div>

          <div className="module-body">
            <div className="lobby-section">
              {!readOnlyViewer ? (
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-end",
                    justifyContent: "space-between",
                    gap: "10px",
                    flexWrap: "wrap",
                    marginBottom: "10px",
                  }}
                >
                  <div className="field-group" style={{ flex: "1 1 220px", maxWidth: "360px" }}>
                    <label className="field-label" htmlFor="lobby-team-name">
                      Your Team Name
                    </label>
                    <input
                      id="lobby-team-name"
                      type="text"
                      className="input"
                      maxLength={40}
                      disabled={busy || isDemoSession}
                      value={lobbyTeamName}
                      onChange={(e) => setLobbyTeamName(e.target.value)}
                      placeholder="Coach Display Name"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={
                      busy ||
                      isDemoSession ||
                      lobbyTeamName.trim().length < 2 ||
                      lobbyTeamName.trim() === myStoredName
                    }
                    onClick={() => void onUpdateMyTeamName(lobbyTeamName.trim())}
                  >
                    Save Name
                  </button>
                </div>
              ) : null}

              <div className="roster-grid">
                {detail.league.memberUids.map((uid) => {
                  const name = getProfileName(profiles, uid);
                  const isMe = uid === currentUserId;
                  const isComm = uid === detail.league.commissionerUid;
                  return (
                    <div key={uid} className={`roster-tile${isMe ? " is-me" : ""}`}>
                      <div
                        style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}
                      >
                        <TeamShield userId={uid} displayName={name} size="sm" />
                        <span
                          style={{
                            fontWeight: 700,
                            fontSize: "0.84rem",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {name}
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: "4px", flexShrink: 0 }}>
                        {isComm ? <span className="stamp stamp-correcting">COMMISH</span> : null}
                        {isMe ? <span className="stamp stamp-navy">YOU</span> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {readOnlyViewer ? (
              <div className="lobby-section">
                <MobileAppCallout
                  compact
                  heading="Manage Pre-Season Lobby in the Mobile App"
                  body="Edit your team name, invite friends, or lock the Week 1 schedule from the Fantasy Fitness iOS or Android app."
                  mobileApps={mobileApps}
                />
              </div>
            ) : null}

            {!readOnlyViewer && isCommissioner && !detail.league.isDemo ? (
              <div className="lobby-section">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "10px",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0, flex: "1 1 240px" }}>
                    <div style={{ fontWeight: 700, fontSize: "0.86rem" }}>
                      Invite Friends with 1-Click Share Link
                    </div>
                    <div className="small muted">
                      {freshInviteCode
                        ? "Send this link to teammates — shows a live preview before signing in."
                        : `Active invite links on file: ${inviteCount}. Mint a fresh link to copy or manage in Leagues.`}
                    </div>
                    {freshInviteCode && typeof window !== "undefined" ? (
                      <div className="code-block break-token" style={{ marginTop: "8px" }}>
                        {buildJoinShareUrl(getPublicAppOrigin(), freshInviteCode)}
                      </div>
                    ) : null}
                  </div>
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    {freshInviteCode && typeof window !== "undefined" ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() =>
                          void handleCopyText(
                            "lobby-invite",
                            buildJoinShareUrl(getPublicAppOrigin(), freshInviteCode),
                          )
                        }
                      >
                        {copiedKey === "lobby-invite" ? (
                          <Check size={14} aria-hidden="true" />
                        ) : (
                          <Copy size={14} aria-hidden="true" />
                        )}
                        {copiedKey === "lobby-invite" ? "Copied Link" : "Copy Invite Link"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-turf btn-sm"
                        disabled={busy}
                        onClick={() => {
                          void onMintAndCopyInvite().then((url) => {
                            if (url) {
                              void handleCopyText("lobby-invite", url);
                            }
                          });
                        }}
                      >
                        <Copy size={14} aria-hidden="true" />
                        Mint &amp; Copy Invite Link
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={onJumpToLeaguesTab}
                    >
                      Manage Invites
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {!readOnlyViewer && isCommissioner && !detail.league.isDemo ? (
              <div className="lobby-section">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "10px",
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: "0.86rem" }}>
                      {detail.league.memberUids.length < 2
                        ? "Need at least 2 enrolled managers to generate Week 1 pairings"
                        : "Ready to freeze pairings for Week 1 kickoff"}
                    </div>
                    <div className="small muted">
                      Locking the schedule seals head-to-head pairings and prevents late joins.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-red btn-sm"
                    disabled={busy || detail.league.memberUids.length < 2}
                    onClick={() => void onLockSchedule()}
                  >
                    <Lock size={14} aria-hidden="true" />
                    Lock Week 1 Schedule
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {matchupsData.schedulePending ? null : !myMatchup || !mySide || !oppSide ? (
        <>
          <section className="module matchup-hero-module">
            <div className="module-bar">
              <h2 className="module-bar-title">Bye Week / No Active Matchup</h2>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-dark btn-sm"
                  onClick={() => setShowRulesModal(true)}
                >
                  <BookOpen size={14} aria-hidden="true" />
                  Rules
                </button>
                <button type="button" className="btn btn-dark btn-sm" onClick={onJumpToAllyTab}>
                  {readOnlyViewer ? "View Roster & Ledger" : "Connect Gear & Ally"}
                </button>
              </div>
            </div>
            <div className="module-body">
              <p className="muted" style={{ margin: 0 }}>
                You do not have an active head-to-head pairing in Week {selectedWeek} (playoff bye
                or postseason complete). League-wide scores and Locker Room chat appear below.
              </p>
            </div>
          </section>
          <div className="grid-2 matchup-lower-grid">
            {aroundLeagueCard}
            {chatSection}
          </div>
        </>
      ) : (
        <>
          <section className="module matchup-hero-module" aria-label="Featured matchup scoreboard">
            <div className="module-bar">
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <span className={statusStampClass(myMatchup.status)}>{myMatchup.status}</span>
                <h2
                  className="module-bar-title tabular"
                  style={{ fontSize: "0.96rem", fontWeight: 700 }}
                >
                  Week {selectedWeek} · {weekDateRangeLabel}
                </h2>
                <span className="stamp stamp-dark tabular hide-mobile-xs">
                  Rules v{matchupsData.rulesetVersion ?? detail.league.activeRulesetVersion}
                </span>
              </div>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-dark btn-sm"
                  onClick={() => setShowRulesModal(true)}
                >
                  <BookOpen size={14} aria-hidden="true" />
                  Scoring Rules
                </button>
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
                    <span className={mySyncTrustMeta.stampClass} title={mySyncTrustMeta.detail}>
                      {mySyncTrustMeta.label}
                      <span className="sr-only"> ({mySyncTrustMeta.detail})</span>
                    </span>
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
                    <span className={oppSyncTrustMeta.stampClass} title={oppSyncTrustMeta.detail}>
                      {oppSyncTrustMeta.label}
                      <span className="sr-only"> ({oppSyncTrustMeta.detail})</span>
                    </span>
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

              <div className="hero-slot-status">
                <span className="small tabular">
                  <strong style={{ color: "var(--flag-gold)" }}>FLEX:</strong>{" "}
                  {mySide.allyFlex.valid && mySide.allyFlex.targetUserId
                    ? `${getProfileName(profiles, mySide.allyFlex.targetUserId)} · ${CATEGORY_SHORT[mySide.allyFlex.metricCategory ?? "steps"]} (+${mySide.allyFlex.points.toFixed(1)})`
                    : "Unassigned"}
                </span>
                <div
                  style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}
                >
                  {mySide.allyFlex.isAutoRolledOver ? (
                    <span className="stamp stamp-navy">AUTO-CARRIED</span>
                  ) : null}
                  {matchupsData.window
                    ? (() => {
                        const countdown = formatLockCountdown(matchupsData.window.allyPickLockUtc);
                        return (
                          <span
                            className={
                              countdown.locked
                                ? "stamp stamp-dark tabular"
                                : "stamp stamp-correcting tabular"
                            }
                            title={`Ally Flex lock: ${formatLocalDateTime(matchupsData.window.allyPickLockUtc, detail.league.timezone)}`}
                          >
                            <Lock size={11} aria-hidden="true" style={{ marginRight: "3px" }} />
                            {countdown.locked ? "Ally Locked" : `Ally ${countdown.label}`}
                          </span>
                        );
                      })()
                    : null}
                  {isIrClosedWindow ? (
                    <span className="stamp stamp-dark">IR Locked (Sun Cutoff)</span>
                  ) : (
                    <span className="stamp stamp-upcoming tabular">
                      IR: {formatIrPassCount(irRemaining)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {(() => {
              const allyTargetName = mySide.allyFlex.targetUserId
                ? getProfileName(profiles, mySide.allyFlex.targetUserId)
                : "";
              const hypeMessage =
                mySide.allyFlex.valid &&
                mySide.allyFlex.targetUserId &&
                mySide.allyFlex.metricCategory
                  ? buildAllyHypeMessage({
                      targetName: allyTargetName,
                      metricLabel: CATEGORY_SHORT[mySide.allyFlex.metricCategory],
                      leagueName: detail.league.name,
                      weekNumber: selectedWeek,
                    })
                  : `Week ${selectedWeek} · ${detail.league.name}: ${myDisplayName} (${formatPoints(mySide.totalPoints)}) vs ${oppDisplayName} (${formatPoints(oppSide.totalPoints)}).`;
              const cheerList = matchupsData.cheeringForMe ?? [];

              return (
                <>
                  <div className="matchup-actions-strip">
                    {!readOnlyViewer ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={onJumpToAllyTab}
                      >
                        Set Ally Flex
                      </button>
                    ) : null}
                    {!readOnlyViewer && canApplyIr ? (
                      <button
                        type="button"
                        className="btn btn-turf btn-sm tabular"
                        disabled={busy}
                        onClick={() => void handleOpenIrModal()}
                      >
                        <ShieldAlert size={14} aria-hidden="true" />
                        Apply IR Pass ({formatIrPassCount(irRemaining)})
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => {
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
                        void exportMatchupShareCard(sharePayload)
                          .then((mode) => {
                            setShareStatusLabel(
                              mode === "shared" ? "Shared Card" : "Saved 9:16 Card",
                            );
                            setTimeout(() => setShareStatusLabel(null), 2200);
                          })
                          .catch(() => {
                            void handleCopyText("hype", hypeMessage);
                          });
                      }}
                    >
                      <Share2 size={14} aria-hidden="true" />
                      {shareStatusLabel ?? "Share Card (9:16)"}
                    </button>
                    {selectedWindowObj ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() =>
                          downloadLeagueReminderIcs({
                            leagueId: detail.league.leagueId,
                            leagueName: detail.league.name,
                            weekNumber: selectedWeek,
                            allyPickLockUtc: selectedWindowObj.allyPickLockUtc,
                            weekEndUtc:
                              myPersonalWeekWindow?.windowEndUtc ?? selectedWindowObj.windowEndUtc,
                            url: typeof window !== "undefined" ? getPublicAppOrigin() : undefined,
                          })
                        }
                      >
                        <Calendar size={14} aria-hidden="true" />
                        Sunday Lock .ics
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleCopyText("hype", hypeMessage)}
                    >
                      {copiedKey === "hype" ? (
                        <Check size={14} aria-hidden="true" />
                      ) : (
                        <Copy size={14} aria-hidden="true" />
                      )}
                      {copiedKey === "hype" ? "Copied Summary" : "Copy Summary"}
                    </button>
                  </div>

                  {cheerList.length > 0 ? (
                    <section
                      className="cheer-strip"
                      aria-label="Managers cheering for your metrics"
                    >
                      <div className="cheer-chips">
                        <Sparkles size={15} color="#B45309" aria-hidden="true" />
                        <span className="stamp stamp-correcting">CHEER SQUAD</span>
                        <span className="small" style={{ fontWeight: 600 }}>
                          Rooting for your week:
                        </span>
                        {cheerList.map((entry) => {
                          const pickerName = getProfileName(profiles, entry.pickerId);
                          return (
                            <span
                              key={`${entry.pickerId}_${entry.metricCategory}`}
                              className="cheer-chip"
                            >
                              <TeamShield
                                userId={entry.pickerId}
                                displayName={pickerName}
                                size="sm"
                              />
                              <span>
                                {pickerName} · {CATEGORY_SHORT[entry.metricCategory]}
                              </span>
                            </span>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}
                </>
              );
            })()}

            <div className="lineup-board">
              <table className="lineup-table" aria-label="Head-to-head box score lineup">
                <colgroup>
                  <col className="col-team" />
                  <col className="col-pts" />
                  <col className="col-slot" />
                  <col className="col-pts" />
                  <col className="col-team" />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Your Team</th>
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
                      Opponent
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lineupRows.map((row) => {
                    const oppVal = row.oppPts;
                    const myWon = oppVal !== null && row.myPts > oppVal;
                    const oppWon = oppVal !== null && oppVal > row.myPts;
                    return (
                      <tr key={row.slot} className={row.isFlex ? "is-flex" : undefined}>
                        <td>
                          <div className="lineup-side">
                            <span className="lineup-side-title">{row.label}</span>
                            <span className="lineup-side-meta tabular">{row.myMeta}</span>
                          </div>
                        </td>
                        <td className={`lineup-pts tabular${myWon ? " is-winner" : ""}`}>
                          {formatPoints(row.myPts)}
                        </td>
                        <th scope="row" className="slot-cell">
                          <span className={`slot-tag${row.isFlex ? " is-flex" : ""}`}>
                            {row.slot}
                          </span>
                        </th>
                        <td className={`lineup-pts left-pts tabular${oppWon ? " is-winner" : ""}`}>
                          {oppVal === null ? "—" : formatPoints(oppVal)}
                        </td>
                        <td>
                          <div className="lineup-side right">
                            <span className="lineup-side-title">
                              {oppSide.isLeagueMedian && row.slot !== "FLEX"
                                ? "League Median"
                                : row.label}
                            </span>
                            <span className="lineup-side-meta tabular">{row.oppMeta}</span>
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
                        YOUR TOTAL {mySide.irPassApplied ? "(IR FLOOR)" : ""}
                      </span>
                    </td>
                    <td
                      className="lineup-pts tabular is-winner"
                      style={{
                        fontFamily: "var(--font-display)",
                        fontSize: "1.1rem",
                        color:
                          mySide.totalPoints >= oppSide.totalPoints
                            ? "var(--turf-green)"
                            : undefined,
                      }}
                    >
                      {formatPoints(mySide.totalPoints)}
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
                          oppSide.totalPoints > mySide.totalPoints
                            ? "var(--broadcast-red)"
                            : undefined,
                      }}
                    >
                      {formatPoints(oppSide.totalPoints)}
                    </td>
                    <td className="right-team">
                      <span className="lineup-side-title">
                        {oppSide.isLeagueMedian ? "MEDIAN TOTAL" : "OPPONENT TOTAL"}
                      </span>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <div className="grid-2 matchup-lower-grid">
            {aroundLeagueCard}
            {chatSection}
          </div>

          <section className="module matchup-ledger-module">
            <div className="module-bar">
              <h3 className="module-bar-title">
                <Activity size={16} aria-hidden="true" />
                Your 7-Day Activity Box Score
              </h3>
              <span className="module-bar-sub tabular">{dailyRows.length} days</span>
            </div>
            <div className="module-subbar">
              <span>
                Teammates&apos; daily stats stay private; only your own daily breakdown appears
                below.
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
                      <td className="tabular">{formatCalendarDate(d.localDate)}</td>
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
        </>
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
                      Mon–Sun calendar. All scores sync automatically once a day from your watch via
                      Apple Health or Health Connect.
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
                              {rules.zone2PointsPerMinute} pt/min · weekly cap{" "}
                              {rules.zone2WeeklyCapMinutes}m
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
                              {rules.activePointsPerMinute} pt/min (cap{" "}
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
                              +{rules.cardioTrendWeeklyBonus} pts/wk when VO2 Max / RHR improves vs
                              your 28-day baseline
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
