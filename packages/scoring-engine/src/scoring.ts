import {
  addCalendarDays,
  buildMemberWeekWindow,
  getLocalDateInTimeZone,
  getShiftedLocalDateInTimeZone,
  isTimestampInWeek,
  isValidLocalDate,
} from "./calendar.js";
import {
  type CardioBaseline,
  type DailyMetricField,
  type DailyMetricSnapshot,
  type DailyScoreBreakdown,
  DEFAULT_SCORING_RULESET,
  type Provenance,
  type ScoringRuleset,
  type SyncTrustSummary,
  type SyncTrustTier,
  type WeeklyUserScoreBreakdown,
  type WeekWindow,
  type WorkoutEvent,
} from "./types.js";

export const PROVENANCE_PRECEDENCE: Record<Provenance, number> = {
  oauth: 4,
  watch: 3,
  shortcut: 2,
  manual: 1,
  simulator: 0,
};

const FLOAT_EPSILON = 1e-9;
// Matches the on-device collapse in @fantasy-fitness/connectors: same-source workouts overlapping by at
// least half of the shorter one are one session (Garmin Connect rewrites workouts under new IDs).
const WORKOUT_OVERLAP_COLLAPSE_RATIO = 0.5;

/**
 * Cross-watch metrics: score only what every supported watch (Apple Watch, Garmin, Pixel Watch,
 * WHOOP) can provide. Watch-day Active and Zone 2 minutes come from recorded workouts (not Apple's
 * Exercise ring or all-day heart rate), and the cardio trend uses resting HR only (VO2 Max reaches
 * Apple Health / Health Connect from too few watches).
 *
 * Applies to watch data (Apple Health / Health Connect, the only sources ingest still accepts) and to
 * days with no snapshot value; never to manual patches, OAuth totals or the retired Shortcuts path.
 */
const CROSS_WATCH_OVERRIDABLE = new Set<Provenance | undefined>(["watch", undefined]);

/**
 * Walking workouts earn nothing beyond their steps: some watches log an unplanned walk as a workout
 * on their own (Pixel Watch, WHOOP), some ask first (Apple Watch) and some never do (Garmin), so
 * crediting walks as workouts would reward the brand, not the person (docs/BALANCE_SIM.md).
 */
export function isWalkingWorkoutType(type: string): boolean {
  const normalized = type
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  return normalized === "walking" || normalized === "walk";
}

/** The weekly Cardio Trend bonus needs average resting HR at least this far below the baseline. */
export const CARDIO_TREND_MIN_DROP_BPM = 1;

interface WorkoutSpan {
  startMs: number;
  endMs: number;
}

function workoutSpan(workout: WorkoutEvent): WorkoutSpan | null {
  const startMs = Date.parse(workout.startedAt);
  if (!Number.isFinite(startMs)) return null;
  return { startMs, endMs: startMs + workout.durationSec * 1000 };
}

function isOverlappingSpan(a: WorkoutSpan, b: WorkoutSpan): boolean {
  const overlapMs = Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);
  if (overlapMs <= 0) return false;
  const minDurationMs = Math.min(a.endMs - a.startMs, b.endMs - b.startMs);
  return minDurationMs > 0 && overlapMs / minDurationMs >= WORKOUT_OVERLAP_COLLAPSE_RATIO;
}

/** Longest first at equal start so a duplicate never displaces the fuller session; ties by externalId. */
function compareWorkoutsForDedup(a: WorkoutEvent, b: WorkoutEvent): number {
  return (
    a.startedAt.localeCompare(b.startedAt) ||
    b.durationSec - a.durationSec ||
    a.externalId.localeCompare(b.externalId)
  );
}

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
}

export interface MergedDailySnapshotRecord {
  snapshot: DailyMetricSnapshot;
  fieldProvenance: Partial<Record<DailyMetricField, Provenance>>;
  manualPatchedFields: DailyMetricField[];
  manualWorkoutBlocked: boolean;
  hasAutoWorkoutSnapshot: boolean;
  workoutOwnerSource: string;
  contributingSource: string | null;
  contributingProvenance: Provenance | null;
  presentProvenances: Set<Provenance>;
}

