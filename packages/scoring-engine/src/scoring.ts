import { getLocalDateInTimeZone, isTimestampInWeek, isValidLocalDate } from "./calendar.js";
import {
  type CardioBaseline,
  type DailyMetricSnapshot,
  type DailyScoreBreakdown,
  DEFAULT_SCORING_RULESET,
  type Provenance,
  type ScoringRuleset,
  type WeeklyUserScoreBreakdown,
  type WeekWindow,
  type WorkoutEvent,
} from "./types.js";

export const PROVENANCE_PRECEDENCE: Record<Provenance, number> = {
  oauth: 3,
  shortcut: 2,
  manual: 1,
  simulator: 0,
};

const FLOAT_EPSILON = 1e-9;

export function roundPoints(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Cannot round non-finite points value: ${value}.`);
  }
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function assertNonNegativeFinite(value: number, fieldName: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${fieldName} must be a finite non-negative number, got ${value}.`);
  }
}

function assertPositiveFinite(value: number, fieldName: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${fieldName} must be a finite positive number, got ${value}.`);
  }
}

function assertValidProvenance(
  provenance: string,
  fieldName: string,
): asserts provenance is Provenance {
  if (typeof provenance !== "string" || !Object.hasOwn(PROVENANCE_PRECEDENCE, provenance)) {
    throw new RangeError(`${fieldName} has unsupported provenance "${String(provenance)}".`);
  }
}

function isSimulatorEntry(source: string, provenance: Provenance): boolean {
  return provenance === "simulator" || source === "simulator";
}

function isHigherPrioritySource(
  candidateProvenance: Provenance,
  candidateSource: string,
  candidateTieKey: string,
  existingProvenance: Provenance,
  existingSource: string,
  existingTieKey: string,
): boolean {
  const incomingRank = PROVENANCE_PRECEDENCE[candidateProvenance];
  const existingRank = PROVENANCE_PRECEDENCE[existingProvenance];
  if (incomingRank !== existingRank) {
    return incomingRank > existingRank;
  }
  if (candidateSource !== existingSource) {
    return candidateSource < existingSource;
  }
  return candidateTieKey < existingTieKey;
}

export function validateScoringRuleset(ruleset: ScoringRuleset): void {
  assertPositiveFinite(ruleset.version, "ruleset.version");
  assertNonNegativeFinite(ruleset.stepsTier1Cap, "ruleset.stepsTier1Cap");
  assertNonNegativeFinite(ruleset.stepsTier1PerThousand, "ruleset.stepsTier1PerThousand");
  assertNonNegativeFinite(ruleset.stepsTier2Cap, "ruleset.stepsTier2Cap");
  assertNonNegativeFinite(ruleset.stepsTier2PerThousand, "ruleset.stepsTier2PerThousand");
  if (ruleset.stepsTier2Cap < ruleset.stepsTier1Cap) {
    throw new RangeError("ruleset.stepsTier2Cap must be >= ruleset.stepsTier1Cap.");
  }

  assertNonNegativeFinite(ruleset.sleepModerateMinMinutes, "ruleset.sleepModerateMinMinutes");
  assertNonNegativeFinite(ruleset.sleepSweetSpotMinMinutes, "ruleset.sleepSweetSpotMinMinutes");
  assertNonNegativeFinite(ruleset.sleepSweetSpotMaxMinutes, "ruleset.sleepSweetSpotMaxMinutes");
  if (ruleset.sleepSweetSpotMinMinutes < ruleset.sleepModerateMinMinutes) {
    throw new RangeError(
      "ruleset.sleepSweetSpotMinMinutes must be >= ruleset.sleepModerateMinMinutes.",
    );
  }
  if (ruleset.sleepSweetSpotMaxMinutes < ruleset.sleepSweetSpotMinMinutes) {
    throw new RangeError(
      "ruleset.sleepSweetSpotMaxMinutes must be >= ruleset.sleepSweetSpotMinMinutes.",
    );
  }
  assertNonNegativeFinite(ruleset.sleepModeratePoints, "ruleset.sleepModeratePoints");
  assertNonNegativeFinite(ruleset.sleepSweetSpotPoints, "ruleset.sleepSweetSpotPoints");
  assertNonNegativeFinite(ruleset.sleepOverMaxPoints, "ruleset.sleepOverMaxPoints");

  assertNonNegativeFinite(ruleset.zone2PointsPerMinute, "ruleset.zone2PointsPerMinute");
  assertNonNegativeFinite(ruleset.zone2WeeklyCapMinutes, "ruleset.zone2WeeklyCapMinutes");

  assertNonNegativeFinite(ruleset.activePointsPerMinute, "ruleset.activePointsPerMinute");
  assertNonNegativeFinite(ruleset.activeDailyCapMinutes, "ruleset.activeDailyCapMinutes");

  assertNonNegativeFinite(ruleset.workoutBonusMinMinutes, "ruleset.workoutBonusMinMinutes");
  assertNonNegativeFinite(ruleset.workoutBonusPoints, "ruleset.workoutBonusPoints");
  assertNonNegativeFinite(ruleset.workoutBonusDailyCap, "ruleset.workoutBonusDailyCap");

  assertNonNegativeFinite(
    ruleset.consistencyMinActiveMinutes,
    "ruleset.consistencyMinActiveMinutes",
  );
  assertNonNegativeFinite(ruleset.consistencyMinSteps, "ruleset.consistencyMinSteps");
  assertNonNegativeFinite(ruleset.consistencyDaysThreshold, "ruleset.consistencyDaysThreshold");
  assertNonNegativeFinite(ruleset.consistencyWeeklyBonus, "ruleset.consistencyWeeklyBonus");
  assertNonNegativeFinite(ruleset.cardioTrendWeeklyBonus, "ruleset.cardioTrendWeeklyBonus");
}

function validateSnapshotFields(snapshot: DailyMetricSnapshot): void {
  if (!isValidLocalDate(snapshot.localDate)) {
    throw new RangeError(`Snapshot has invalid localDate: "${snapshot.localDate}".`);
  }
  assertValidProvenance(snapshot.provenance, "snapshot.provenance");
  assertNonNegativeFinite(snapshot.steps, "snapshot.steps");
  assertNonNegativeFinite(snapshot.sleepMinutes, "snapshot.sleepMinutes");
  assertNonNegativeFinite(snapshot.zone2Minutes, "snapshot.zone2Minutes");
  assertNonNegativeFinite(snapshot.activeMinutes, "snapshot.activeMinutes");
  if (!Number.isInteger(snapshot.workoutCount) || snapshot.workoutCount < 0) {
    throw new RangeError(
      `snapshot.workoutCount must be a non-negative integer, got ${snapshot.workoutCount}.`,
    );
  }
  if (snapshot.vo2Max !== undefined) {
    assertPositiveFinite(snapshot.vo2Max, "snapshot.vo2Max");
  }
  if (snapshot.restingHr !== undefined) {
    assertPositiveFinite(snapshot.restingHr, "snapshot.restingHr");
  }
}

export interface ResolveSnapshotsInput {
  userId: string;
  window: WeekWindow;
  snapshots: readonly DailyMetricSnapshot[];
  isDemoLeague?: boolean | undefined;
}

export function resolveDailySnapshotsForWeek(input: ResolveSnapshotsInput): DailyMetricSnapshot[] {
  const isDemoLeague = input.isDemoLeague ?? false;
  const weekDates = new Set(input.window.localDates);
  const chosenByDate = new Map<string, DailyMetricSnapshot>();

  for (const snapshot of input.snapshots) {
    if (snapshot.userId !== input.userId) {
      continue;
    }
    if (!weekDates.has(snapshot.localDate)) {
      continue;
    }
    validateSnapshotFields(snapshot);
    if (!isDemoLeague && isSimulatorEntry(snapshot.source, snapshot.provenance)) {
      continue;
    }

    const existing = chosenByDate.get(snapshot.localDate);
    if (
      !existing ||
      isHigherPrioritySource(
        snapshot.provenance,
        snapshot.source,
        snapshot.idempotencyKey,
        existing.provenance,
        existing.source,
        existing.idempotencyKey,
      )
    ) {
      chosenByDate.set(snapshot.localDate, snapshot);
    }
  }

  const resolved: DailyMetricSnapshot[] = [];
  for (const localDate of input.window.localDates) {
    const snap = chosenByDate.get(localDate);
    if (snap) {
      resolved.push(snap);
    }
  }
  return resolved;
}

export function scoreDailySteps(
  steps: number,
  ruleset: ScoringRuleset = DEFAULT_SCORING_RULESET,
): number {
  if (ruleset !== DEFAULT_SCORING_RULESET) {
    validateScoringRuleset(ruleset);
  }
  assertNonNegativeFinite(steps, "steps");
  const tier1Steps = Math.min(steps, ruleset.stepsTier1Cap);
  const tier2Steps = Math.max(0, Math.min(steps, ruleset.stepsTier2Cap) - ruleset.stepsTier1Cap);
  const raw =
    (tier1Steps / 1000) * ruleset.stepsTier1PerThousand +
    (tier2Steps / 1000) * ruleset.stepsTier2PerThousand;
  return roundPoints(raw);
}

export function scoreDailySleep(
  sleepMinutes: number,
  ruleset: ScoringRuleset = DEFAULT_SCORING_RULESET,
): number {
  if (ruleset !== DEFAULT_SCORING_RULESET) {
    validateScoringRuleset(ruleset);
  }
  assertNonNegativeFinite(sleepMinutes, "sleepMinutes");
  if (sleepMinutes < ruleset.sleepModerateMinMinutes) {
    return 0;
  }
  if (sleepMinutes < ruleset.sleepSweetSpotMinMinutes) {
    return roundPoints(ruleset.sleepModeratePoints);
  }
  if (sleepMinutes <= ruleset.sleepSweetSpotMaxMinutes) {
    return roundPoints(ruleset.sleepSweetSpotPoints);
  }
  return roundPoints(ruleset.sleepOverMaxPoints);
}

export function scoreWeeklyZone2(
  totalZone2Minutes: number,
  ruleset: ScoringRuleset = DEFAULT_SCORING_RULESET,
): number {
  if (ruleset !== DEFAULT_SCORING_RULESET) {
    validateScoringRuleset(ruleset);
  }
  assertNonNegativeFinite(totalZone2Minutes, "totalZone2Minutes");
  const cappedMinutes = Math.min(totalZone2Minutes, ruleset.zone2WeeklyCapMinutes);
  return roundPoints(cappedMinutes * ruleset.zone2PointsPerMinute);
}

export function scoreDailyActiveAndWorkouts(
  activeMinutes: number,
  qualifyingWorkouts: number,
  ruleset: ScoringRuleset = DEFAULT_SCORING_RULESET,
): { activePoints: number; workoutBonusPoints: number; totalPoints: number } {
  if (ruleset !== DEFAULT_SCORING_RULESET) {
    validateScoringRuleset(ruleset);
  }
  assertNonNegativeFinite(activeMinutes, "activeMinutes");
  if (!Number.isInteger(qualifyingWorkouts) || qualifyingWorkouts < 0) {
    throw new RangeError(
      `qualifyingWorkouts must be a non-negative integer, got ${qualifyingWorkouts}.`,
    );
  }
  const cappedActiveMinutes = Math.min(activeMinutes, ruleset.activeDailyCapMinutes);
  const activePoints = roundPoints(cappedActiveMinutes * ruleset.activePointsPerMinute);
  const cappedWorkouts = Math.min(qualifyingWorkouts, ruleset.workoutBonusDailyCap);
  const workoutBonusPoints = roundPoints(cappedWorkouts * ruleset.workoutBonusPoints);
  return {
    activePoints,
    workoutBonusPoints,
    totalPoints: roundPoints(activePoints + workoutBonusPoints),
  };
}

export function scoreWeeklyConsistency(
  resolvedSnapshots: readonly DailyMetricSnapshot[],
  ruleset: ScoringRuleset = DEFAULT_SCORING_RULESET,
): { streakDays: number; bonusPoints: number } {
  if (ruleset !== DEFAULT_SCORING_RULESET) {
    validateScoringRuleset(ruleset);
  }
  let streakDays = 0;
  for (const snap of resolvedSnapshots) {
    assertNonNegativeFinite(snap.activeMinutes, "snapshot.activeMinutes");
    assertNonNegativeFinite(snap.steps, "snapshot.steps");
    if (
      snap.activeMinutes >= ruleset.consistencyMinActiveMinutes ||
      snap.steps >= ruleset.consistencyMinSteps
    ) {
      streakDays += 1;
    }
  }
  return {
    streakDays,
    bonusPoints:
      streakDays >= ruleset.consistencyDaysThreshold
        ? roundPoints(ruleset.consistencyWeeklyBonus)
        : 0,
  };
}

export function scoreWeeklyCardioTrend(
  resolvedSnapshots: readonly DailyMetricSnapshot[],
  baseline: CardioBaseline | undefined,
  ruleset: ScoringRuleset = DEFAULT_SCORING_RULESET,
): number {
  if (ruleset !== DEFAULT_SCORING_RULESET) {
    validateScoringRuleset(ruleset);
  }
  if (!baseline) {
    return 0;
  }
  if (baseline.avgVo2Max !== undefined) {
    assertPositiveFinite(baseline.avgVo2Max, "baseline.avgVo2Max");
  }
  if (baseline.avgRestingHr !== undefined) {
    assertPositiveFinite(baseline.avgRestingHr, "baseline.avgRestingHr");
  }

  let vo2Sum = 0;
  let vo2Count = 0;
  let hrSum = 0;
  let hrCount = 0;

  for (const snap of resolvedSnapshots) {
    if (snap.vo2Max !== undefined) {
      assertPositiveFinite(snap.vo2Max, "snapshot.vo2Max");
      vo2Sum += snap.vo2Max;
      vo2Count += 1;
    }
    if (snap.restingHr !== undefined) {
      assertPositiveFinite(snap.restingHr, "snapshot.restingHr");
      hrSum += snap.restingHr;
      hrCount += 1;
    }
  }

  const vo2ImprovedOrHeld =
    vo2Count > 0 &&
    baseline.avgVo2Max !== undefined &&
    vo2Sum / vo2Count + FLOAT_EPSILON >= baseline.avgVo2Max;
  const hrImprovedOrHeld =
    hrCount > 0 &&
    baseline.avgRestingHr !== undefined &&
    hrSum / hrCount - FLOAT_EPSILON <= baseline.avgRestingHr;

  return vo2ImprovedOrHeld || hrImprovedOrHeld ? roundPoints(ruleset.cardioTrendWeeklyBonus) : 0;
}

export interface ScoreUserWeekInput {
  userId: string;
  window: WeekWindow;
  timeZone: string;
  snapshots: readonly DailyMetricSnapshot[];
  workouts?: readonly WorkoutEvent[] | undefined;
  baseline?: CardioBaseline | undefined;
  ruleset?: ScoringRuleset | undefined;
  isDemoLeague?: boolean | undefined;
}

export function scoreUserWeek(input: ScoreUserWeekInput): WeeklyUserScoreBreakdown {
  const ruleset = input.ruleset ?? DEFAULT_SCORING_RULESET;
  const isDemoLeague = input.isDemoLeague ?? false;
  validateScoringRuleset(ruleset);

  const resolvedSnapshots = resolveDailySnapshotsForWeek({
    userId: input.userId,
    window: input.window,
    snapshots: input.snapshots,
    isDemoLeague,
  });

  const snapshotByDate = new Map<string, DailyMetricSnapshot>();
  for (const snap of resolvedSnapshots) {
    snapshotByDate.set(snap.localDate, snap);
  }

  const seenWorkoutKeys = new Set<string>();
  const seenExternalWorkouts = new Set<string>();
  const workoutsByDate = new Map<string, WorkoutEvent[]>();
  const minDurationSec = ruleset.workoutBonusMinMinutes * 60;

  for (const workout of input.workouts ?? []) {
    if (workout.userId !== input.userId) {
      continue;
    }
    assertValidProvenance(workout.provenance, "workout.provenance");
    assertNonNegativeFinite(workout.durationSec, "workout.durationSec");
    if (!isDemoLeague && isSimulatorEntry(workout.source, workout.provenance)) {
      continue;
    }
    const compositeExternalKey = `${workout.userId}\0${workout.source}\0${workout.externalId}`;
    if (
      seenWorkoutKeys.has(workout.idempotencyKey) ||
      seenExternalWorkouts.has(compositeExternalKey)
    ) {
      continue;
    }
    if (!isTimestampInWeek(workout.startedAt, input.window)) {
      continue;
    }
    seenWorkoutKeys.add(workout.idempotencyKey);
    seenExternalWorkouts.add(compositeExternalKey);

    if (workout.durationSec < minDurationSec) {
      continue;
    }
    const localDate = getLocalDateInTimeZone(workout.startedAt, input.timeZone);
    const list = workoutsByDate.get(localDate) ?? [];
    list.push(workout);
    workoutsByDate.set(localDate, list);
  }

  const dailyBreakdowns: DailyScoreBreakdown[] = [];
  let stepsTotal = 0;
  let sleepTotal = 0;
  let zone2MinutesTotal = 0;
  let activeCategoryTotal = 0;

  for (const localDate of input.window.localDates) {
    const snap = snapshotByDate.get(localDate);
    const dayWorkouts = workoutsByDate.get(localDate) ?? [];

    // Enforce single-source precedence across daily snapshots and workout events per localDate.
    let winningRank = snap ? PROVENANCE_PRECEDENCE[snap.provenance] : -1;
    let winningSource = snap ? snap.source : "";
    for (const w of dayWorkouts) {
      const rank = PROVENANCE_PRECEDENCE[w.provenance];
      if (rank > winningRank || (rank === winningRank && winningSource === "")) {
        winningRank = rank;
        winningSource = w.source;
      } else if (rank === winningRank && !snap && w.source < winningSource) {
        winningSource = w.source;
      }
    }

    const qualifyingEventsForDay = dayWorkouts.filter(
      (w) => PROVENANCE_PRECEDENCE[w.provenance] === winningRank && w.source === winningSource,
    ).length;

    const steps = snap?.steps ?? 0;
    const sleepMinutes = snap?.sleepMinutes ?? 0;
    const zone2Minutes = snap?.zone2Minutes ?? 0;
    const activeMinutes = snap?.activeMinutes ?? 0;
    const qualifyingWorkoutCount = Math.max(snap?.workoutCount ?? 0, qualifyingEventsForDay);

    const stepsPoints = scoreDailySteps(steps, ruleset);
    const sleepPoints = scoreDailySleep(sleepMinutes, ruleset);
    const activeRes = scoreDailyActiveAndWorkouts(activeMinutes, qualifyingWorkoutCount, ruleset);

    const isConsistencyDay =
      snap !== undefined &&
      (snap.activeMinutes >= ruleset.consistencyMinActiveMinutes ||
        snap.steps >= ruleset.consistencyMinSteps);

    const dailyTotalPoints = roundPoints(stepsPoints + sleepPoints + activeRes.totalPoints);

    stepsTotal += stepsPoints;
    sleepTotal += sleepPoints;
    zone2MinutesTotal += zone2Minutes;
    activeCategoryTotal += activeRes.totalPoints;

    dailyBreakdowns.push({
      localDate,
      source: snap?.source ?? null,
      provenance: snap?.provenance ?? null,
      steps,
      sleepMinutes,
      zone2Minutes,
      activeMinutes,
      qualifyingWorkoutCount,
      stepsPoints,
      sleepPoints,
      activePoints: activeRes.activePoints,
      workoutBonusPoints: activeRes.workoutBonusPoints,
      isConsistencyDay,
      dailyTotalPoints,
    });
  }

  const zone2CategoryPoints = scoreWeeklyZone2(zone2MinutesTotal, ruleset);
  const consistency = scoreWeeklyConsistency(resolvedSnapshots, ruleset);
  const cardioTrendPoints = scoreWeeklyCardioTrend(resolvedSnapshots, input.baseline, ruleset);

  const categories = {
    steps: roundPoints(stepsTotal),
    sleep: roundPoints(sleepTotal),
    zone2Minutes: zone2CategoryPoints,
    activeMinutes: roundPoints(activeCategoryTotal),
  };

  const ownTotalPoints = roundPoints(
    categories.steps +
      categories.sleep +
      categories.zone2Minutes +
      categories.activeMinutes +
      consistency.bonusPoints +
      cardioTrendPoints,
  );

  return {
    userId: input.userId,
    weekNumber: input.window.weekNumber,
    rulesetVersion: ruleset.version,
    dailyBreakdowns,
    categories,
    consistencyStreakDays: consistency.streakDays,
    consistencyBonusPoints: consistency.bonusPoints,
    cardioTrendPoints,
    ownTotalPoints,
    resolvedDayCount: resolvedSnapshots.length,
  };
}
