import type {
  DailyHealthSnapshot,
  LeagueConfig,
  PlayoffCutoff,
  ScoringWeights,
  ValidationResult,
  WearableProvider,
} from './types.js';

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  pointsPerThousandSteps: 1,
  pointsPerSleepScorePoint: 0.15,
  pointsPerActiveMinute: 0.25,
  pointsPerWorkout: 5,
  maxWorkoutsPerDay: 2,
  pointsPerRecoveryPoint: 0.1,
};

const VALID_PROVIDERS: ReadonlySet<WearableProvider> = new Set([
  'apple_watch',
  'whoop',
  'garmin',
  'fitbit',
  'oura',
]);

const VALID_PLAYOFF_CUTOFFS: ReadonlySet<PlayoffCutoff> = new Set([2, 4, 8]);
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function roundPoints(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Expected a finite numeric score, received ${String(value)}`);
  }
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isValidCalendarDate(dateStr: string): boolean {
  const match = ISO_DATE_RE.exec(dateStr);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function validateScoringWeights(weights: ScoringWeights): readonly string[] {
  const errors: string[] = [];
  const entries: ReadonlyArray<readonly [keyof ScoringWeights, number]> = [
    ['pointsPerThousandSteps', weights.pointsPerThousandSteps],
    ['pointsPerSleepScorePoint', weights.pointsPerSleepScorePoint],
    ['pointsPerActiveMinute', weights.pointsPerActiveMinute],
    ['pointsPerWorkout', weights.pointsPerWorkout],
    ['maxWorkoutsPerDay', weights.maxWorkoutsPerDay],
    ['pointsPerRecoveryPoint', weights.pointsPerRecoveryPoint],
  ];

  for (const [field, val] of entries) {
    if (!Number.isFinite(val) || val < 0) {
      errors.push(`${field} must be a non-negative finite number`);
    }
  }
  if (!Number.isInteger(weights.maxWorkoutsPerDay)) {
    errors.push('maxWorkoutsPerDay must be an integer');
  }
  return errors;
}

export function validateLeagueConfig(config: LeagueConfig): ValidationResult<LeagueConfig> {
  const errors: string[] = [];
  const trimmedName = config.name.trim();

  if (trimmedName.length < 2 || trimmedName.length > 60) {
    errors.push('name must be between 2 and 60 characters');
  }
  if (!Number.isInteger(config.memberCount) || config.memberCount < 2 || config.memberCount > 16) {
    errors.push('memberCount must be an integer between 2 and 16');
  }
  if (
    !Number.isInteger(config.regularSeasonWeeks) ||
    config.regularSeasonWeeks < 1 ||
    config.regularSeasonWeeks > 18
  ) {
    errors.push('regularSeasonWeeks must be an integer between 1 and 18');
  }
  if (!VALID_PLAYOFF_CUTOFFS.has(config.playoffCutoff)) {
    errors.push('playoffCutoff must be 2, 4, or 8');
  } else if (config.playoffCutoff > config.memberCount) {
    errors.push('playoffCutoff cannot exceed memberCount');
  }

  errors.push(...validateScoringWeights(config.weights));

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      ...config,
      name: trimmedName,
    },
  };
}

export function validateDailyHealthSnapshot(
  snapshot: DailyHealthSnapshot,
): ValidationResult<DailyHealthSnapshot> {
  const errors: string[] = [];
  const trimmedUserId = snapshot.userId.trim();

  if (trimmedUserId.length === 0) {
    errors.push('userId must be non-empty');
  }
  if (!isValidCalendarDate(snapshot.date)) {
    errors.push('date must be a valid YYYY-MM-DD calendar date');
  }
  if (!VALID_PROVIDERS.has(snapshot.source)) {
    errors.push(`unsupported wearable source: ${String(snapshot.source)}`);
  }
  if (!Number.isInteger(snapshot.steps) || snapshot.steps < 0 || snapshot.steps > 150_000) {
    errors.push('steps must be an integer between 0 and 150000');
  }
  if (
    !Number.isFinite(snapshot.sleepScore) ||
    snapshot.sleepScore < 0 ||
    snapshot.sleepScore > 100
  ) {
    errors.push('sleepScore must be between 0 and 100');
  }
  if (
    !Number.isInteger(snapshot.activeMinutes) ||
    snapshot.activeMinutes < 0 ||
    snapshot.activeMinutes > 1440
  ) {
    errors.push('activeMinutes must be an integer between 0 and 1440');
  }
  if (!Number.isInteger(snapshot.workouts) || snapshot.workouts < 0 || snapshot.workouts > 20) {
    errors.push('workouts must be an integer between 0 and 20');
  }
  if (
    snapshot.recoveryScore !== undefined &&
    (!Number.isFinite(snapshot.recoveryScore) ||
      snapshot.recoveryScore < 0 ||
      snapshot.recoveryScore > 100)
  ) {
    errors.push('recoveryScore must be between 0 and 100 when provided');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const normalized: DailyHealthSnapshot =
    snapshot.recoveryScore === undefined
      ? {
          userId: trimmedUserId,
          date: snapshot.date,
          source: snapshot.source,
          steps: snapshot.steps,
          sleepScore: snapshot.sleepScore,
          activeMinutes: snapshot.activeMinutes,
          workouts: snapshot.workouts,
        }
      : {
          userId: trimmedUserId,
          date: snapshot.date,
          source: snapshot.source,
          steps: snapshot.steps,
          sleepScore: snapshot.sleepScore,
          activeMinutes: snapshot.activeMinutes,
          workouts: snapshot.workouts,
          recoveryScore: snapshot.recoveryScore,
        };

  return { ok: true, value: normalized };
}
