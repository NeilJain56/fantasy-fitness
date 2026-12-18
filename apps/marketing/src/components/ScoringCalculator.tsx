import {
  type MetricCategory,
  SCORING_PRESETS,
  type ScoringPresetId,
} from "@fantasy-fitness/scoring-engine";
import { type KeyboardEvent, useMemo, useState } from "react";
import { computeInteractiveWeekPreview } from "../lib/marketing-helpers.js";

const PRESET_ORDER: readonly ScoringPresetId[] = ["balanced", "strength", "endurance", "casual"];

export const PRESET_DISPLAY_SUBTITLES: Record<ScoringPresetId, string> = {
  balanced: "Balanced steps, sleep (7h+ full points), Zone 2, workouts, and 5-day streak.",
  strength:
    "Steps: 0.75/1k to 8k, 0.25/1k (8k–12k) · +6 pts/workout (2/d) · 90m/d active · 4 active days/wk.",
  endurance: "Higher Zone 2 ceiling (360m/wk) and 120m/day active cap for runners and cyclists.",
  casual: "Watch-optional mode built around daily steps, 6h+ sleep, classes, and 4-day streaks.",
};

interface AthleteProfile {
  id: string;
  label: string;
  presetId: ScoringPresetId;
  avgDailySteps: number;
  avgSleepHours: number;
  weeklyZone2Minutes: number;
  avgDailyActiveMinutes: number;
  workoutsPerWeek: number;
  activeDaysPerWeek: number;
  cardioImproved: boolean;
  allyFlexCategory: MetricCategory | "";
}

const ATHLETE_PROFILES: readonly AthleteProfile[] = [
  {
    id: "desk-walker",
    label: "Desk Walker",
    presetId: "balanced",
    avgDailySteps: 8000,
    avgSleepHours: 7,
    weeklyZone2Minutes: 30,
    avgDailyActiveMinutes: 25,
    workoutsPerWeek: 2,
    activeDaysPerWeek: 5,
    cardioImproved: false,
    allyFlexCategory: "zone2Minutes",
  },
  {
    id: "strength-lifter",
    label: "Strength Lifter",
    presetId: "strength",
    avgDailySteps: 7500,
    avgSleepHours: 7.5,
    weeklyZone2Minutes: 60,
    avgDailyActiveMinutes: 70,
    workoutsPerWeek: 6,
    activeDaysPerWeek: 5,
    cardioImproved: false,
    allyFlexCategory: "steps",
  },
  {
    id: "endurance-runner",
    label: "Endurance Runner",
    presetId: "endurance",
    avgDailySteps: 14000,
    avgSleepHours: 7,
    weeklyZone2Minutes: 300,
    avgDailyActiveMinutes: 95,
    workoutsPerWeek: 6,
    activeDaysPerWeek: 6,
    cardioImproved: true,
    allyFlexCategory: "sleep",
  },
  {
    id: "busy-parent",
    label: "Busy Parent",
    presetId: "casual",
    avgDailySteps: 7500,
    avgSleepHours: 6.5,
    weeklyZone2Minutes: 0,
    avgDailyActiveMinutes: 30,
    workoutsPerWeek: 3,
    activeDaysPerWeek: 4,
    cardioImproved: false,
    allyFlexCategory: "steps",
  },
];

// Illustrative teammate week used to preview Ally Flex points under each preset ruleset.
const SAMPLE_TEAMMATE_WEEK = {
  avgDailySteps: 8000,
  avgSleepHours: 7,
  weeklyZone2Minutes: 160,
  avgDailyActiveMinutes: 32,
  workoutsPerWeek: 4,
  activeDaysPerWeek: 6,
};

const ALLY_CATEGORY_OPTIONS: readonly {
  value: MetricCategory;
  shortLabel: string;
  label: string;
}[] = [
  { value: "steps", shortLabel: "STEP", label: "Teammate Steps" },
  { value: "sleep", shortLabel: "SLP", label: "Teammate Sleep" },
  { value: "zone2Minutes", shortLabel: "Z2", label: "Teammate Zone 2" },
  { value: "activeMinutes", shortLabel: "ACT", label: "Teammate Active" },
];

function formatPts(value: number): string {
  return value.toFixed(1);
}

function parseNumberInput(raw: string, max: number): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return Math.min(max, parsed);
}