function compareCandidatesDescending(a: DailyMetricSnapshot, b: DailyMetricSnapshot): number {
  const rankDiff = PROVENANCE_PRECEDENCE[b.provenance] - PROVENANCE_PRECEDENCE[a.provenance];
  if (rankDiff !== 0) {
    return rankDiff;
  }
  if (a.source !== b.source) {
    return a.source < b.source ? -1 : 1;
  }
  if (a.idempotencyKey !== b.idempotencyKey) {
    return a.idempotencyKey < b.idempotencyKey ? -1 : 1;
  }
  return 0;
}

function mergeCandidatesForLocalDate(
  candidates: readonly DailyMetricSnapshot[],
): MergedDailySnapshotRecord {
  const sorted = [...candidates].sort(compareCandidatesDescending);
  const primary = sorted[0] as DailyMetricSnapshot;

  const pickPositiveNumericField = (
    field: "steps" | "sleepMinutes" | "zone2Minutes" | "activeMinutes",
  ): { value: number; winner: DailyMetricSnapshot | undefined } => {
    const winner = sorted.find((cand) => cand[field] > 0);
    return winner ? { value: winner[field], winner } : { value: 0, winner: undefined };
  };

  const stepsPick = pickPositiveNumericField("steps");
  const sleepPick = pickPositiveNumericField("sleepMinutes");
  const zone2Pick = pickPositiveNumericField("zone2Minutes");
  const activePick = pickPositiveNumericField("activeMinutes");

  const vo2Winner = sorted.find((cand) => cand.vo2Max !== undefined);
  const hrWinner = sorted.find((cand) => cand.restingHr !== undefined);

  // Only automated Watch/OAuth sources owning activeMinutes > 0 or workoutCount > 0 lock out manual workout overrides.
  const autoOwner = sorted.find(
    (cand) =>
      (cand.provenance === "oauth" ||
        cand.provenance === "watch" ||
        cand.provenance === "shortcut") &&
      (cand.activeMinutes > 0 || cand.workoutCount > 0),
  );
  const manualWorkoutBlocked = autoOwner !== undefined;
  const hasAutoWorkoutSnapshot = autoOwner !== undefined && autoOwner.workoutCount > 0;

  let workoutCount = primary.workoutCount;
  let workoutWinner: DailyMetricSnapshot | undefined =
    primary.workoutCount > 0 ? primary : undefined;
  let workoutOwnerSource = primary.source;
  if (autoOwner) {
    workoutCount = autoOwner.workoutCount;
    workoutWinner = autoOwner.workoutCount > 0 ? autoOwner : undefined;
    workoutOwnerSource = autoOwner.source;
  } else {
    const foundWorkout = sorted.find((cand) => cand.workoutCount > 0);
    if (foundWorkout) {
      workoutCount = foundWorkout.workoutCount;
      workoutWinner = foundWorkout;
      workoutOwnerSource = foundWorkout.source;
    } else {
      workoutCount = 0;
    }
  }

  const fieldProvenance: Partial<Record<DailyMetricField, Provenance>> = {};
  if (stepsPick.winner) fieldProvenance.steps = stepsPick.winner.provenance;
  if (sleepPick.winner) fieldProvenance.sleepMinutes = sleepPick.winner.provenance;
  if (zone2Pick.winner) fieldProvenance.zone2Minutes = zone2Pick.winner.provenance;
  if (activePick.winner) fieldProvenance.activeMinutes = activePick.winner.provenance;
  if (workoutWinner) fieldProvenance.workoutCount = workoutWinner.provenance;
  if (vo2Winner) fieldProvenance.vo2Max = vo2Winner.provenance;
  if (hrWinner) fieldProvenance.restingHr = hrWinner.provenance;

  const manualPatchedFields = (Object.keys(fieldProvenance) as DailyMetricField[]).filter(
    (field) => fieldProvenance[field] === "manual",
  );
  const contributingCandidates = [
    stepsPick.winner,
    sleepPick.winner,
    zone2Pick.winner,
    activePick.winner,
    workoutWinner,
    vo2Winner,
    hrWinner,
  ].filter((c): c is DailyMetricSnapshot => c !== undefined);
  contributingCandidates.sort(compareCandidatesDescending);
  const topContributor = contributingCandidates[0];

  const presentProvenances = new Set<Provenance>(
    Object.values(fieldProvenance).filter((p): p is Provenance => p !== undefined),
  );

  const snapshot: DailyMetricSnapshot = {
    idempotencyKey: primary.idempotencyKey,
    userId: primary.userId,
    source: primary.source,
    localDate: primary.localDate,
    steps: stepsPick.value,
    sleepMinutes: sleepPick.value,
    zone2Minutes: zone2Pick.value,
    activeMinutes: activePick.value,
    workoutCount,
    provenance: primary.provenance,
    ...(vo2Winner?.vo2Max !== undefined ? { vo2Max: vo2Winner.vo2Max } : {}),
    ...(hrWinner?.restingHr !== undefined ? { restingHr: hrWinner.restingHr } : {}),
  };

  return {
    snapshot,
    fieldProvenance,
    manualPatchedFields,
    manualWorkoutBlocked,
    hasAutoWorkoutSnapshot,
    workoutOwnerSource,
    contributingSource: topContributor?.source ?? null,
    contributingProvenance: topContributor?.provenance ?? null,
    presentProvenances,
  };
}

