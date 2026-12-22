import {
  ALLY_FLEX_MULTIPLIER,
  assignWeeklyAlly,
  LEAGUE_MEDIAN_OPPONENT_ID,
  METRIC_CATEGORIES,
  type MetricCategory,
  type PlayoffSeedMatchup,
  playoffMatchupWeeks,
} from "@fantasy-fitness/scoring-engine";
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
  onSaveAllyPick: (weekNumber: number, metricCategory: MetricCategory) => Promise<void>;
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
            playoffMatchupWeeks(pm).includes(pickWeek) &&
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

  // The ally is drawn by the league each week (never you or your opponent); you choose the category.
  // Once the week is scored the server's draw is shown; before that the same draw is computed here.
  const isFuturePlayoffWeekWithoutOpponent =
    pickWeek > detail.league.regularSeasonWeeks && !myPlayoffMatch;
  const drawnAllyUid =
    (matchupAllyFlex?.valid ? matchupAllyFlex.targetUserId : null) ??
    savedPickForTargetWeek?.targetUserId ??
    (isFuturePlayoffWeekWithoutOpponent
      ? null
      : assignWeeklyAlly({
          pickerId: currentUserId,
          weekNumber: pickWeek,
          opponentUserId: opponentUid,
          leagueMemberIds: detail.league.memberUids,
          seed: detail.league.scheduleSeed,
        }));
  const drawnAllyName = drawnAllyUid
    ? (detail.league.memberProfiles[drawnAllyUid]?.displayName ?? drawnAllyUid)
    : null;

  const savedCategory = savedPickForTargetWeek?.metricCategory;
  const [selectedMetric, setSelectedMetric] = useState<MetricCategory>(savedCategory ?? "steps");

  useEffect(() => {
    if (savedCategory) {
      setSelectedMetric(savedCategory);
    }
  }, [savedCategory]);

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
              <span className="stamp stamp-navy">CARRIED OVER</span>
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
            Each week the league draws you a random ally (never your opponent). Pick one of their
            categories and you bank {ALLY_FLEX_MULTIPLIER * 100}% of its points. Miss the lock and
            last week&apos;s category carries over.
          </span>
        </div>

        <div className="module-body">
          {readOnlyViewer ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {savedPickForTargetWeek ? (
                <div className="alert-banner alert-neutral">
                  <span>
                    Week {pickWeek} ally:{" "}
                    <strong style={{ color: "var(--ink-primary)" }}>
                      {detail.league.memberProfiles[savedPickForTargetWeek.targetUserId]
                        ?.displayName ?? savedPickForTargetWeek.targetUserId}
                    </strong>{" "}
                    ({CATEGORY_LABELS[savedPickForTargetWeek.metricCategory]})
                    {matchupAllyFlex?.isAutoRolledOver ? " · Carried from last week" : ""}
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
                  {drawnAllyName
                    ? `Week ${pickWeek} ally: ${drawnAllyName}. No category chosen yet.`
                    : `Your Week ${pickWeek} ally is drawn once your opponent is set.`}
                </p>
              )}
              <p className="small muted" style={{ margin: 0 }}>
                Choose your weekly Ally Flex category in the Fantasy Fitness mobile app.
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

              {drawnAllyUid && drawnAllyName ? (
                <div className="ally-card">
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                    <TeamShield userId={drawnAllyUid} displayName={drawnAllyName} size="sm" />
                    <span style={{ fontWeight: 800, fontSize: "0.9rem" }}>{drawnAllyName}</span>
                    <span className="stamp stamp-navy">WEEK {pickWeek} ALLY</span>
                  </span>
                  <span className="small muted">
                    Drawn at random for you this week. Pick which of their categories to bank.
                  </span>
                </div>
              ) : (
                <div className="alert-banner alert-neutral">
                  Your Week {pickWeek} ally is drawn once your playoff opponent is set. You can
                  still choose the category now.
                </div>
              )}

              <div className="grid-2" style={{ alignItems: "end" }}>
                <div className="field-group">
                  <label className="field-label" htmlFor="ally-metric-category">
                    Ally Category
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
                    disabled={busy || isPickWeekLocked}
                    onClick={() => void onSaveAllyPick(pickWeek, selectedMetric)}
                  >
                    Save Week {pickWeek} Ally Flex
                  </button>
                </div>
              </div>

              {savedPickForTargetWeek ? (
                <div className="alert-banner alert-neutral">
                  <span>
                    Week {pickWeek} ally:{" "}
                    <strong style={{ color: "var(--ink-primary)" }}>
                      {detail.league.memberProfiles[savedPickForTargetWeek.targetUserId]
                        ?.displayName ?? savedPickForTargetWeek.targetUserId}
                    </strong>{" "}
                    ({CATEGORY_LABELS[savedPickForTargetWeek.metricCategory]})
                    {matchupAllyFlex?.isAutoRolledOver ? " · Carried from last week" : ""}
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
