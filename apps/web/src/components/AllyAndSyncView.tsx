import type { ParsedHealthImportBatch } from "@fantasy-fitness/connectors/import-parser";
import {
  LEAGUE_MEDIAN_OPPONENT_ID,
  METRIC_CATEGORIES,
  type MetricCategory,
  type PlayoffSeedMatchup,
} from "@fantasy-fitness/scoring-engine";
import { Activity, Lock, RefreshCw, Watch } from "lucide-react";
import { useEffect, useState } from "react";
import {
  formatCalendarDate,
  formatCalendarRange,
  formatLocalDateTime,
  formatLockCountdown,
  resolvePersonalLedgerRows,
} from "../lib/mvp-helpers.js";
import type {
  IngestTokenSummary,
  LeagueDetailResponse,
  MatchupsResponse,
  OAuthConnectionSummary,
  OAuthProvider,
  PersonalSnapshotEntry,
  PersonalWorkoutEntry,
} from "../lib/types.js";
import { type LoadedCheckInDay, SyncHubPanel } from "./SyncHubPanel.js";
import { formatSleepDuration, TeamShield } from "./TeamShield.js";

interface AllyAndSyncViewProps {
  detail: LeagueDetailResponse;
  matchupsData: MatchupsResponse;
  selectedWeek: number;
  currentUserId: string;
  isDemoSession: boolean;
  isSignedInAccount: boolean;
  inZeroLeagueLaunchpad?: boolean | undefined;
  showInlineSyncHub?: boolean | undefined;
  savedAllyPicksByWeek: Record<number, { targetUserId: string; metricCategory: MetricCategory }>;
  playoffMatchups?: readonly PlayoffSeedMatchup[] | undefined;
  onLoadWeekPicks?: (week: number) => void;
  tokens: IngestTokenSummary[];
  freshTokenSecret: string | null;
  oauthAvailable: { strava: boolean; fitbit: boolean };
  oauthConnections: OAuthConnectionSummary[];
  appleShortcutUrl: string | null;
  mobileApps?:
    | {
        iosAppUrl: string | null;
        androidAppUrl: string | null;
      }
    | undefined;
  nativeWatchState?:
    | {
        connected: boolean;
        lastSyncedAt: string | null;
        permissionDenied: boolean;
        availabilityReason: string | null;
        syncing: boolean;
      }
    | undefined;
  onConnectNativeWatch?: (() => Promise<void>) | undefined;
  onSyncNativeWatch?: (() => Promise<void>) | undefined;
  onDisconnectNativeWatch?: (() => Promise<void>) | undefined;
  onOpenNativeHealthSettings?: (() => Promise<void>) | undefined;
  personalMetrics: PersonalSnapshotEntry[];
  personalWorkouts: PersonalWorkoutEntry[];
  metricsRange: { from: string; to: string } | null;
  onRefreshPersonalMetrics: () => Promise<void>;
  onJumpToLeaguesTab?: (() => void) | undefined;
  onJumpToSettingsTab?: (() => void) | undefined;
  onLoadCheckInDay?: ((day: Omit<LoadedCheckInDay, "seq">) => void) | undefined;
  onOpenPrivacyModal: () => void;
  onStartOAuthConnect: (provider: OAuthProvider) => Promise<void>;
  onSyncOAuthProvider: (provider: OAuthProvider) => Promise<void>;
  onDisconnectOAuthProvider: (provider: OAuthProvider) => Promise<void>;
  onSaveAllyPick: (
    weekNumber: number,
    targetUserId: string,
    metricCategory: MetricCategory,
  ) => Promise<void>;
  onSubmitManualMetrics: (payload: {
    localDate: string;
    steps: number;
    sleepMinutes: number;
    zone2Minutes: number;
    activeMinutes: number;
    workoutMinutes: number;
    vo2Max?: number | undefined;
    restingHr?: number | undefined;
    clearManualWorkoutDates?: string[] | undefined;
  }) => Promise<boolean>;
  onSimulateWatchSync: (weekNumber: number) => Promise<void>;
  onMintSyncToken: (label: string) => Promise<void>;
  onRevokeSyncToken: (tokenId: string) => Promise<void>;
  onTestSyncToken: (syncToken: string) => Promise<{
    ok: boolean;
    label?: string | undefined;
    checkedAt?: string | undefined;
    error?: string | undefined;
  }>;
  onImportHealthBatches: (batches: ParsedHealthImportBatch[]) => Promise<boolean>;
  onRequireSignIn: () => void;
  busy: boolean;
}