export function ScoringCalculator() {
  const [presetId, setPresetId] = useState<ScoringPresetId>("balanced");
  const [activeProfileId, setActiveProfileId] = useState<string>("desk-walker");
  const [avgDailySteps, setAvgDailySteps] = useState<number>(8000);
  const [avgSleepHours, setAvgSleepHours] = useState<number>(7);
  const [weeklyZone2Minutes, setWeeklyZone2Minutes] = useState<number>(30);
  const [avgDailyActiveMinutes, setAvgDailyActiveMinutes] = useState<number>(25);
  const [workoutsPerWeek, setWorkoutsPerWeek] = useState<number>(2);
  const [activeDaysPerWeek, setActiveDaysPerWeek] = useState<number>(5);
  const [cardioImproved, setCardioImproved] = useState<boolean>(false);
  const [allyFlexCategory, setAllyFlexCategory] = useState<MetricCategory | "">("zone2Minutes");

  const preset = SCORING_PRESETS[presetId];
  const ruleset = preset.ruleset;
  const cardioEnabled = ruleset.cardioTrendWeeklyBonus > 0;

  const teammatePreview = useMemo(
    () =>
      computeInteractiveWeekPreview({
        presetId,
        ...SAMPLE_TEAMMATE_WEEK,
        cardioImproved: false,
      }),
    [presetId],
  );

  const teammateCategoryPoints: Record<MetricCategory, number> = {
    steps: teammatePreview.stepPoints,
    sleep: teammatePreview.sleepPoints,
    zone2Minutes: teammatePreview.zone2Points,
    activeMinutes: teammatePreview.activePoints,
  };

  const selectedAllyPoints = allyFlexCategory ? teammateCategoryPoints[allyFlexCategory] : 0;

  const preview = useMemo(
    () =>
      computeInteractiveWeekPreview({
        presetId,
        avgDailySteps,
        avgSleepHours,
        weeklyZone2Minutes,
        avgDailyActiveMinutes,
        workoutsPerWeek,
        activeDaysPerWeek,
        cardioImproved: cardioEnabled && cardioImproved,
        allyFlexCategory: allyFlexCategory || null,
        allyFlexTargetPoints: selectedAllyPoints,
      }),
    [
      presetId,
      avgDailySteps,
      avgSleepHours,
      weeklyZone2Minutes,
      avgDailyActiveMinutes,
      workoutsPerWeek,
      activeDaysPerWeek,
      cardioEnabled,
      cardioImproved,
      allyFlexCategory,
      selectedAllyPoints,
    ],
  );

  function applyProfile(profile: AthleteProfile) {
    setActiveProfileId(profile.id);
    setPresetId(profile.presetId);
    setAvgDailySteps(profile.avgDailySteps);
    setAvgSleepHours(profile.avgSleepHours);
    setWeeklyZone2Minutes(profile.weeklyZone2Minutes);
    setAvgDailyActiveMinutes(profile.avgDailyActiveMinutes);
    setWorkoutsPerWeek(profile.workoutsPerWeek);
    setActiveDaysPerWeek(profile.activeDaysPerWeek);
    setCardioImproved(profile.cardioImproved);
    setAllyFlexCategory(profile.allyFlexCategory);
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, idx: number) {
    let targetId: ScoringPresetId | null = null;
    if (event.key === "ArrowRight") {
      targetId = PRESET_ORDER[(idx + 1) % PRESET_ORDER.length] ?? "balanced";
    } else if (event.key === "ArrowLeft") {
      targetId = PRESET_ORDER[(idx - 1 + PRESET_ORDER.length) % PRESET_ORDER.length] ?? "balanced";
    } else if (event.key === "Home") {
      targetId = PRESET_ORDER[0] ?? "balanced";
    } else if (event.key === "End") {
      targetId = PRESET_ORDER[PRESET_ORDER.length - 1] ?? "casual";
    }
    if (!targetId) {
      return;
    }
    event.preventDefault();
    setPresetId(targetId);
    setActiveProfileId("");
    document.getElementById(`preset-tab-${targetId}`)?.focus();
  }

  const sleepSweetHours = (ruleset.sleepSweetSpotMinMinutes / 60).toFixed(
    ruleset.sleepSweetSpotMinMinutes % 60 === 0 ? 0 : 1,
  );
  const sleepModHours = (ruleset.sleepModerateMinMinutes / 60).toFixed(
    ruleset.sleepModerateMinMinutes % 60 === 0 ? 0 : 1,
  );
  const streakBonusEarned = preview.consistencyPoints > 0;
  const selectedAllyMeta = ALLY_CATEGORY_OPTIONS.find((opt) => opt.value === allyFlexCategory);
  const clampedActiveDays = Math.min(7, Math.max(0, Math.trunc(activeDaysPerWeek)));

  return (
    <section id="score-your-week" className="page-section" aria-labelledby="calc-heading">
      <div className="section-intro">
        <span className="section-kicker">Try the Scoring</span>
        <h2 id="calc-heading" className="section-title">
          Estimate your weekly score
        </h2>
        <p className="section-lede">
          Switch presets or tap an athlete profile to see how lifters, runners, walkers, and busy
          weeks stack up under league scoring rules.
        </p>
      </div>

      <div className="module">
        <div className="module-bar">
          <div className="module-bar-title">Weekly Score Calculator</div>
          <div className="calc-bar-totals tabular" aria-live="polite">
            <span className="calc-bar-stat">
              <span className="calc-bar-label">OWN</span> {formatPts(preview.ownTotalPoints)}
            </span>
            <span className="calc-bar-sep" aria-hidden="true">
              ·
            </span>
            <span className="calc-bar-stat">
              <span className="calc-bar-label">FLEX</span> {formatPts(preview.allyFlexPoints)}
            </span>
            <span className="calc-bar-sep" aria-hidden="true">
              ·
            </span>
            <span className="calc-bar-total">
              <span className="calc-bar-label">TOTAL</span> {formatPts(preview.totalPoints)}
            </span>
          </div>
        </div>

        <div className="calc-preset-tabs-wrap">
          <div className="preset-tablist" role="tablist" aria-label="Scoring presets">
            {PRESET_ORDER.map((id, idx) => {
              const p = SCORING_PRESETS[id];
              const selected = id === presetId;
              return (
                <button
                  key={id}
                  id={`preset-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="calculator-panel"
                  tabIndex={selected ? 0 : -1}
                  className={`preset-tab${selected ? " preset-tab-active" : ""}`}
                  onClick={() => {
                    setPresetId(id);
                    setActiveProfileId("");
                  }}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
        </div>

        <div
          id="calculator-panel"
          role="tabpanel"
          aria-labelledby={`preset-tab-${presetId}`}
          className="calc-panel"
        >
          <div className="calc-subtitle-bar">
            <p className="calc-subtitle">{PRESET_DISPLAY_SUBTITLES[presetId]}</p>
            <p className="calc-rest-note">
              Rest days only score sleep in this estimator (all 7 days count in live leagues).
            </p>
          </div>

          <div className="calc-profiles">
            <span className="calc-profiles-label">Quick-fill:</span>
            <div className="calc-profile-list">
              {ATHLETE_PROFILES.map((profile) => {
                const isActive = activeProfileId === profile.id;
                return (
                  <button
                    key={profile.id}
                    type="button"
                    className={`profile-btn${isActive ? " profile-btn-active" : ""}`}
                    aria-pressed={isActive}
                    onClick={() => applyProfile(profile)}
                  >
                    {profile.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="calc-readout-strip tabular" aria-live="polite">
            <div className="calc-readout-item">
              <span className="calc-readout-label">Own</span>
              <span className="calc-readout-val">{formatPts(preview.ownTotalPoints)}</span>
            </div>
            <div className="calc-readout-item">
              <span className="calc-readout-label">Flex</span>
              <span className="calc-readout-val calc-readout-flex">
                {formatPts(preview.allyFlexPoints)}
              </span>
            </div>
            <div className="calc-readout-item">
              <span className="calc-readout-label">Total</span>
              <span className="calc-readout-total">{formatPts(preview.totalPoints)}</span>
            </div>
          </div>

          <div className="calc-grid">
            <div className="calc-controls">
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="calc-steps" className="field-label">
                    Steps / Active Day
                  </label>
                  <input
                    id="calc-steps"
                    type="number"
                    min={0}
                    max={30000}
                    step={250}
                    value={avgDailySteps}
                    className="field-input tabular"
                    onChange={(e) => {
                      setActiveProfileId("");
                      setAvgDailySteps(parseNumberInput(e.target.value, 30000));
                    }}
                  />
                  <span className="field-hint tabular">
                    Cap: {ruleset.stepsTier2Cap.toLocaleString("en-US")}/day
                  </span>
                </div>

                <div className="field">
                  <label htmlFor="calc-sleep" className="field-label">
                    Avg Sleep / Night
                  </label>
                  <input
                    id="calc-sleep"
                    type="number"
                    min={0}
                    max={12}
                    step={0.5}
                    value={avgSleepHours}
                    className="field-input tabular"
                    onChange={(e) => {
                      setActiveProfileId("");
                      setAvgSleepHours(parseNumberInput(e.target.value, 12));
                    }}
                  />
                  <span className="field-hint tabular">
                    {sleepSweetHours}h+ = {ruleset.sleepSweetSpotPoints}, {sleepModHours}–&lt;
                    {sleepSweetHours}h = {ruleset.sleepModeratePoints}, &lt;{sleepModHours}h = 0
                    pts/night
                  </span>
                </div>

                <div className="field">
                  <label htmlFor="calc-zone2" className="field-label">
                    Zone 2 Mins / Wk
                  </label>
                  <input
                    id="calc-zone2"
                    type="number"
                    min={0}
                    max={600}
                    step={10}
                    value={weeklyZone2Minutes}
                    className="field-input tabular"
                    onChange={(e) => {
                      setActiveProfileId("");
                      setWeeklyZone2Minutes(parseNumberInput(e.target.value, 600));
                    }}
                  />
                  <span className="field-hint tabular">
                    {ruleset.zone2WeeklyCapMinutes > 0
                      ? `Cap: ${ruleset.zone2WeeklyCapMinutes} min/wk`
                      : "Off in preset"}
                  </span>
                </div>

                <div className="field">
                  <label htmlFor="calc-active-mins" className="field-label">
                    Active Mins / Active Day
                  </label>
                  <input
                    id="calc-active-mins"
                    type="number"
                    min={0}
                    max={180}
                    step={5}
                    value={avgDailyActiveMinutes}
                    className="field-input tabular"
                    onChange={(e) => {
                      setActiveProfileId("");
                      setAvgDailyActiveMinutes(parseNumberInput(e.target.value, 180));
                    }}
                  />
                  <span className="field-hint tabular">
                    Cap: {ruleset.activeDailyCapMinutes} min/day
                  </span>
                </div>

                <div className="field">
                  <label htmlFor="calc-workouts" className="field-label">
                    Workouts / Week
                  </label>
                  <input
                    id="calc-workouts"
                    type="number"
                    min={0}
                    max={14}
                    step={1}
                    value={workoutsPerWeek}
                    className="field-input tabular"
                    onChange={(e) => {
                      setActiveProfileId("");
                      setWorkoutsPerWeek(Math.trunc(parseNumberInput(e.target.value, 14)));
                    }}
                  />
                  <span className="field-hint tabular">
                    +{ruleset.workoutBonusPoints} pts (max {ruleset.workoutBonusDailyCap}/day)
                  </span>
                </div>

                <div className="field">
                  <label htmlFor="calc-active-days" className="field-label">
                    Active Days / Week
                  </label>
                  <input
                    id="calc-active-days"
                    type="number"
                    min={0}
                    max={7}
                    step={1}
                    value={activeDaysPerWeek}
                    className="field-input tabular"
                    onChange={(e) => {
                      setActiveProfileId("");
                      setActiveDaysPerWeek(Math.trunc(parseNumberInput(e.target.value, 7)));
                    }}
                  />
                  <span className="field-hint tabular">
                    Streak: {ruleset.consistencyDaysThreshold}+ days
                  </span>
                </div>
              </div>

              <div className="field-row-bottom">
                <label
                  className={`checkbox-label${cardioEnabled ? "" : " checkbox-label-disabled"}`}
                  htmlFor="calc-cardio"
                >
                  <input
                    id="calc-cardio"
                    type="checkbox"
                    checked={cardioEnabled && cardioImproved}
                    disabled={!cardioEnabled}
                    onChange={(e) => {
                      setActiveProfileId("");
                      setCardioImproved(e.target.checked);
                    }}
                  />
                  <span>
                    Cardio trend improved{" "}
                    <span className="tabular checkbox-meta">
                      {cardioEnabled
                        ? `(+${formatPts(ruleset.cardioTrendWeeklyBonus)} pts)`
                        : "(Not scored)"}
                    </span>
                  </span>
                </label>

                <div className="field">
                  <label htmlFor="calc-ally-flex" className="field-label">
                    Ally Flex Pick (sample teammate)
                  </label>
                  <select
                    id="calc-ally-flex"
                    value={allyFlexCategory}
                    className="field-select calc-select tabular"
                    onChange={(e) => {
                      setActiveProfileId("");
                      setAllyFlexCategory(e.target.value as MetricCategory | "");
                    }}
                  >
                    <option value="">None (+0.0 pts)</option>
                    {ALLY_CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label} (+{formatPts(teammateCategoryPoints[opt.value])} pts)
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="calc-output">
              <table className="calc-table">
                <thead>
                  <tr>
                    <th scope="col" className="col-slot">
                      Slot
                    </th>
                    <th scope="col">Category</th>
                    <th scope="col" className="col-num">
                      Pts
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="col-slot">
                      <span className="slot-tag">STEP</span>
                    </td>
                    <td>
                      <div className="row-title">Daily Steps</div>
                      <div className="row-sub tabular">
                        {Math.round(avgDailySteps).toLocaleString("en-US")} steps ×{" "}
                        {clampedActiveDays} active days
                      </div>
                    </td>
                    <td className="col-num tabular">{formatPts(preview.stepPoints)}</td>
                  </tr>
                  <tr className="row-zebra">
                    <td className="col-slot">
                      <span className="slot-tag">SLP</span>
                    </td>
                    <td>
                      <div className="row-title">Sleep Recovery</div>
                      <div className="row-sub tabular">
                        {avgSleepHours.toFixed(1)}h avg × 7 nights
                      </div>
                    </td>
                    <td className="col-num tabular">{formatPts(preview.sleepPoints)}</td>
                  </tr>
                  <tr>
                    <td className="col-slot">
                      <span className="slot-tag">Z2</span>
                    </td>
                    <td>
                      <div className="row-title">Zone 2 Aerobic</div>
                      <div className="row-sub tabular">
                        {ruleset.zone2WeeklyCapMinutes > 0
                          ? `${Math.min(weeklyZone2Minutes, ruleset.zone2WeeklyCapMinutes)} / ${ruleset.zone2WeeklyCapMinutes} min cap`
                          : "Not scored in this preset"}
                      </div>
                    </td>
                    <td className="col-num tabular">{formatPts(preview.zone2Points)}</td>
                  </tr>
                  <tr className="row-zebra">
                    <td className="col-slot">
                      <span className="slot-tag">ACT</span>
                    </td>
                    <td>
                      <div className="row-title">Active + Workouts</div>
                      <div className="row-sub tabular">
                        Active: {formatPts(preview.activeMinutesPoints)} · Workouts:{" "}
                        {formatPts(preview.workoutBonusPoints)}
                      </div>
                    </td>
                    <td className="col-num tabular">{formatPts(preview.activePoints)}</td>
                  </tr>
                  <tr>
                    <td className="col-slot">
                      <span className="slot-tag">STRK</span>
                    </td>
                    <td>
                      <div className="row-title">Consistency Streak</div>
                      <div className="row-sub tabular">
                        {preview.consistencyStreakDays}/7 days · ≥
                        {ruleset.consistencyMinSteps.toLocaleString("en-US")} steps OR ≥
                        {ruleset.consistencyMinActiveMinutes}m
                        {streakBonusEarned
                          ? " · Earned"
                          : ` · Needs ${ruleset.consistencyDaysThreshold}+`}
                      </div>
                    </td>
                    <td className="col-num tabular">{formatPts(preview.consistencyPoints)}</td>
                  </tr>
                  <tr className="row-zebra">
                    <td className="col-slot">
                      <span className="slot-tag">CRDO</span>
                    </td>
                    <td>
                      <div className="row-title">Cardio Trend</div>
                      <div className="row-sub">
                        {!cardioEnabled
                          ? "Not scored in this preset"
                          : cardioImproved
                            ? "Improved or held vs 28-day baseline"
                            : "Below baseline or not tracked"}
                      </div>
                    </td>
                    <td className="col-num tabular">{formatPts(preview.cardioTrendPoints)}</td>
                  </tr>
                  <tr className="row-flex">
                    <td className="col-slot">
                      <span className="slot-tag slot-tag-flex">FLEX</span>
                    </td>
                    <td>
                      <div className="row-title row-title-flex">Ally Flex</div>
                      <div className="row-sub">
                        {selectedAllyMeta
                          ? `${selectedAllyMeta.label} (${selectedAllyMeta.shortLabel})`
                          : "No teammate pick selected"}
                      </div>
                    </td>
                    <td className="col-num col-num-flex tabular">
                      {formatPts(preview.allyFlexPoints)}
                    </td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr className="calc-total-row">
                    <td colSpan={2}>
                      Projected Total{" "}
                      <span className="calc-total-own tabular">
                        (Own {formatPts(preview.ownTotalPoints)} + Flex{" "}
                        {formatPts(preview.allyFlexPoints)})
                      </span>
                    </td>
                    <td className="col-num calc-grand-total tabular">
                      {formatPts(preview.totalPoints)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
