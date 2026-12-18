import {
  LEAGUE_MEDIAN_OPPONENT_ID,
  METRIC_CATEGORIES,
  type MetricCategory,
  type PlayoffSeedMatchup,
} from "@fantasy-fitness/scoring-engine";
import { Check, Copy, KeyRound, Lock, PlusCircle, Sparkles, Trash2, Watch } from "lucide-react";
import { useEffect, useState } from "react";
import type { IngestTokenSummary, LeagueDetailResponse, MatchupsResponse } from "../lib/types.js";
import { TeamShield } from "./TeamShield.js";

interface AllyAndSyncViewProps {
  detail: LeagueDetailResponse;
  matchupsData: MatchupsResponse;
  selectedWeek: number;
  currentUserId: string;
  isDemoSession: boolean;
  savedAllyPicksByWeek: Record<number, { targetUserId: string; metricCategory: MetricCategory }>;
  playoffMatchups?: readonly PlayoffSeedMatchup[] | undefined;
  onLoadWeekPicks?: (week: number) => void;
  tokens: IngestTokenSummary[];
  freshTokenSecret: string | null;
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
  }) => Promise<void>;
  onSimulateWatchSync: (weekNumber: number) => Promise<void>;
  onMintSyncToken: (label: string) => Promise<void>;
  onRevokeSyncToken: (tokenId: string) => Promise<void>;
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
  savedAllyPicksByWeek,
  playoffMatchups,
  onLoadWeekPicks,
  tokens,
  freshTokenSecret,
  onSaveAllyPick,
  onSubmitManualMetrics,
  onSimulateWatchSync,
  onMintSyncToken,
  onRevokeSyncToken,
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

  const defaultLocalDate =
    detail.weeks.find((w) => w.weekNumber === detail.currentWeekNumber)?.localDates[0] ??
    new Date().toISOString().slice(0, 10);
  const [localDate, setLocalDate] = useState<string>(defaultLocalDate);
  const [steps, setSteps] = useState<string>("9500");
  const [sleepMinutes, setSleepMinutes] = useState<string>("450");
  const [zone2Minutes, setZone2Minutes] = useState<string>("35");
  const [activeMinutes, setActiveMinutes] = useState<string>("48");
  const [workoutMinutes, setWorkoutMinutes] = useState<string>("35");

  const [tokenLabel, setTokenLabel] = useState<string>("Apple Watch Ultra Shortcut");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const webhookUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/ingest/metrics`
      : "https://YOUR_APP_URL/api/ingest/metrics";

  const shortcutPayloadExample = JSON.stringify(
    {
      source: "apple_shortcut",
      localDate: "2026-12-18",
      steps: 10450,
      sleepMinutes: 465,
      zone2Minutes: 38,
      activeMinutes: 52,
      workouts: [
        {
          externalId: "hk-run-2026-12-18",
          type: "Outdoor Run",
          startedAt: "2026-12-18T07:15:00-05:00",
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
    setTimeout(() => setCopiedKey(null), 1800);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="module">
        <div className="module-bar">
          <div>
            <h2 className="module-bar-title">
              <span className="slot-tag is-flex" style={{ minWidth: "40px" }}>
                FLEX
              </span>
              Weekly Ally Flex Slot
            </h2>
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

      <div className="grid-2">
        <section className="module">
          <div className="module-bar">
            <h2 className="module-bar-title">
              <PlusCircle size={16} aria-hidden="true" />
              Manual Game Log & Daily Entry
            </h2>
            {detail.league.isDemo ? (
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
              Every manually logged day carries a{" "}
              <span className="stamp stamp-correcting">Manual</span> audit stamp inside the box
              score.
            </span>
          </div>

          <div className="module-body">
            <form
              style={{ display: "flex", flexDirection: "column", gap: "12px" }}
              onSubmit={(e) => {
                e.preventDefault();
                void onSubmitManualMetrics({
                  localDate,
                  steps: Number(steps) || 0,
                  sleepMinutes: Number(sleepMinutes) || 0,
                  zone2Minutes: Number(zone2Minutes) || 0,
                  activeMinutes: Number(activeMinutes) || 0,
                  workoutMinutes: Number(workoutMinutes) || 0,
                });
              }}
            >
              <div className="grid-2">
                <div className="field-group">
                  <label className="field-label" htmlFor="manual-date">
                    Calendar Date
                  </label>
                  <input
                    id="manual-date"
                    type="date"
                    className="input tabular"
                    value={localDate}
                    onChange={(e) => setLocalDate(e.target.value)}
                    required
                  />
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
                  <label className="field-label" htmlFor="manual-sleep">
                    Sleep (minutes)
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
                </div>
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Save Manual Metrics
              </button>
            </form>
          </div>
        </section>

        <section className="module">
          <div className="module-bar">
            <h2 className="module-bar-title">
              <Watch size={16} aria-hidden="true" />
              Apple Watch Beta (1-Tap Shortcut)
            </h2>
            <span className="stamp stamp-dark">BETA</span>
          </div>
          <div className="module-subbar">
            <span>
              Sync Apple Health steps, sleep, Zone 2, active minutes, and workouts straight from an
              iPhone Shortcut.
            </span>
          </div>

          <div
            className="module-body"
            style={{ display: "flex", flexDirection: "column", gap: "12px" }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "8px",
                  flexWrap: "wrap",
                }}
              >
                <span className="field-label">1. Shortcut POST URL</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleCopy("url", webhookUrl)}
                >
                  {copiedKey === "url" ? (
                    <Check size={14} aria-hidden="true" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                  {copiedKey === "url" ? "Copied" : "Copy URL"}
                </button>
              </div>
              <pre className="code-block">{webhookUrl}</pre>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "8px",
                  flexWrap: "wrap",
                }}
              >
                <span className="field-label">
                  2. JSON Body Template (Header: Authorization: Bearer &lt;token&gt;)
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleCopy("json", shortcutPayloadExample)}
                >
                  {copiedKey === "json" ? (
                    <Check size={14} aria-hidden="true" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                  {copiedKey === "json" ? "Copied" : "Copy JSON"}
                </button>
              </div>
              <pre className="code-block">{shortcutPayloadExample}</pre>
            </div>

            <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "12px" }}>
              <h3
                style={{
                  fontFamily: "var(--font-display)",
                  fontSize: "0.96rem",
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                  margin: "0 0 10px",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <KeyRound size={15} aria-hidden="true" />
                3. Personal Sync Tokens
              </h3>

              {isDemoSession ? (
                <div className="alert-banner alert-neutral">
                  <span className="small muted">
                    Sign in with Google to mint revocable personal Apple Watch sync tokens.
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
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    <input
                      type="text"
                      className="input"
                      style={{ flex: "1 1 180px" }}
                      aria-label="Sync token label"
                      value={tokenLabel}
                      onChange={(e) => setTokenLabel(e.target.value)}
                      placeholder="Apple Watch Shortcut"
                    />
                    <button
                      type="button"
                      className="btn btn-turf"
                      disabled={busy || tokenLabel.trim().length < 2}
                      onClick={() => void onMintSyncToken(tokenLabel.trim())}
                    >
                      Mint Token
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

                  {tokens.map((t) => (
                    <div
                      key={t.tokenId}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                        padding: "9px 11px",
                        borderRadius: "var(--radius-sm)",
                        background: "var(--bg-zebra)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: "0.85rem" }}>{t.label}</div>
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
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