const CATEGORY_LABELS: Record<MetricCategory, string> = {
  steps: "Steps",
  sleep: "Sleep Recovery",
  zone2Minutes: "Zone 2 Aerobic",
  activeMinutes: "Active + Workouts",
};

export function AllyAndSyncView({
  detail,
  matchupsData,
  selectedWeek,
  currentUserId,
  isDemoSession,
  isSignedInAccount,
  inZeroLeagueLaunchpad = false,
  showInlineSyncHub = true,
  savedAllyPicksByWeek,
  playoffMatchups,
  onLoadWeekPicks,
  tokens,
  freshTokenSecret,
  oauthAvailable,
  oauthConnections,
  appleShortcutUrl,
  mobileApps,
  nativeWatchState,
  onConnectNativeWatch,
  onSyncNativeWatch,
  onDisconnectNativeWatch,
  onOpenNativeHealthSettings,
  personalMetrics,
  personalWorkouts,
  metricsRange,
  onRefreshPersonalMetrics,
  onJumpToLeaguesTab,
  onJumpToSettingsTab,
  onLoadCheckInDay,
  onOpenPrivacyModal,
  onStartOAuthConnect,
  onSyncOAuthProvider,
  onDisconnectOAuthProvider,
  onSaveAllyPick,
  onSubmitManualMetrics,
  onSimulateWatchSync,
  onMintSyncToken,
  onRevokeSyncToken,
  onTestSyncToken,
  onImportHealthBatches,
  onRequireSignIn,
  busy,
}: AllyAndSyncViewProps) {
  const openWeek =
    detail.weeks.find((w) => Date.now() < Date.parse(w.allyPickLockUtc))?.weekNumber ??
    selectedWeek;
  const [pickWeek, setPickWeek] = useState<number>(openWeek);

  useEffect(() => {
    setPickWeek(openWeek);
  }, [openWeek]);

  useEffect(() => {
    onLoadWeekPicks?.(pickWeek);
  }, [pickWeek, onLoadWeekPicks]);

  const activeWindow = detail.weeks.find((w) => w.weekNumber === pickWeek);
  const isPickWeekLocked =
    activeWindow !== undefined && Date.now() >= Date.parse(activeWindow.allyPickLockUtc);

  const weekSchedule = detail.schedule.find((s) => s.weekNumber === pickWeek);
  const myScheduledMatch = weekSchedule?.matchups.find(
    (m) => m.homeUserId === currentUserId || m.awayUserId === currentUserId,
  );
  const myPlayoffMatch =
    !myScheduledMatch && pickWeek > detail.league.regularSeasonWeeks
      ? playoffMatchups?.find(
          (pm) =>
            pm.weekNumber === pickWeek &&
            (pm.homeUserId === currentUserId || pm.awayUserId === currentUserId),
        )
      : undefined;
  const scheduledOppUid = myScheduledMatch
    ? myScheduledMatch.homeUserId === currentUserId
      ? myScheduledMatch.awayUserId
      : myScheduledMatch.homeUserId
    : myPlayoffMatch
      ? myPlayoffMatch.homeUserId === currentUserId
        ? myPlayoffMatch.awayUserId
        : myPlayoffMatch.homeUserId
      : null;
  const opponentUid =
    scheduledOppUid && scheduledOppUid !== LEAGUE_MEDIAN_OPPONENT_ID ? scheduledOppUid : null;

  const myMatchupForTargetWeek =
    matchupsData.weekNumber === pickWeek
      ? matchupsData.matchups.find(
          (m) => m.home.userId === currentUserId || m.away.userId === currentUserId,
        )
      : undefined;
  const matchupAllyFlex = myMatchupForTargetWeek
    ? myMatchupForTargetWeek.home.userId === currentUserId
      ? myMatchupForTargetWeek.home.allyFlex
      : myMatchupForTargetWeek.away.allyFlex
    : null;
  const savedPickForTargetWeek =
    savedAllyPicksByWeek[pickWeek] ??
    (matchupAllyFlex?.valid && matchupAllyFlex.targetUserId && matchupAllyFlex.metricCategory
      ? {
          targetUserId: matchupAllyFlex.targetUserId,
          metricCategory: matchupAllyFlex.metricCategory,
        }
      : undefined);

  const eligibleKey = detail.league.memberUids
    .filter((uid) => uid !== currentUserId && uid !== opponentUid)
    .join("\u0000");

  const savedTarget = savedPickForTargetWeek?.targetUserId;
  const savedCategory = savedPickForTargetWeek?.metricCategory;
  const eligibleList = eligibleKey ? eligibleKey.split("\u0000") : [];

  const initialAlly =
    savedTarget && eligibleList.includes(savedTarget) ? savedTarget : (eligibleList[0] ?? "");
  const [selectedAlly, setSelectedAlly] = useState<string>(initialAlly);
  const [selectedMetric, setSelectedMetric] = useState<MetricCategory>(savedCategory ?? "steps");

  useEffect(() => {
    const allowed = eligibleKey ? eligibleKey.split("\u0000") : [];
    if (savedTarget && allowed.includes(savedTarget)) {
      setSelectedAlly(savedTarget);
      if (savedCategory) {
        setSelectedMetric(savedCategory);
      }
      return;
    }
    setSelectedAlly((prev) => (allowed.includes(prev) ? prev : (allowed[0] ?? "")));
  }, [eligibleKey, savedTarget, savedCategory]);

  const browserTimeZone =
    typeof Intl !== "undefined"
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
      : "America/Los_Angeles";
  const myMemberPrefs = detail.league.memberPreferences?.[currentUserId];
  const myEffectiveTimeZone =
    inZeroLeagueLaunchpad || detail.league.isDemo
      ? detail.league.timezone
      : (myMemberPrefs?.timeZone ?? detail.league.timezone);
  const myDayResetHour =
    inZeroLeagueLaunchpad || detail.league.isDemo ? 0 : (myMemberPrefs?.dayResetHour ?? 0);
  const activeSyncTimeZone = inZeroLeagueLaunchpad ? browserTimeZone : myEffectiveTimeZone;

  const [loadedDay, setLoadedDay] = useState<LoadedCheckInDay | null>(null);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      {inZeroLeagueLaunchpad ? (
        <section className="module" aria-label="Ally Flex launchpad notice">
          <div className="module-bar">
            <h2 className="module-bar-title">
              <span className="slot-tag is-flex" style={{ minWidth: "40px" }}>
                FLEX
              </span>
              Weekly Ally Flex Slot
            </h2>
          </div>
          <div
            className="module-body"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              flexWrap: "wrap",
            }}
          >
            <span className="small muted">
              Create or join a private league first to draft a weekly Ally Flex slot from a
              non-opponent manager. You can connect your gear and log workouts below right now.
            </span>
            {onJumpToLeaguesTab ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={onJumpToLeaguesTab}>
                Create or Join League
              </button>
            ) : null}
          </div>
        </section>
      ) : (
        <section className="module">
          <div className="module-bar">
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <h2 className="module-bar-title">
                <span className="slot-tag is-flex" style={{ minWidth: "40px" }}>
                  FLEX
                </span>
                Weekly Ally Flex Slot
              </h2>
              {matchupAllyFlex?.isAutoRolledOver ? (
                <span className="stamp stamp-navy">AUTO-CARRIED</span>
              ) : null}
              {activeWindow
                ? (() => {
                    const countdown = formatLockCountdown(activeWindow.allyPickLockUtc);
                    return (
                      <span
                        className={
                          countdown.locked
                            ? "stamp stamp-dark tabular"
                            : "stamp stamp-correcting tabular"
                        }
                        title={`Lock deadline: ${formatLocalDateTime(activeWindow.allyPickLockUtc, detail.league.timezone)}`}
                      >
                        {countdown.locked ? "Locked" : countdown.label}
                      </span>
                    );
                  })()
                : null}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <label
                htmlFor="ally-week-select"
                className="module-bar-sub"
                style={{ color: "#E5E7EB" }}
              >
                Target Week
              </label>
              <select
                id="ally-week-select"
                className="input"
                style={{ width: "auto", minWidth: "155px" }}
                value={pickWeek}
                onChange={(e) => {
                  setPickWeek(Number(e.target.value));
                }}
              >
                {detail.weeks.map((w) => {
                  const locked = Date.now() >= Date.parse(w.allyPickLockUtc);
                  return (
                    <option key={w.weekNumber} value={w.weekNumber}>
                      Week {w.weekNumber} {locked ? "(Locked)" : "(Open)"}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          <div className="module-subbar">
            <span>
              Claim one teammate&apos;s metric category each week (opponents blocked).{" "}
              {detail.league.autoRolloverAllyFlex !== false
                ? "Auto-rollover carries forward prior picks if you miss Monday lock."
                : "Manual pick required each Monday before lock."}
            </span>
          </div>

          <div className="module-body">
            {detail.league.memberUids.length <= 2 ? (
              <div className="alert-banner alert-error">
                Ally Flex unlocks once your league has 3 or more members so non-opponents are
                available.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                {isPickWeekLocked && activeWindow ? (
                  <div className="alert-banner alert-error">
                    Week {pickWeek} locked{" "}
                    {formatLocalDateTime(activeWindow.allyPickLockUtc, detail.league.timezone)}.
                    Select an upcoming open week to set your next Ally Flex pick.
                  </div>
                ) : null}

                <div className="ally-grid">
                  {detail.league.memberUids
                    .filter((uid) => uid !== currentUserId)
                    .map((uid) => {
                      const isOpponent = uid === opponentUid;
                      const isChosen = selectedAlly === uid && !isOpponent;
                      const name = detail.league.memberProfiles[uid]?.displayName ?? uid;
                      return (
                        <button
                          key={uid}
                          type="button"
                          className="ally-card"
                          aria-pressed={isChosen}
                          disabled={isOpponent || isPickWeekLocked}
                          onClick={() => setSelectedAlly(uid)}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: "8px",
                              width: "100%",
                            }}
                          >
                            <span
                              style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}
                            >
                              <TeamShield userId={uid} displayName={name} size="sm" />
                              <span style={{ fontWeight: 800, fontSize: "0.9rem" }}>{name}</span>
                            </span>
                            {isOpponent ? (
                              <Lock size={15} color="#4B5563" aria-hidden="true" />
                            ) : isChosen ? (
                              <span className="stamp stamp-navy">SELECTED</span>
                            ) : null}
                          </div>
                          <span className="small muted">
                            {isOpponent
                              ? `Week ${pickWeek} Opponent · Locked`
                              : isChosen
                                ? "Claimed for FLEX Slot"
                                : "Eligible Teammate"}
                          </span>
                        </button>
                      );
                    })}
                </div>

                <div className="grid-2" style={{ alignItems: "end" }}>
                  <div className="field-group">
                    <label className="field-label" htmlFor="ally-metric-category">
                      Drafted Metric Category
                    </label>
                    <select
                      id="ally-metric-category"
                      className="input"
                      value={selectedMetric}
                      disabled={isPickWeekLocked}
                      onChange={(e) => setSelectedMetric(e.target.value as MetricCategory)}
                    >
                      {METRIC_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: "100%" }}
                      disabled={busy || isPickWeekLocked || !selectedAlly}
                      onClick={() => void onSaveAllyPick(pickWeek, selectedAlly, selectedMetric)}
                    >
                      Save Week {pickWeek} Ally Flex
                    </button>
                  </div>
                </div>

                {savedPickForTargetWeek ? (
                  <div className="alert-banner alert-neutral">
                    <span>
                      Week {pickWeek} claim:{" "}
                      <strong style={{ color: "var(--ink-primary)" }}>
                        {detail.league.memberProfiles[savedPickForTargetWeek.targetUserId]
                          ?.displayName ?? savedPickForTargetWeek.targetUserId}
                      </strong>{" "}
                      ({CATEGORY_LABELS[savedPickForTargetWeek.metricCategory]})
                      {matchupAllyFlex?.isAutoRolledOver ? " · Auto-carried from last week" : ""}
                      {matchupAllyFlex?.valid ? (
                        <>
                          {" · "}
                          <strong style={{ color: "var(--turf-green)" }} className="tabular">
                            +{matchupAllyFlex.points.toFixed(1)} pts
                          </strong>
                        </>
                      ) : null}
                    </span>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </section>
      )}

      {showInlineSyncHub ? (
        <SyncHubPanel
          timezone={detail.league.timezone}
          activeSyncTimeZone={activeSyncTimeZone}
          dayResetHour={myDayResetHour}
          selectedWeek={selectedWeek}
          isDemoSession={isDemoSession}
          isDemoLeague={detail.league.isDemo}
          isSignedInAccount={isSignedInAccount}
          inZeroLeagueLaunchpad={inZeroLeagueLaunchpad}
          tokens={tokens}
          freshTokenSecret={freshTokenSecret}
          oauthAvailable={oauthAvailable}
          oauthConnections={oauthConnections}
          appleShortcutUrl={appleShortcutUrl}
          mobileApps={mobileApps}
          nativeWatchState={nativeWatchState}
          onConnectNativeWatch={onConnectNativeWatch}
          onSyncNativeWatch={onSyncNativeWatch}
          onDisconnectNativeWatch={onDisconnectNativeWatch}
          onOpenNativeHealthSettings={onOpenNativeHealthSettings}
          onOpenPrivacyModal={onOpenPrivacyModal}
          onStartOAuthConnect={onStartOAuthConnect}
          onSyncOAuthProvider={onSyncOAuthProvider}
          onDisconnectOAuthProvider={onDisconnectOAuthProvider}
          onSubmitManualMetrics={onSubmitManualMetrics}
          onSimulateWatchSync={onSimulateWatchSync}
          onMintSyncToken={onMintSyncToken}
          onRevokeSyncToken={onRevokeSyncToken}
          onTestSyncToken={onTestSyncToken}
          onImportHealthBatches={onImportHealthBatches}
          onRequireSignIn={onRequireSignIn}
          loadedDay={loadedDay}
          busy={busy}
        />
      ) : (
        <section className="module" aria-label="Manage data sync">
          <div className="module-bar">
            <h2 className="module-bar-title">
              <Watch size={16} aria-hidden="true" />
              Wearable &amp; Data Sync
            </h2>
            {onJumpToSettingsTab ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onJumpToSettingsTab}
              >
                Manage Sync in Settings &rarr;
              </button>
            ) : null}
          </div>
          <div className="module-body">
            <p className="muted small" style={{ margin: 0 }}>
              Switch your wearable connection, upload an export file, or verify a watch token
              anytime in <strong>Settings</strong>.
            </p>
          </div>
        </section>
      )}

      <section className="module" aria-label="7-day personal training ledger">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <Activity size={16} aria-hidden="true" />
            7-Day Personal Training Ledger
          </h2>
          {!((isDemoSession || detail.league.isDemo) && !inZeroLeagueLaunchpad) ? (
            <button
              type="button"
              className="btn btn-dark btn-sm"
              disabled={busy}
              onClick={() => void onRefreshPersonalMetrics()}
            >
              <RefreshCw size={13} aria-hidden="true" />
              Refresh
            </button>
          ) : (
            <span className="stamp stamp-dark">DEMO</span>
          )}
        </div>
        <div className="module-subbar">
          <span className="tabular">
            {metricsRange
              ? `${formatCalendarRange(metricsRange.from, metricsRange.to)} · Tap any day to ${showInlineSyncHub ? "load into Check-In" : "edit in Settings"}`
              : showInlineSyncHub
                ? "Tap any day row to load values into Studio Check-In"
                : "Tap any day row to open and edit in Settings"}
          </span>
        </div>

        {(() => {
          const ledgerTimeZone = activeSyncTimeZone;
          const isDemoLedgerView =
            (isDemoSession || detail.league.isDemo) && !inZeroLeagueLaunchpad;
          const myMatchupSide = matchupsData.matchups
            .flatMap((m) => [m.home, m.away])
            .find((s) => s.userId === currentUserId);
          const fallbackDemoRows: PersonalSnapshotEntry[] = (
            myMatchupSide?.ownBreakdown?.dailyBreakdowns ?? []
          ).map((d) => ({
            userId: currentUserId,
            localDate: d.localDate,
            steps: d.steps,
            sleepMinutes: d.sleepMinutes,
            zone2Minutes: d.zone2Minutes,
            activeMinutes: d.activeMinutes,
            workoutMinutes: d.qualifyingWorkoutCount * 30,
            provenance: d.provenance ?? "empty",
          }));
          const fallbackWorkoutCountByDate = new Map<string, number>();
          for (const d of myMatchupSide?.ownBreakdown?.dailyBreakdowns ?? []) {
            fallbackWorkoutCountByDate.set(d.localDate, d.qualifyingWorkoutCount);
          }

          const ledgerEntries = resolvePersonalLedgerRows({
            snapshots: isDemoLedgerView ? fallbackDemoRows : personalMetrics,
            workouts: isDemoLedgerView ? [] : personalWorkouts,
            timeZone: ledgerTimeZone,
            fallbackWorkoutCounts: isDemoLedgerView ? fallbackWorkoutCountByDate : undefined,
            maxDays: 7,
          });

          const loadDayIntoForm = (entry: (typeof ledgerEntries)[number]) => {
            const row = entry.snapshot;
            const payload = {
              localDate: row.localDate,
              steps: row.steps ?? 0,
              sleepMinutes: row.sleepMinutes ?? 0,
              zone2Minutes: row.zone2Minutes ?? 0,
              activeMinutes: row.activeMinutes ?? 0,
              workoutMinutes: entry.workoutMinutes,
              vo2Max: row.vo2Max,
              restingHr: row.restingHr,
            };
            if (!showInlineSyncHub) {
              if (onLoadCheckInDay) {
                onLoadCheckInDay(payload);
              } else {
                onJumpToSettingsTab?.();
              }
              return;
            }
            setLoadedDay((prev) => ({
              seq: (prev?.seq ?? 0) + 1,
              ...payload,
            }));
          };

          const provBadge = (prov: string) => {
            if (prov === "watch" || prov === "shortcut" || prov === "oauth") {
              return { cls: "stamp stamp-turf", label: "Watch" };
            }
            if (prov === "manual") {
              return { cls: "stamp stamp-correcting", label: "Manual" };
            }
            if (prov === "simulator") {
              return { cls: "stamp stamp-navy", label: "Demo" };
            }
            return { cls: "stamp stamp-upcoming", label: "Empty" };
          };

          if (ledgerEntries.length === 0) {
            return (
              <div className="module-body">
                <p className="muted small" style={{ margin: 0 }}>
                  {showInlineSyncHub
                    ? "No watch or manual entries logged in the last 7 days yet. Choose any Door above to populate your ledger."
                    : "No watch or manual entries logged in the last 7 days yet. Open Settings to sync a wearable or log activity."}
                </p>
              </div>
            );
          }

          return (
            <>
              <div className="ledger-desktop">
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Source</th>
                        <th className="num">Steps</th>
                        <th className="num">Sleep</th>
                        <th className="num">Z2</th>
                        <th className="num">Act</th>
                        <th className="num">Wkts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerEntries.map((entry) => {
                        const row = entry.snapshot;
                        const badge = provBadge(row.provenance);
                        return (
                          <tr key={row.localDate} className="row-clickable">
                            <td className="tabular">
                              <button
                                type="button"
                                className="ledger-load-btn tabular"
                                aria-label={
                                  showInlineSyncHub
                                    ? `Load ${formatCalendarDate(row.localDate)} metrics into Studio Check-In`
                                    : `Load ${formatCalendarDate(row.localDate)} metrics in Settings`
                                }
                                onClick={() => loadDayIntoForm(entry)}
                              >
                                {formatCalendarDate(row.localDate)}
                              </button>
                            </td>
                            <td>
                              <span className={badge.cls}>{badge.label}</span>
                            </td>
                            <td className="num tabular">{(row.steps ?? 0).toLocaleString()}</td>
                            <td className="num tabular">
                              {formatSleepDuration(row.sleepMinutes ?? 0)}
                            </td>
                            <td className="num tabular">{row.zone2Minutes ?? 0}m</td>
                            <td className="num tabular">{row.activeMinutes ?? 0}m</td>
                            <td className="num tabular">{entry.workoutCount}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="module-body ledger-mobile">
                {ledgerEntries.map((entry) => {
                  const row = entry.snapshot;
                  const badge = provBadge(row.provenance);
                  return (
                    <button
                      key={row.localDate}
                      type="button"
                      className="ledger-card"
                      onClick={() => loadDayIntoForm(entry)}
                    >
                      <div className="ledger-card-top">
                        <strong className="tabular">{formatCalendarDate(row.localDate)}</strong>
                        <span className={badge.cls}>{badge.label}</span>
                      </div>
                      <div className="ledger-card-stats tabular">
                        <span>{(row.steps ?? 0).toLocaleString()} steps</span>
                        <span>{formatSleepDuration(row.sleepMinutes ?? 0)} sleep</span>
                        <span>{row.zone2Minutes ?? 0}m Z2</span>
                        <span>{row.activeMinutes ?? 0}m act</span>
                        <span>{entry.workoutCount} wkts</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          );
        })()}
      </section>
    </div>
  );
}