export function mergeDailySnapshotsForWeek(
  input: ResolveSnapshotsInput,
): MergedDailySnapshotRecord[] {
  const weekDates = new Set(input.window.localDates);
  const candidatesByDate = new Map<string, DailyMetricSnapshot[]>();

  for (const snapshot of input.snapshots) {
    if (snapshot.userId !== input.userId) {
      continue;
    }
    if (!weekDates.has(snapshot.localDate)) {
      continue;
    }
    validateSnapshotFields(snapshot);
    if (isSimulatorEntry(snapshot.source, snapshot.provenance)) {
      continue;
    }
    const existingList = candidatesByDate.get(snapshot.localDate) ?? [];
    existingList.push(snapshot);
    candidatesByDate.set(snapshot.localDate, existingList);
  }

  const resolved: MergedDailySnapshotRecord[] = [];
  for (const localDate of input.window.localDates) {
    const candidates = candidatesByDate.get(localDate);
    if (candidates && candidates.length > 0) {
      resolved.push(mergeCandidatesForLocalDate(candidates));
    }
  }
  return resolved;
}

export function resolveDailySnapshotsForWeek(input: ResolveSnapshotsInput): DailyMetricSnapshot[] {
  return mergeDailySnapshotsForWeek(input).map((entry) => entry.snapshot);
}

export interface ComputeTrailingBaselineInput {
  userId: string;
  currentWeekStartLocalDate: string;
  snapshots: readonly DailyMetricSnapshot[];
  lookbackDays?: number | undefined;
}

export function computeTrailingCardioBaseline(
  input: ComputeTrailingBaselineInput,
): CardioBaseline | undefined {
  if (!isValidLocalDate(input.currentWeekStartLocalDate)) {
    throw new RangeError(
      `Invalid currentWeekStartLocalDate "${input.currentWeekStartLocalDate}". Expected YYYY-MM-DD.`,
    );
  }
  const lookbackDays = input.lookbackDays ?? 28;
  if (!Number.isInteger(lookbackDays) || lookbackDays < 1 || lookbackDays > 90) {
    throw new RangeError(`lookbackDays must be an integer between 1 and 90, got ${lookbackDays}.`);
  }
  const startLocalDate = addCalendarDays(input.currentWeekStartLocalDate, -lookbackDays);
  const localDates: string[] = [];
  for (let i = 0; i < lookbackDays; i++) {
    localDates.push(addCalendarDays(startLocalDate, i));
  }

  const pseudoWindow: WeekWindow = {
    weekNumber: 1,
    startLocalDate,
    endLocalDate: addCalendarDays(input.currentWeekStartLocalDate, -1),
    localDates,
    windowStartUtc: `${startLocalDate}T00:00:00.000Z`,
    windowEndUtc: `${input.currentWeekStartLocalDate}T00:00:00.000Z`,
    allyPickLockUtc: `${startLocalDate}T00:00:00.000Z`,
    statCorrectionEndsAtUtc: `${input.currentWeekStartLocalDate}T00:00:00.000Z`,
    durationHours: lookbackDays * 24,
  };

  const resolved = resolveDailySnapshotsForWeek({
    userId: input.userId,
    window: pseudoWindow,
    snapshots: input.snapshots,
  });

  let vo2Sum = 0;
  let vo2Count = 0;
  let hrSum = 0;
  let hrCount = 0;
  for (const snap of resolved) {
    if (snap.vo2Max !== undefined) {
      vo2Sum += snap.vo2Max;
      vo2Count += 1;
    }
    if (snap.restingHr !== undefined) {
      hrSum += snap.restingHr;
      hrCount += 1;
    }
  }

  if (vo2Count === 0 && hrCount === 0) {
    return undefined;
  }
  return {
    ...(vo2Count > 0 ? { avgVo2Max: Math.round((vo2Sum / vo2Count) * 100) / 100 } : {}),
    ...(hrCount > 0 ? { avgRestingHr: Math.round((hrSum / hrCount) * 100) / 100 } : {}),
  };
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
  // Resting HR only: VO2 Max reaches Apple Health / Health Connect from too few watches to score fairly.
  if (baseline.avgRestingHr === undefined) {
    return 0;
  }
  assertPositiveFinite(baseline.avgRestingHr, "baseline.avgRestingHr");

  let hrSum = 0;
  let hrCount = 0;
  for (const snap of resolvedSnapshots) {
    if (snap.restingHr !== undefined) {
      assertPositiveFinite(snap.restingHr, "snapshot.restingHr");
      hrSum += snap.restingHr;
      hrCount += 1;
    }
  }

  const hrImproved =
    hrCount > 0 &&
    hrSum / hrCount - FLOAT_EPSILON <= baseline.avgRestingHr - CARDIO_TREND_MIN_DROP_BPM;
  return hrImproved ? roundPoints(ruleset.cardioTrendWeeklyBonus) : 0;
}

