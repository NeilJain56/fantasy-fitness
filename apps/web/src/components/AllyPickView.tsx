import {
  LEAGUE_MEDIAN_OPPONENT_ID,
  METRIC_CATEGORIES,
  type MetricCategory,
  type PlayoffSeedMatchup,
} from "@fantasy-fitness/scoring-engine";
import { Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { formatLocalDateTime, formatLockCountdown } from "../lib/mvp-helpers.js";
import type { LeagueDetailResponse, MatchupsResponse } from "../lib/types.js";
import { TeamShield } from "./TeamShield.js";

export interface AllyPickViewProps {
  detail: LeagueDetailResponse;
  matchupsData: MatchupsResponse;
  selectedWeek: number;
  currentUserId: string;
  savedAllyPicksByWeek: Record<number, { targetUserId: string; metricCategory: MetricCategory }>;
  playoffMatchups?: readonly PlayoffSeedMatchup[] | undefined;
  onLoadWeekPicks?: (week: number) => void;
  onSaveAllyPick: (
    weekNumber: number,
    targetUserId: string,
    metricCategory: MetricCategory,
  ) => Promise<void>;
  busy: boolean;
  /** Web viewer: show the current pick and point to the mobile app to change it. */
  readOnlyViewer?: boolean | undefined;
}

const CATEGORY_LABELS: Record<MetricCategory, string> = {
  steps: "Steps",
  sleep: "Sleep Recovery",
  zone2Minutes: "Zone 2 Aerobic",
  activeMinutes: "Active + Workouts",
};

/**
 * The league page's Ally sub-tab: only the weekly Ally Flex pick (docs/specs/league-page-two-tabs.md).
 * Personal watch stats and the sync hub live in Settings.
 */
export function AllyPickView({
  detail,
  matchupsData,
  selectedWeek,
  currentUserId,
  savedAllyPicksByWeek,
  playoffMatchups,
  onLoadWeekPicks,
  onSaveAllyPick,
  busy,
  readOnlyViewer = false,
}: AllyPickViewProps) {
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

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="module" aria-label="Weekly Ally pick">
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
              style={{ color: "var(--ink-on-chrome-soft)" }}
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
          {readOnlyViewer ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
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
              ) : (
                <p className="muted small" style={{ margin: 0 }}>
                  No Ally Flex pick locked for Week {pickWeek} yet.
                </p>
              )}
              <p className="small muted" style={{ margin: 0 }}>
                Draft or update your weekly Ally Flex pick in the Fantasy Fitness mobile app.
              </p>
            </div>
          ) : detail.league.memberUids.length <= 2 ? (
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
                            <Lock
                              size={15}
                              style={{ color: "var(--ink-secondary)" }}
                              aria-hidden="true"
                            />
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
    </div>
  );
}
