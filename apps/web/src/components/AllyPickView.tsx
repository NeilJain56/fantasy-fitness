import {
  ALLY_FLEX_MULTIPLIER,
  assignWeeklyAlly,
  LEAGUE_MEDIAN_OPPONENT_ID,
  METRIC_CATEGORIES,
  type MetricCategory,
  type PlayoffSeedMatchup,
  playoffMatchupWeeks,
} from "@fantasy-fitness/scoring-engine";
import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import {
  formatCalendarRange,
  formatLocalDateTime,
  formatLockCountdown,
} from "../lib/mvp-helpers.js";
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
  /** Saves the week's ally metric; resolves false when the save failed. */
  onSaveAllyPick: (weekNumber: number, metricCategory: MetricCategory) => Promise<boolean>;
  /** Web viewer: show the current pick and point to the mobile app to change it. */
  readOnlyViewer?: boolean | undefined;
}

const CATEGORY_LABELS: Record<MetricCategory, string> = {
  steps: "Steps",
  sleep: "Sleep",
  zone2Minutes: "Zone 2",
  activeMinutes: "Active + workouts",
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
  readOnlyViewer = false,
}: AllyPickViewProps) {
  // The pick is always for the next week that hasn't locked yet (no week picker).
  const pickWeek =
    detail.weeks.find((w) => Date.now() < Date.parse(w.allyPickLockUtc))?.weekNumber ??
    selectedWeek;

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
  const [selectedMetric, setSelectedMetric] = useState<MetricCategory | null>(
    savedCategory ?? null,
  );
  const [savingMetric, setSavingMetric] = useState<MetricCategory | null>(null);

  useEffect(() => {
    if (savedCategory) {
      setSelectedMetric(savedCategory);
    }
  }, [savedCategory]);

  // Only this tab's own save blocks a tap; unrelated background refreshes don't.
  const canPick = !readOnlyViewer && !isPickWeekLocked && detail.league.memberUids.length > 2;

  async function handlePick(metric: MetricCategory) {
    if (!canPick || savingMetric || metric === selectedMetric) return;
    const previous = selectedMetric;
    setSelectedMetric(metric);
    setSavingMetric(metric);
    const ok = await onSaveAllyPick(pickWeek, metric).catch(() => false);
    if (!ok) setSelectedMetric(previous);
    setSavingMetric(null);
  }

  const countdown = activeWindow ? formatLockCountdown(activeWindow.allyPickLockUtc) : null;
  const weekRange = activeWindow
    ? formatCalendarRange(activeWindow.startLocalDate, activeWindow.endLocalDate)
    : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="module" aria-label="Weekly Ally pick">
        <div className="module-body ally-pick">
          <p className="ally-week-line tabular">
            Week {pickWeek}
            {weekRange ? ` · ${weekRange}` : ""}
            {countdown ? (
              <span
                className={countdown.locked ? "ally-lock is-locked" : "ally-lock"}
                title={
                  activeWindow
                    ? `Locks ${formatLocalDateTime(activeWindow.allyPickLockUtc, detail.league.timezone)}`
                    : undefined
                }
              >
                {countdown.label}
              </span>
            ) : null}
          </p>

          {detail.league.memberUids.length <= 2 ? (
            <p className="small muted" style={{ margin: 0 }}>
              Ally Flex starts once your league has 3 or more managers.
            </p>
          ) : (
            <>
              <div className="ally-who">
                {drawnAllyUid && drawnAllyName ? (
                  <>
                    <TeamShield userId={drawnAllyUid} displayName={drawnAllyName} size="md" />
                    <div>
                      <div className="ally-name">{drawnAllyName}</div>
                      <div className="small muted">
                        Your ally this week. You bank {ALLY_FLEX_MULTIPLIER * 100}% of the metric
                        you pick.
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="small muted">
                    Your Week {pickWeek} ally is drawn once your playoff opponent is set. You can
                    pick the metric now.
                  </div>
                )}
              </div>

              <fieldset className="ally-metrics">
                <legend className="sr-only">Ally metric</legend>
                {METRIC_CATEGORIES.map((cat) => {
                  const on = selectedMetric === cat;
                  return (
                    <label
                      key={cat}
                      className={`ally-metric${on ? " is-on" : ""}${!canPick && !on ? " is-disabled" : ""}`}
                    >
                      <input
                        type="radio"
                        name="ally-metric"
                        className="sr-only"
                        value={cat}
                        checked={on}
                        disabled={!canPick && !on}
                        onChange={() => void handlePick(cat)}
                      />
                      <span>{CATEGORY_LABELS[cat]}</span>
                      {on ? <Check size={16} aria-hidden="true" /> : null}
                    </label>
                  );
                })}
              </fieldset>

              <p className="small muted ally-status" role="status">
                {readOnlyViewer
                  ? "Pick your ally metric in the Fantasy Fitness mobile app."
                  : isPickWeekLocked
                    ? "This week's pick is locked."
                    : savingMetric
                      ? "Saving…"
                      : selectedMetric
                        ? matchupAllyFlex?.isAutoRolledOver
                          ? "Carried over from last week. Tap another to switch until it locks."
                          : "Saved. Tap another to switch until it locks."
                        : "No metric picked yet. If you skip it, last week's carries over."}
              </p>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