export interface ScoreUserWeekInput {
  userId: string;
  window: WeekWindow;
  timeZone: string;
  memberTimeZone?: string | undefined;
  dayResetHour?: number | undefined;
  snapshots: readonly DailyMetricSnapshot[];
  workouts?: readonly WorkoutEvent[] | undefined;
  baseline?: CardioBaseline | undefined;
  ruleset?: ScoringRuleset | undefined;
}

export function scoreUserWeek(input: ScoreUserWeekInput): WeeklyUserScoreBreakdown {
  const ruleset = input.ruleset ?? DEFAULT_SCORING_RULESET;
  validateScoringRuleset(ruleset);

  const effectiveTz = input.memberTimeZone ?? input.timeZone;
  const effectiveResetHour = input.dayResetHour ?? 0;
  const hasPersonalClock = input.memberTimeZone !== undefined || input.dayResetHour !== undefined;
  const effectiveWindow = hasPersonalClock
    ? buildMemberWeekWindow(input.window, effectiveTz, effectiveResetHour)
    : input.window;

  const mergedRecords = mergeDailySnapshotsForWeek({
    userId: input.userId,
    window: effectiveWindow,
    snapshots: input.snapshots,
  });

  const mergedByDate = new Map<string, MergedDailySnapshotRecord>();
  const resolvedSnapshots: DailyMetricSnapshot[] = [];
  for (const record of mergedRecords) {
    mergedByDate.set(record.snapshot.localDate, record);
    resolvedSnapshots.push(record.snapshot);
  }

  const seenWorkoutKeys = new Set<string>();
  const seenExternalWorkouts = new Set<string>();
  const workoutsByDate = new Map<string, WorkoutEvent[]>();
  const oauthWorkoutsByDate = new Map<string, WorkoutEvent[]>();
  const autoWorkoutDates = new Set<string>();
  // Every deduped non-walking watch workout per day, any length: the cross-watch source of Active,
  // Zone 2 and the workout bonus.
  const watchWorkoutsByDate = new Map<string, WorkoutEvent[]>();
  // Days with any watch workout at all (walks included), whose snapshot workoutCount is replaced.
  const watchWorkoutDates = new Set<string>();
  const minDurationSec = ruleset.workoutBonusMinMinutes * 60;

  const keptSpansBySource = new Map<string, WorkoutSpan[]>();
  const orderedWorkouts = [...(input.workouts ?? [])].sort(compareWorkoutsForDedup);
  for (const workout of orderedWorkouts) {
    if (workout.userId !== input.userId) {
      continue;
    }
    assertValidProvenance(workout.provenance, "workout.provenance");
    assertNonNegativeFinite(workout.durationSec, "workout.durationSec");
    if (isSimulatorEntry(workout.source, workout.provenance)) {
      continue;
    }
    const compositeExternalKey = `${workout.userId}\0${workout.source}\0${workout.externalId}`;
    if (
      seenWorkoutKeys.has(workout.idempotencyKey) ||
      seenExternalWorkouts.has(compositeExternalKey)
    ) {
      continue;
    }
    if (!isTimestampInWeek(workout.startedAt, effectiveWindow)) {
      continue;
    }
    seenWorkoutKeys.add(workout.idempotencyKey);
    seenExternalWorkouts.add(compositeExternalKey);

    const span = workoutSpan(workout);
    if (span) {
      const spanKey = `${workout.source}\0${workout.provenance}`;
      const keptSpans = keptSpansBySource.get(spanKey) ?? [];
      if (keptSpans.some((kept) => isOverlappingSpan(kept, span))) {
        continue;
      }
      keptSpans.push(span);
      keptSpansBySource.set(spanKey, keptSpans);
    }

    const localDate = hasPersonalClock
      ? getShiftedLocalDateInTimeZone(workout.startedAt, effectiveTz, effectiveResetHour)
      : getLocalDateInTimeZone(workout.startedAt, input.timeZone);

    if (
      workout.provenance === "oauth" ||
      workout.provenance === "watch" ||
      workout.provenance === "shortcut"
    ) {
      autoWorkoutDates.add(localDate);
    }
    if (workout.provenance === "oauth") {
      const oauthList = oauthWorkoutsByDate.get(localDate) ?? [];
      oauthList.push(workout);
      oauthWorkoutsByDate.set(localDate, oauthList);
    }

    if (workout.provenance === "watch") {
      watchWorkoutDates.add(localDate);
      if (isWalkingWorkoutType(workout.type)) {
        continue;
      }
      const watchList = watchWorkoutsByDate.get(localDate) ?? [];
      watchList.push(workout);
      watchWorkoutsByDate.set(localDate, watchList);
    }

    if (workout.durationSec < minDurationSec) {
      continue;
    }
    const list = workoutsByDate.get(localDate) ?? [];
    list.push(workout);
    workoutsByDate.set(localDate, list);
  }

  const dailyBreakdowns: DailyScoreBreakdown[] = [];
  let stepsTotal = 0;
  let sleepTotal = 0;
  let zone2MinutesTotal = 0;
  let activeCategoryTotal = 0;

  let oauthDays = 0;
  let watchDays = 0;
  let manualDays = 0;
  let patchedDays = 0;
  let simulatorDays = 0;
  let scoredDays = 0;
  let anyShortcutUsed = false;

  for (const localDate of effectiveWindow.localDates) {
    const mergedRecord = mergedByDate.get(localDate);
    const snap = mergedRecord?.snapshot;
    const rawDayWorkouts = workoutsByDate.get(localDate) ?? [];
    const manualWorkoutBlocked =
      (mergedRecord?.manualWorkoutBlocked ?? false) || autoWorkoutDates.has(localDate);
    const dayWorkouts = manualWorkoutBlocked
      ? rawDayWorkouts.filter((w) => w.provenance !== "manual")
      : rawDayWorkouts;

    // Enforce provenance precedence across workout events without letting workoutCount=0 snapshots drop another provider's workouts.
    const hasAutoWorkoutSnap = mergedRecord?.hasAutoWorkoutSnapshot ?? false;
    const snapWorkoutProv =
      mergedRecord?.fieldProvenance.workoutCount ??
      mergedRecord?.fieldProvenance.activeMinutes ??
      snap?.provenance;
    let winningRank =
      hasAutoWorkoutSnap && snapWorkoutProv ? PROVENANCE_PRECEDENCE[snapWorkoutProv] : -1;
    let winningSource = hasAutoWorkoutSnap ? (mergedRecord?.workoutOwnerSource ?? "") : "";
    for (const w of dayWorkouts) {
      const rank = PROVENANCE_PRECEDENCE[w.provenance];
      if (rank > winningRank || (rank === winningRank && winningSource === "")) {
        winningRank = rank;
        winningSource = w.source;
      } else if (rank === winningRank && winningSource !== w.source && w.source < winningSource) {
        winningSource = w.source;
      }
    }

    const winningEvents = dayWorkouts.filter(
      (w) => PROVENANCE_PRECEDENCE[w.provenance] === winningRank && w.source === winningSource,
    );
    const qualifyingEventsForDay = winningEvents.length;

    const fieldProvenance: Partial<Record<DailyMetricField, Provenance>> = {
      ...(mergedRecord?.fieldProvenance ?? {}),
    };

    const steps = snap?.steps ?? 0;
    const sleepMinutes = snap?.sleepMinutes ?? 0;
    let zone2Minutes = snap?.zone2Minutes ?? 0;
    let activeMinutes = snap?.activeMinutes ?? 0;

    let baseSnapWorkoutCount = snap?.workoutCount ?? 0;
    if (manualWorkoutBlocked && fieldProvenance.workoutCount === "manual") {
      baseSnapWorkoutCount = 0;
      delete fieldProvenance.workoutCount;
    }
    const baseWorkoutRank =
      baseSnapWorkoutCount > 0 && fieldProvenance.workoutCount
        ? PROVENANCE_PRECEDENCE[fieldProvenance.workoutCount]
        : -1;

    let qualifyingWorkoutCount = baseSnapWorkoutCount;
    if (qualifyingEventsForDay > 0 && winningEvents[0]) {
      const eventRank = PROVENANCE_PRECEDENCE[winningEvents[0].provenance];
      if (eventRank > baseWorkoutRank || qualifyingEventsForDay > baseSnapWorkoutCount) {
        qualifyingWorkoutCount = qualifyingEventsForDay;
        fieldProvenance.workoutCount = winningEvents[0].provenance;
      }
    }

    // Credit OAuth workout duration / Zone 2 unless an OAuth snapshot already owns that field.
    const oauthWorkouts = oauthWorkoutsByDate.get(localDate) ?? [];
    if (oauthWorkouts.length > 0) {
      const derivedOauthMins = Math.round(
        oauthWorkouts.reduce((sum, w) => sum + w.durationSec, 0) / 60,
      );
      const derivedOauthZone2 = oauthWorkouts.reduce((sum, w) => sum + (w.zone2Minutes ?? 0), 0);
      const isTrustedNonOauthActive =
        fieldProvenance.activeMinutes === "watch" || fieldProvenance.activeMinutes === "shortcut";
      if (
        derivedOauthMins > 0 &&
        (isTrustedNonOauthActive
          ? derivedOauthMins >= activeMinutes
          : activeMinutes === 0 || fieldProvenance.activeMinutes !== "oauth")
      ) {
        activeMinutes = derivedOauthMins;
        fieldProvenance.activeMinutes = "oauth";
      }
      const isTrustedNonOauthZone2 =
        fieldProvenance.zone2Minutes === "watch" || fieldProvenance.zone2Minutes === "shortcut";
      if (
        derivedOauthZone2 > 0 &&
        (isTrustedNonOauthZone2
          ? derivedOauthZone2 >= zone2Minutes
          : zone2Minutes === 0 || fieldProvenance.zone2Minutes !== "oauth")
      ) {
        zone2Minutes = derivedOauthZone2;
        fieldProvenance.zone2Minutes = "oauth";
      }
    }

    {
      const dayWatchWorkouts = watchWorkoutsByDate.get(localDate) ?? [];
      if (CROSS_WATCH_OVERRIDABLE.has(fieldProvenance.activeMinutes)) {
        activeMinutes = Math.round(
          dayWatchWorkouts.reduce((sum, w) => sum + w.durationSec, 0) / 60,
        );
        if (activeMinutes > 0) fieldProvenance.activeMinutes = "watch";
      }
      if (CROSS_WATCH_OVERRIDABLE.has(fieldProvenance.zone2Minutes)) {
        zone2Minutes = Math.round(
          dayWatchWorkouts.reduce((sum, w) => sum + (w.zone2Minutes ?? 0), 0),
        );
        if (zone2Minutes > 0) fieldProvenance.zone2Minutes = "watch";
      }
      // The watch's own daily workoutCount counts walks and short sessions; recount from workouts.
      if (
        watchWorkoutDates.has(localDate) &&
        CROSS_WATCH_OVERRIDABLE.has(fieldProvenance.workoutCount)
      ) {
        qualifyingWorkoutCount = dayWatchWorkouts.filter(
          (w) => w.durationSec >= minDurationSec,
        ).length;
        if (qualifyingWorkoutCount > 0) fieldProvenance.workoutCount = "watch";
        else delete fieldProvenance.workoutCount;
      }
    }

    const manualPatchedFields = (Object.keys(fieldProvenance) as DailyMetricField[]).filter(
      (field) => fieldProvenance[field] === "manual",
    );

    const stepsPoints = scoreDailySteps(steps, ruleset);
    const sleepPoints = scoreDailySleep(sleepMinutes, ruleset);
    const activeRes = scoreDailyActiveAndWorkouts(activeMinutes, qualifyingWorkoutCount, ruleset);

    const isConsistencyDay =
      activeMinutes >= ruleset.consistencyMinActiveMinutes || steps >= ruleset.consistencyMinSteps;

    const dailyTotalPoints = roundPoints(stepsPoints + sleepPoints + activeRes.totalPoints);

    stepsTotal += stepsPoints;
    sleepTotal += sleepPoints;
    zone2MinutesTotal += zone2Minutes;
    activeCategoryTotal += activeRes.totalPoints;

    const hasCardioMetric = snap?.vo2Max !== undefined || snap?.restingHr !== undefined;
    const dayHasData =
      steps > 0 ||
      sleepMinutes > 0 ||
      zone2Minutes > 0 ||
      activeMinutes > 0 ||
      qualifyingWorkoutCount > 0 ||
      hasCardioMetric;
    if (dayHasData) {
      scoredDays += 1;
      const provenancesPresent = new Set<Provenance>(
        Object.values(fieldProvenance).filter((p): p is Provenance => p !== undefined),
      );
      for (const w of winningEvents) {
        provenancesPresent.add(w.provenance);
      }
      for (const w of oauthWorkouts) {
        provenancesPresent.add(w.provenance);
      }
      const hasOauth = provenancesPresent.has("oauth");
      const hasWatch = provenancesPresent.has("watch");
      const hasShortcut = provenancesPresent.has("shortcut");
      const hasManual = manualPatchedFields.length > 0 || provenancesPresent.has("manual");
      const hasSim = provenancesPresent.has("simulator");
      if (hasShortcut || hasWatch) {
        anyShortcutUsed = true;
      }

      if ((hasOauth || hasWatch || hasShortcut || hasSim) && hasManual) {
        patchedDays += 1;
      } else if (hasOauth && !hasSim) {
        oauthDays += 1;
      } else if (hasOauth && hasSim) {
        patchedDays += 1;
      } else if ((hasWatch || hasShortcut) && !hasSim) {
        watchDays += 1;
      } else if ((hasWatch || hasShortcut) && hasSim) {
        patchedDays += 1;
      } else if (hasSim) {
        simulatorDays += 1;
      } else if (hasManual) {
        manualDays += 1;
      }
    }

    const daySource = mergedRecord?.contributingSource ?? oauthWorkouts[0]?.source ?? null;
    const dayPrimaryProvenance: Provenance | null =
      mergedRecord?.contributingProvenance ?? oauthWorkouts[0]?.provenance ?? null;

    dailyBreakdowns.push({
      localDate,
      source: daySource,
      provenance: dayPrimaryProvenance,
      ...(Object.keys(fieldProvenance).length > 0 ? { fieldProvenance } : {}),
      ...(manualPatchedFields.length > 0 ? { manualPatchedFields } : {}),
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

  const tier: SyncTrustTier =
    scoredDays === 0
      ? "no_data"
      : patchedDays > 0 || manualDays > 0 || (simulatorDays > 0 && oauthDays + watchDays > 0)
        ? patchedDays === 0 && oauthDays === 0 && watchDays === 0 && simulatorDays === 0
          ? "manual_only"
          : "hybrid"
        : simulatorDays > 0
          ? "manual_only"
          : oauthDays > 0 && watchDays === 0 && !anyShortcutUsed
            ? "verified_oauth"
            : "watch_synced";

  const syncTrust: SyncTrustSummary = {
    oauthDays,
    watchDays,
    manualDays,
    patchedDays,
    simulatorDays,
    scoredDays,
    tier,
  };

  // Consistency check reads merged daily totals (preserving consistencyMinActiveMinutes/Steps)
  let consistencyStreakDays = 0;
  for (const day of dailyBreakdowns) {
    if (day.isConsistencyDay) {
      consistencyStreakDays += 1;
    }
  }
  const consistencyBonusPoints =
    consistencyStreakDays >= ruleset.consistencyDaysThreshold
      ? roundPoints(ruleset.consistencyWeeklyBonus)
      : 0;

  const zone2CategoryPoints = scoreWeeklyZone2(zone2MinutesTotal, ruleset);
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
      consistencyBonusPoints +
      cardioTrendPoints,
  );

  return {
    userId: input.userId,
    weekNumber: input.window.weekNumber,
    rulesetVersion: ruleset.version,
    dailyBreakdowns,
    categories,
    consistencyStreakDays,
    consistencyBonusPoints,
    cardioTrendPoints,
    ownTotalPoints,
    resolvedDayCount: resolvedSnapshots.length,
    syncTrust,
  };
}
