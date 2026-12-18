import {
  type ParsedHealthImportBatch,
  type ParsedHealthImportResult,
  parseHealthImportText,
} from "@fantasy-fitness/connectors/import-parser";
import {
  LEAGUE_MEDIAN_OPPONENT_ID,
  METRIC_CATEGORIES,
  type MetricCategory,
  type PlayoffSeedMatchup,
} from "@fantasy-fitness/scoring-engine";
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  KeyRound,
  Lock,
  PlusCircle,
  RefreshCw,
  Sparkles,
  Trash2,
  Watch,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  formatLocalDateTime,
  formatLockCountdown,
  getTodayLocalDate,
  hoursMinutesToSleepMinutes,
  resolvePersonalLedgerRows,
  sleepMinutesToHoursMinutes,
} from "../lib/mvp-helpers.js";
import type {
  IngestTokenSummary,
  LeagueDetailResponse,
  MatchupsResponse,
  PersonalSnapshotEntry,
  PersonalWorkoutEntry,
} from "../lib/types.js";
import { formatSleepDuration, TeamShield } from "./TeamShield.js";

interface AllyAndSyncViewProps {
  detail: LeagueDetailResponse;
  matchupsData: MatchupsResponse;
  selectedWeek: number;
  currentUserId: string;
  isDemoSession: boolean;
  inZeroLeagueLaunchpad?: boolean | undefined;
  savedAllyPicksByWeek: Record<number, { targetUserId: string; metricCategory: MetricCategory }>;
  playoffMatchups?: readonly PlayoffSeedMatchup[] | undefined;
  onLoadWeekPicks?: (week: number) => void;
  tokens: IngestTokenSummary[];
  freshTokenSecret: string | null;
  personalMetrics: PersonalSnapshotEntry[];
  personalWorkouts: PersonalWorkoutEntry[];
  metricsRange: { from: string; to: string } | null;
  onRefreshPersonalMetrics: () => Promise<void>;
  onJumpToLeaguesTab?: (() => void) | undefined;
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
  }) => Promise<void>;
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
  inZeroLeagueLaunchpad = false,
  savedAllyPicksByWeek,
  playoffMatchups,
  onLoadWeekPicks,
  tokens,
  freshTokenSecret,
  personalMetrics,
  personalWorkouts,
  metricsRange,
  onRefreshPersonalMetrics,
  onJumpToLeaguesTab,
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

  const todayLocal = getTodayLocalDate(detail.league.timezone);
  const yesterdayLocal = getTodayLocalDate(
    detail.league.timezone,
    new Date(Date.now() - 86_400_000),
  );
  const [localDate, setLocalDate] = useState<string>(todayLocal);
  const [steps, setSteps] = useState<string>("9500");
  const [sleepMinutes, setSleepMinutes] = useState<string>("450");
  const [zone2Minutes, setZone2Minutes] = useState<string>("35");
  const [activeMinutes, setActiveMinutes] = useState<string>("48");
  const [workoutMinutes, setWorkoutMinutes] = useState<string>("35");
  const [vo2Max, setVo2Max] = useState<string>("");
  const [restingHr, setRestingHr] = useState<string>("");

  const [watchPath, setWatchPath] = useState<"apple" | "bridge" | "android">("apple");
  const [appleMethod, setAppleMethod] = useState<"health-auto-export" | "shortcuts">(
    "health-auto-export",
  );
  const [tokenLabel, setTokenLabel] = useState<string>("Apple Watch Auto-Sync");
  const [testTokenInput, setTestTokenInput] = useState<string>(freshTokenSecret ?? "");
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    label?: string | undefined;
    checkedAt?: string | undefined;
    error?: string | undefined;
  } | null>(null);
  const [importResult, setImportResult] = useState<ParsedHealthImportResult | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activeTokenCount = tokens.filter((t) => !t.revokedAt).length;

  useEffect(() => {
    const browserTz =
      typeof Intl !== "undefined"
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
        : "America/Los_Angeles";
    setLocalDate(getTodayLocalDate(inZeroLeagueLaunchpad ? browserTz : detail.league.timezone));
  }, [detail.league.timezone, inZeroLeagueLaunchpad]);

  useEffect(() => {
    if (freshTokenSecret && !isDemoSession) {
      setTestTokenInput(freshTokenSecret);
      setTestResult(null);
      return;
    }
    setTestTokenInput("");
    setTestResult(null);
    setImportResult(null);
    setImportFileName(null);
    setImportError(null);
  }, [freshTokenSecret, isDemoSession]);

  useEffect(() => {
    if (activeTokenCount === 0) {
      setTestResult(null);
      if (!freshTokenSecret) {
        setTestTokenInput("");
      }
    }
  }, [activeTokenCount, freshTokenSecret]);

  const parsedSleepParts = sleepMinutesToHoursMinutes(Number(sleepMinutes) || 0);

  const originBase =
    typeof window !== "undefined" ? window.location.origin : "https://fantasy-fitness.cloud.run";
  const haeWebhookUrl = `${originBase}/api/ingest/health-auto-export`;
  const shortcutWebhookUrl = `${originBase}/api/ingest/metrics`;

  const shortcutPayloadExample = JSON.stringify(
    {
      source: "apple_shortcut",
      localDate: todayLocal,
      steps: 10450,
      sleepMinutes: 465,
      zone2Minutes: 38,
      activeMinutes: 52,
      workouts: [
        {
          externalId: `hk-run-${todayLocal}`,
          type: "Outdoor Run",
          startedAt: `${todayLocal}T07:15:00-05:00`,
          durationSec: 2100,
          zone2Minutes: 38,
        },
      ],
    },
    null,
    2,
  );

  async function handleCopy(label: string, text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setCopiedKey(label);
    setTimeout(() => setCopiedKey((prev) => (prev === label ? null : prev)), 1800);
  }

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
              non-opponent manager. You can set up automatic Watch Sync and log metrics to your
              account below right now.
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
                        title={`Lock deadline: ${formatLocalDateTime(activeWindow.allyPickLockUtc)}`}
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
              Boost your lineup by claiming one teammate&apos;s metric category for the week. Your
              current opponent is automatically locked out to prevent manipulation.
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
                {isPickWeekLocked ? (
                  <div className="alert-banner alert-error">
                    Week {pickWeek} locked at{" "}
                    {activeWindow?.allyPickLockUtc.slice(0, 16).replace("T", " ")} UTC. Select an
                    upcoming open week to set your next Ally Flex pick.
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
                      Week {pickWeek} saved claim:{" "}
                      <strong style={{ color: "var(--ink-primary)" }}>
                        {detail.league.memberProfiles[savedPickForTargetWeek.targetUserId]
                          ?.displayName ?? savedPickForTargetWeek.targetUserId}
                      </strong>{" "}
                      ({CATEGORY_LABELS[savedPickForTargetWeek.metricCategory]})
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

      <section className="module" aria-label="Watch sync hub">
        <div className="module-bar">
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <h2 className="module-bar-title">
              <Watch size={16} aria-hidden="true" />
              Watch Sync Hub · Set Up Once, Auto-Sync
            </h2>
            {testResult?.ok ? (
              <span className="stamp stamp-turf">SYNC VERIFIED</span>
            ) : tokens.some((t) => !t.revokedAt) ? (
              <span className="stamp stamp-navy">TOKEN READY</span>
            ) : (
              <span className="stamp stamp-correcting">SETUP NEEDED</span>
            )}
          </div>
          {(isDemoSession || detail.league.isDemo) && !inZeroLeagueLaunchpad ? (
            <button
              type="button"
              className="btn btn-turf btn-sm"
              disabled={busy}
              onClick={() => void onSimulateWatchSync(selectedWeek)}
            >
              <Sparkles size={14} aria-hidden="true" />
              Simulate Watch Sync
            </button>
          ) : null}
        </div>
        <div className="module-subbar">
          <span>
            Configure automatic syncing once — zero daily manual exporting. Watch data (
            <span className="stamp stamp-turf">Watch</span>) automatically outranks{" "}
            <span className="stamp stamp-correcting">Manual</span> logs.
          </span>
        </div>

        <div className="module-body">
          <div
            className="watch-tabs"
            role="tablist"
            aria-label="Choose your watch or wearable type"
          >
            <button
              type="button"
              role="tab"
              aria-selected={watchPath === "apple"}
              className="watch-tab"
              onClick={() => setWatchPath("apple")}
            >
              <span className="watch-tab-head">
                <span>1. Apple Watch</span>
                <span className="stamp stamp-turf">RECOMMENDED</span>
              </span>
              <span className="watch-tab-sub">
                Set up once · automatic background or nightly sync
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={watchPath === "bridge"}
              className="watch-tab"
              onClick={() => setWatchPath("bridge")}
            >
              <span className="watch-tab-head">
                <span>2. Garmin / Oura / Whoop / Fitbit</span>
              </span>
              <span className="watch-tab-sub">On iPhone · auto-syncs via Apple Health</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={watchPath === "android"}
              className="watch-tab"
              onClick={() => setWatchPath("android")}
            >
              <span className="watch-tab-head">
                <span>3. Android / Garmin Web</span>
              </span>
              <span className="watch-tab-sub">CSV / JSON import backfill &amp; manual log</span>
            </button>
          </div>

          {watchPath !== "android" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              {watchPath === "bridge" ? (
                <div className="bridge-callout">
                  <strong style={{ fontSize: "0.86rem" }}>
                    Garmin, Oura, Whoop &amp; Fitbit on iPhone: 2-Step Set-Once Bridge
                  </strong>
                  <ol className="step-list">
                    <li>
                      Open your wearable&apos;s iPhone companion app and turn on{" "}
                      <strong>Write to Apple Health</strong> (Steps, Sleep, Active Minutes,
                      Workouts, Heart Rate).
                    </li>
                    <li>
                      Choose an Apple Health auto-sync method below — once linked, every sync
                      automatically updates your Fantasy Fitness scoreboard.
                    </li>
                  </ol>
                </div>
              ) : null}

              <div
                style={{
                  padding: "12px",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--bg-zebra)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <h3
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: "0.96rem",
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    margin: "0 0 8px",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                  }}
                >
                  <KeyRound size={15} aria-hidden="true" />
                  Step 1 · Your Personal Sync Token
                </h3>

                {isDemoSession ? (
                  <div className="alert-banner alert-neutral">
                    <span className="small muted">
                      Sign in with Google to mint a personal watch sync token (works with both
                      Health Auto Export and Apple Shortcuts).
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={onRequireSignIn}
                    >
                      Sign In to Mint Token
                    </button>
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <input
                        type="text"
                        className="input"
                        style={{ flex: "1 1 180px" }}
                        aria-label="Sync token label"
                        value={tokenLabel}
                        onChange={(e) => setTokenLabel(e.target.value)}
                        placeholder="Apple Watch Auto-Sync"
                      />
                      <button
                        type="button"
                        className="btn btn-turf"
                        disabled={busy || tokenLabel.trim().length < 2}
                        onClick={() => void onMintSyncToken(tokenLabel.trim())}
                      >
                        Mint Sync Token
                      </button>
                    </div>

                    {freshTokenSecret ? (
                      <div className="alert-banner alert-success">
                        <div style={{ minWidth: 0, flex: "1 1 220px" }}>
                          <strong>Copy your sync token now (shown once):</strong>
                          <div className="code-block break-token" style={{ marginTop: "6px" }}>
                            {freshTokenSecret}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleCopy("secret", freshTokenSecret)}
                        >
                          {copiedKey === "secret" ? "Copied" : "Copy Token"}
                        </button>
                      </div>
                    ) : null}

                    {tokens.length > 0 ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {tokens.map((t) => (
                          <div
                            key={t.tokenId}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "8px",
                              flexWrap: "wrap",
                              padding: "8px 10px",
                              borderRadius: "var(--radius-sm)",
                              background: "var(--bg-surface)",
                              border: "1px solid var(--border-subtle)",
                            }}
                          >
                            <div>
                              <div style={{ fontWeight: 700, fontSize: "0.84rem" }}>{t.label}</div>
                              <div className="small muted tabular">
                                Created {t.createdAt.slice(0, 10)} ·{" "}
                                {t.lastUsedAt ? `Used ${t.lastUsedAt.slice(0, 10)}` : "Never used"}
                              </div>
                            </div>
                            {t.revokedAt ? (
                              <span className="stamp stamp-upcoming">Revoked</span>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                disabled={busy}
                                onClick={() => void onRevokeSyncToken(t.tokenId)}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                Revoke
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>

              <div>
                <div className="subtab-row" role="tablist" aria-label="Apple Health sync method">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={appleMethod === "health-auto-export"}
                    className="subtab-btn"
                    onClick={() => setAppleMethod("health-auto-export")}
                  >
                    Health Auto Export (Recommended Auto-Sync)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={appleMethod === "shortcuts"}
                    className="subtab-btn"
                    onClick={() => setAppleMethod("shortcuts")}
                  >
                    Apple Shortcuts (Free Nightly Automation)
                  </button>
                </div>

                {appleMethod === "health-auto-export" ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span className="field-label">Step 2 · Health Auto Export REST URL</span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleCopy("hae-url", haeWebhookUrl)}
                      >
                        {copiedKey === "hae-url" ? (
                          <Check size={14} aria-hidden="true" />
                        ) : (
                          <Copy size={14} aria-hidden="true" />
                        )}
                        {copiedKey === "hae-url" ? "Copied URL" : "Copy URL"}
                      </button>
                    </div>
                    <pre className="code-block break-token">{haeWebhookUrl}</pre>

                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span className="field-label">Header (Authorization)</span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() =>
                          void handleCopy(
                            "hae-header",
                            `Bearer ${!isDemoSession && freshTokenSecret ? freshTokenSecret : "<paste_ff_sync_token>"}`,
                          )
                        }
                      >
                        {copiedKey === "hae-header" ? (
                          <Check size={14} aria-hidden="true" />
                        ) : (
                          <Copy size={14} aria-hidden="true" />
                        )}
                        {copiedKey === "hae-header" ? "Copied Header" : "Copy Bearer"}
                      </button>
                    </div>
                    <pre className="code-block break-token">
                      Authorization: Bearer{" "}
                      {!isDemoSession && freshTokenSecret
                        ? freshTokenSecret
                        : "<paste_ff_sync_token>"}
                    </pre>

                    <ol className="step-list">
                      <li>
                        Open <strong>Health Auto Export</strong> on iPhone →{" "}
                        <strong>Automations → + → REST API</strong>.
                      </li>
                      <li>
                        Paste the URL &amp; Bearer token above, set Format to{" "}
                        <strong>JSON (v2)</strong> and Summarize Data to <strong>By Day</strong>.
                      </li>
                      <li>
                        Set Sync Cadence to <strong>Every 1–4 hours</strong> (or nightly). Done — no
                        manual exporting required!
                      </li>
                    </ol>
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <ol className="step-list" style={{ marginTop: 0 }}>
                      <li>
                        In Apple <strong>Shortcuts</strong>, open the <strong>Automation</strong>{" "}
                        tab → <strong>+</strong> → <strong>Time of Day</strong> (e.g. 11:30 PM
                        Daily) and choose <strong>Run Immediately</strong> so it runs automatically
                        without asking.
                      </li>
                      <li>
                        Add <strong>Get Contents of URL</strong> (Method: <code>POST</code>, Header:{" "}
                        <code>Authorization: Bearer &lt;paste_ff_sync_token&gt;</code>) sending
                        Apple Health data to:
                      </li>
                    </ol>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span className="field-label">Shortcuts Endpoint</span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleCopy("sc-url", shortcutWebhookUrl)}
                      >
                        {copiedKey === "sc-url" ? (
                          <Check size={14} aria-hidden="true" />
                        ) : (
                          <Copy size={14} aria-hidden="true" />
                        )}
                        {copiedKey === "sc-url" ? "Copied URL" : "Copy URL"}
                      </button>
                    </div>
                    <pre className="code-block break-token">{shortcutWebhookUrl}</pre>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span className="field-label">JSON Body Template</span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleCopy("sc-json", shortcutPayloadExample)}
                      >
                        {copiedKey === "sc-json" ? (
                          <Check size={14} aria-hidden="true" />
                        ) : (
                          <Copy size={14} aria-hidden="true" />
                        )}
                        {copiedKey === "sc-json" ? "Copied JSON" : "Copy JSON"}
                      </button>
                    </div>
                    <pre className="code-block">{shortcutPayloadExample}</pre>
                  </div>
                )}

                <div
                  style={{
                    marginTop: "12px",
                    paddingTop: "12px",
                    borderTop: "1px solid var(--border-subtle)",
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "end",
                    gap: "8px",
                  }}
                >
                  <div className="field-group" style={{ flex: "1 1 240px" }}>
                    <label className="field-label" htmlFor="test-sync-token">
                      Step 3 · Verify Your Token (Zero Writes)
                    </label>
                    <input
                      id="test-sync-token"
                      type="password"
                      autoComplete="off"
                      className="input"
                      value={testTokenInput}
                      onChange={(e) => setTestTokenInput(e.target.value)}
                      placeholder="Paste ff_sync_... token to verify connection"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || !testTokenInput.trim()}
                    onClick={() => {
                      void onTestSyncToken(testTokenInput.trim()).then((res) => setTestResult(res));
                    }}
                  >
                    <CheckCircle2 size={15} aria-hidden="true" />
                    Test Sync Connection
                  </button>
                  {testResult ? (
                    <span className={testResult.ok ? "stamp stamp-turf" : "stamp stamp-live"}>
                      {testResult.ok
                        ? `CONNECTED · ${testResult.label ?? "Active Token"}`
                        : (testResult.error ?? "FAILED")}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div className="dropzone">
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <FileSpreadsheet size={18} color="#0052A5" aria-hidden="true" />
                  <strong>
                    Backfill CSV / JSON Export (Health Auto Export, Apple Health CSV, Garmin CSV)
                  </strong>
                </div>
                <p className="small muted" style={{ margin: 0 }}>
                  Parsed locally in your browser into 14-day batches. CSV/JSON imports write as{" "}
                  <code>Manual</code> priority so they never overwrite verified Watch auto-sync
                  days.
                </p>
                <div
                  style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}
                >
                  <input
                    id="health-import-file"
                    type="file"
                    accept=".csv,.json,text/csv,application/json"
                    className="input"
                    style={{ width: "auto", maxWidth: "100%" }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      void file
                        .text()
                        .then((text) => {
                          try {
                            const parsed = parseHealthImportText(text, {
                              fileName: file.name,
                              defaultTimeZone: detail.league.timezone,
                            });
                            setImportResult(parsed);
                            setImportFileName(file.name);
                            setImportError(null);
                          } catch (err) {
                            setImportResult(null);
                            setImportFileName(file.name);
                            setImportError(
                              err instanceof Error ? err.message : "Could not parse health file.",
                            );
                          }
                        })
                        .catch((err: unknown) => {
                          setImportResult(null);
                          setImportFileName(file.name);
                          setImportError(
                            err instanceof Error ? err.message : "Could not read selected file.",
                          );
                        });
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      const targetEl =
                        typeof document !== "undefined"
                          ? document.getElementById("manual-date")
                          : null;
                      targetEl?.scrollIntoView({ behavior: "smooth", block: "center" });
                      targetEl?.focus();
                    }}
                  >
                    Jump to Quick Log
                  </button>
                </div>
              </div>

              {importError ? (
                <div className="alert-banner alert-error" role="alert">
                  <span>
                    <strong>{importFileName ?? "Import"}:</strong> {importError}
                  </span>
                </div>
              ) : null}

              {importResult ? (
                <div
                  style={{
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "var(--radius-sm)",
                    padding: "12px",
                    background: "var(--bg-surface)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "10px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "8px",
                      flexWrap: "wrap",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span className="stamp stamp-navy">{importResult.format}</span>
                      <strong className="tabular">
                        {importResult.days.length} day(s) · {importResult.workouts.length}{" "}
                        workout(s) · {importResult.batches.length} batch(es)
                      </strong>
                    </div>
                    {isDemoSession ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={onRequireSignIn}
                      >
                        Sign In to Import
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busy || importResult.batches.length === 0}
                        onClick={() => {
                          void onImportHealthBatches(importResult.batches).then((ok) => {
                            if (ok) {
                              setImportResult(null);
                              setImportFileName(null);
                            }
                          });
                        }}
                      >
                        Import {importResult.days.length} Days
                      </button>
                    )}
                  </div>

                  {importResult.warnings.length > 0 ? (
                    <div
                      className="alert-banner alert-neutral"
                      style={{ borderLeft: "4px solid var(--flag-gold)" }}
                    >
                      <span className="small">
                        {importResult.warnings.length} row(s) skipped:{" "}
                        {importResult.warnings.slice(0, 3).join(" · ")}
                      </span>
                    </div>
                  ) : null}

                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th className="num">Steps</th>
                          <th className="num">Sleep</th>
                          <th className="num">Zone 2</th>
                          <th className="num">Active</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importResult.days.slice(0, 7).map((d) => (
                          <tr key={d.localDate}>
                            <td className="tabular">{d.localDate}</td>
                            <td className="num tabular">{d.steps.toLocaleString()}</td>
                            <td className="num tabular">{formatSleepDuration(d.sleepMinutes)}</td>
                            <td className="num tabular">{d.zone2Minutes}m</td>
                            <td className="num tabular">{d.activeMinutes}m</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}

              <div className="alert-banner alert-neutral">
                <span className="small muted">
                  Direct cloud connections for Garmin, Fitbit, Strava, and Android Health Connect
                  are planned post-MVP. Until then, use CSV/JSON backfill or the Quick Manual Log
                  below.
                </span>
              </div>
            </div>
          )}
        </div>
      </section>

      <div className="grid-2">
        <section className="module">
          <div className="module-bar">
            <h2 className="module-bar-title">
              <PlusCircle size={16} aria-hidden="true" />
              Quick Manual Log &amp; Correction
            </h2>
            <span className="stamp stamp-correcting">MANUAL</span>
          </div>
          <div className="module-subbar">
            <span>
              Use for quick corrections or single-day logs; automated Watch sync takes precedence
              automatically.
            </span>
          </div>

          <div className="module-body">
            <form
              style={{ display: "flex", flexDirection: "column", gap: "12px" }}
              onSubmit={(e) => {
                e.preventDefault();
                const parsedWorkoutMin = Math.max(0, Number(workoutMinutes) || 0);
                const parsedVo2 = vo2Max.trim() !== "" ? Number(vo2Max) : undefined;
                const parsedRhr = restingHr.trim() !== "" ? Number(restingHr) : undefined;
                void onSubmitManualMetrics({
                  localDate,
                  steps: Number(steps) || 0,
                  sleepMinutes: Number(sleepMinutes) || 0,
                  zone2Minutes: Number(zone2Minutes) || 0,
                  activeMinutes: Number(activeMinutes) || 0,
                  workoutMinutes: parsedWorkoutMin,
                  ...(parsedVo2 !== undefined && Number.isFinite(parsedVo2)
                    ? { vo2Max: parsedVo2 }
                    : {}),
                  ...(parsedRhr !== undefined && Number.isFinite(parsedRhr)
                    ? { restingHr: parsedRhr }
                    : {}),
                  ...(parsedWorkoutMin <= 0 ? { clearManualWorkoutDates: [localDate] } : {}),
                });
              }}
            >
              <div className="grid-2">
                <div className="field-group" style={{ gridColumn: "1 / -1" }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "8px",
                    }}
                  >
                    <label className="field-label" htmlFor="manual-date">
                      Calendar Date ({detail.league.timezone})
                    </label>
                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setLocalDate(todayLocal)}
                      >
                        Today
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setLocalDate(yesterdayLocal)}
                      >
                        Yesterday
                      </button>
                    </div>
                  </div>
                  <input
                    id="manual-date"
                    type="date"
                    className="input tabular"
                    value={localDate}
                    onChange={(e) => setLocalDate(e.target.value)}
                    required
                  />
                </div>

                <div className="field-group" style={{ gridColumn: "1 / -1" }}>
                  <div className="sleep-trio">
                    <div className="field-group">
                      <label className="field-label" htmlFor="manual-sleep-hours">
                        Sleep (hrs)
                      </label>
                      <input
                        id="manual-sleep-hours"
                        type="number"
                        min={0}
                        max={24}
                        className="input tabular"
                        value={parsedSleepParts.hours}
                        onChange={(e) => {
                          const nextHrs = Number(e.target.value);
                          setSleepMinutes(
                            String(hoursMinutesToSleepMinutes(nextHrs, parsedSleepParts.minutes)),
                          );
                        }}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="manual-sleep-mins">
                        Sleep (min)
                      </label>
                      <input
                        id="manual-sleep-mins"
                        type="number"
                        min={0}
                        max={59}
                        className="input tabular"
                        value={parsedSleepParts.minutes}
                        onChange={(e) => {
                          const nextMins = Number(e.target.value);
                          setSleepMinutes(
                            String(hoursMinutesToSleepMinutes(parsedSleepParts.hours, nextMins)),
                          );
                        }}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="manual-sleep">
                        Total Sleep (min)
                      </label>
                      <input
                        id="manual-sleep"
                        type="number"
                        min={0}
                        max={1440}
                        className="input tabular"
                        value={sleepMinutes}
                        onChange={(e) => setSleepMinutes(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="manual-steps">
                    Steps
                  </label>
                  <input
                    id="manual-steps"
                    type="number"
                    min={0}
                    max={100000}
                    className="input tabular"
                    value={steps}
                    onChange={(e) => setSteps(e.target.value)}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="manual-zone2">
                    Zone 2 Aerobic (min)
                  </label>
                  <input
                    id="manual-zone2"
                    type="number"
                    min={0}
                    max={720}
                    className="input tabular"
                    value={zone2Minutes}
                    onChange={(e) => setZone2Minutes(e.target.value)}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="manual-active">
                    Active Minutes
                  </label>
                  <input
                    id="manual-active"
                    type="number"
                    min={0}
                    max={720}
                    className="input tabular"
                    value={activeMinutes}
                    onChange={(e) => setActiveMinutes(e.target.value)}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="manual-workout">
                    Workout Duration (min)
                  </label>
                  <input
                    id="manual-workout"
                    type="number"
                    min={0}
                    max={720}
                    className="input tabular"
                    value={workoutMinutes}
                    onChange={(e) => setWorkoutMinutes(e.target.value)}
                  />
                  <span className="small muted">
                    Set to 0 to clear manual workout on this date.
                  </span>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="manual-vo2">
                    VO2 Max (optional)
                  </label>
                  <input
                    id="manual-vo2"
                    type="number"
                    step="0.1"
                    min={10}
                    max={100}
                    className="input tabular"
                    value={vo2Max}
                    onChange={(e) => setVo2Max(e.target.value)}
                    placeholder="e.g. 46.5"
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="manual-rhr">
                    Resting HR (bpm, optional)
                  </label>
                  <input
                    id="manual-rhr"
                    type="number"
                    min={25}
                    max={220}
                    className="input tabular"
                    value={restingHr}
                    onChange={(e) => setRestingHr(e.target.value)}
                    placeholder="e.g. 54"
                  />
                </div>
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Save Manual Metrics
              </button>
            </form>
          </div>
        </section>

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
                ? `${metricsRange.from} to ${metricsRange.to} · Click any day to load into Quick Log`
                : "Click any day row to load values into Quick Log"}
            </span>
          </div>

          {(() => {
            const browserTimeZone =
              typeof Intl !== "undefined"
                ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
                : "America/Los_Angeles";
            const ledgerTimeZone = inZeroLeagueLaunchpad ? browserTimeZone : detail.league.timezone;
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
              setLocalDate(row.localDate);
              if (row.steps !== undefined) setSteps(String(row.steps));
              if (row.sleepMinutes !== undefined) setSleepMinutes(String(row.sleepMinutes));
              if (row.zone2Minutes !== undefined) setZone2Minutes(String(row.zone2Minutes));
              if (row.activeMinutes !== undefined) setActiveMinutes(String(row.activeMinutes));
              setWorkoutMinutes(String(entry.workoutMinutes));
              setVo2Max(row.vo2Max !== undefined ? String(row.vo2Max) : "");
              setRestingHr(row.restingHr !== undefined ? String(row.restingHr) : "");
            };

            const provBadge = (prov: string) => {
              if (prov === "shortcut" || prov === "oauth") {
                return { cls: "stamp stamp-turf", label: "Watch" };
              }
              if (prov === "manual") {
                return { cls: "stamp stamp-correcting", label: "Manual" };
              }
              if (prov === "simulator") {
                return { cls: "stamp stamp-navy", label: "Sim" };
              }
              return { cls: "stamp stamp-upcoming", label: "Empty" };
            };

            if (ledgerEntries.length === 0) {
              return (
                <div className="module-body">
                  <p className="muted small" style={{ margin: 0 }}>
                    No watch or manual entries logged in the last 7 days yet. Save a day on the left
                    or connect Auto-Sync above to populate your ledger.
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
                                  aria-label={`Load ${row.localDate} metrics into Quick Log`}
                                  onClick={() => loadDayIntoForm(entry)}
                                >
                                  {row.localDate}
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
                          <strong className="tabular">{row.localDate}</strong>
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
    </div>
  );
}
