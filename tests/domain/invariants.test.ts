import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DailyHealthSnapshot, LeagueConfig, WearableProvider } from '../../src/index.js';
import {
  DEFAULT_SCORING_WEIGHTS,
  roundPoints,
  validateDailyHealthSnapshot,
  validateLeagueConfig,
  validateScoringWeights,
} from '../../src/index.js';

const PROVIDERS: readonly WearableProvider[] = ['apple_watch', 'whoop', 'garmin', 'fitbit', 'oura'];

describe('roundPoints', () => {
  it('rounds to 2 decimal places and normalizes negative zero', () => {
    expect(roundPoints(12.345)).toBe(12.35);
    expect(roundPoints(12.344)).toBe(12.34);
    expect(Object.is(roundPoints(-0), 0)).toBe(true);
    expect(Object.is(roundPoints(-0.0001), 0)).toBe(true);
  });

  it('throws on NaN or Infinity', () => {
    expect(() => roundPoints(Number.NaN)).toThrow(RangeError);
    expect(() => roundPoints(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('is idempotent on arbitrary finite values', () => {
    fc.assert(
      fc.property(fc.double({ min: -1e6, max: 1e6, noNaN: true }), (value) => {
        const once = roundPoints(value);
        const twice = roundPoints(once);
        expect(twice).toBe(once);
      }),
    );
  });
});

describe('validateLeagueConfig', () => {
  const baseConfig: LeagueConfig = {
    name: 'Sunday Sweat League',
    memberCount: 8,
    regularSeasonWeeks: 10,
    playoffCutoff: 4,
    weights: DEFAULT_SCORING_WEIGHTS,
  };

  it('accepts valid configurations and trims league name', () => {
    const result = validateLeagueConfig({ ...baseConfig, name: '  Founders League  ' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.name).toBe('Founders League');
    }
  });

  it('rejects invalid playoff cutoffs, team counts, weeks, names, and weights', () => {
    const result = validateLeagueConfig({
      name: 'A',
      memberCount: 3,
      regularSeasonWeeks: 0,
      playoffCutoff: 4,
      weights: { ...DEFAULT_SCORING_WEIGHTS, pointsPerWorkout: -1, maxWorkoutsPerDay: 1.5 },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('name must be between 2 and 60 characters');
      expect(result.errors).toContain('regularSeasonWeeks must be an integer between 1 and 18');
      expect(result.errors).toContain('playoffCutoff cannot exceed memberCount');
      expect(result.errors).toContain('pointsPerWorkout must be a non-negative finite number');
      expect(result.errors).toContain('maxWorkoutsPerDay must be an integer');
    }
  });

  it('rejects unsupported member counts and invalid cutoff options', () => {
    const result = validateLeagueConfig({
      ...baseConfig,
      memberCount: 1,
      playoffCutoff: 6 as LeagueConfig['playoffCutoff'],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('memberCount must be an integer between 2 and 16');
      expect(result.errors).toContain('playoffCutoff must be 2, 4, or 8');
    }
  });

  it('validates arbitrary consistent league configurations via property testing', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 16 }),
        fc.integer({ min: 1, max: 18 }),
        fc.constantFrom<2 | 4 | 8>(2, 4, 8),
        (memberCount, regularSeasonWeeks, playoffCutoff) => {
          const result = validateLeagueConfig({
            ...baseConfig,
            memberCount,
            regularSeasonWeeks,
            playoffCutoff,
          });
          expect(result.ok).toBe(playoffCutoff <= memberCount);
        },
      ),
    );
  });
});

describe('validateDailyHealthSnapshot', () => {
  const baseSnapshot: DailyHealthSnapshot = {
    userId: 'user-1',
    date: '2026-12-17',
    source: 'apple_watch',
    steps: 10500,
    sleepScore: 84,
    activeMinutes: 45,
    workouts: 1,
    recoveryScore: 78,
  };

  it('accepts valid snapshots with and without optional recoveryScore', () => {
    expect(validateDailyHealthSnapshot(baseSnapshot)).toEqual({ ok: true, value: baseSnapshot });

    const { recoveryScore: _omitted, ...withoutRecovery } = baseSnapshot;
    const result = validateDailyHealthSnapshot(withoutRecovery);
    expect(result).toEqual({ ok: true, value: withoutRecovery });
    if (result.ok) {
      expect('recoveryScore' in result.value).toBe(false);
    }
  });

  it('rejects impossible calendar dates, negative numbers, and unsupported providers', () => {
    const invalidDate = validateDailyHealthSnapshot({ ...baseSnapshot, date: '2026-02-30' });
    expect(invalidDate.ok).toBe(false);

    const invalidMonth = validateDailyHealthSnapshot({ ...baseSnapshot, date: '2026-13-01' });
    expect(invalidMonth.ok).toBe(false);

    const badFields = validateDailyHealthSnapshot({
      userId: '   ',
      date: 'not-a-date',
      source: 'unknown_band' as WearableProvider,
      steps: -5,
      sleepScore: 101,
      activeMinutes: 1500,
      workouts: -1,
      recoveryScore: 105,
    });
    expect(badFields.ok).toBe(false);
    if (!badFields.ok) {
      expect(badFields.errors.length).toBeGreaterThanOrEqual(7);
    }
  });

  it('accepts all valid randomized daily snapshots across providers', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PROVIDERS),
        fc.integer({ min: 0, max: 150_000 }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.integer({ min: 0, max: 1440 }),
        fc.integer({ min: 0, max: 20 }),
        (source, steps, sleepScore, activeMinutes, workouts) => {
          const result = validateDailyHealthSnapshot({
            userId: 'athlete-42',
            date: '2026-12-17',
            source,
            steps,
            sleepScore,
            activeMinutes,
            workouts,
          });
          expect(result.ok).toBe(true);
        },
      ),
    );
  });

  it('validates 10,000 snapshots within a tight performance budget', () => {
    const start = performance.now();
    for (let i = 0; i < 10_000; i += 1) {
      const res = validateDailyHealthSnapshot(baseSnapshot);
      if (!res.ok) throw new Error('Expected valid snapshot');
    }
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(250);
  });

  it('validates standalone scoring weights cleanly', () => {
    expect(validateScoringWeights(DEFAULT_SCORING_WEIGHTS)).toEqual([]);
  });
});
