import { describe, expect, it } from "vitest";
import {
  AppleHealthKitConnector,
  HealthConnectConnector,
  normalizeNativeHealthSamples,
} from "./index.js";

describe("normalizeNativeHealthSamples", () => {
  it("drops manual entries across steps, exerciseMinutes, sleep, workouts, heartRate, restingHR, and vo2Max", () => {
    const res = normalizeNativeHealthSamples(
      {
        steps: [
          {
            startDate: "2026-04-06T08:00:00.000Z",
            endDate: "2026-04-06T20:00:00.000Z",
            count: 9000,
          },
          {
            startDate: "2026-04-06T20:00:00.000Z",
            endDate: "2026-04-06T21:00:00.000Z",
            count: 25000,
            wasUserEntered: true,
          },
          {
            startDate: "2026-04-06T21:00:00.000Z",
            endDate: "2026-04-06T22:00:00.000Z",
            count: 10000,
            recordingMethod: "manual-entry",
          },
        ],
        exerciseMinutes: [
          {
            startDate: "2026-04-06T08:00:00.000Z",
            endDate: "2026-04-06T20:00:00.000Z",
            minutes: 90,
            wasUserEntered: true,
          },
        ],
        sleep: [
          {
            startDate: "2026-04-06T01:00:00.000Z",
            endDate: "2026-04-06T07:00:00.000Z",
            stage: "asleep",
            recordingMethod: "RECORDING_METHOD_MANUAL_ENTRY",
          },
        ],
        workouts: [
          {
            type: "run",
            startDate: "2026-04-06T12:00:00.000Z",
            endDate: "2026-04-06T13:00:00.000Z",
            wasUserEntered: true,
          },
        ],
        heartRate: [
          {
            startDate: "2026-04-06T12:00:00.000Z",
            value: 125,
            recordingMethod: "manual",
          },
          {
            startDate: "2026-04-06T12:00:30.000Z",
            value: 125,
            recordingMethod: "manual",
          },
        ],
        restingHr: [
          {
            startDate: "2026-04-06T08:00:00.000Z",
            value: 35,
            wasUserEntered: true,
          },
        ],
        vo2Max: [
          {
            startDate: "2026-04-06T08:00:00.000Z",
            value: 80,
            recordingMethod: "manual_entry",
          },
        ],
      },
      { source: "apple_healthkit", timeZone: "UTC" },
    );

    expect(res.skippedManualCount).toBe(9);
    expect(res.days).toHaveLength(1);
    expect(res.days[0]).toMatchObject({
      localDate: "2026-04-06",
      steps: 9000,
      sleepMinutes: 0,
      activeMinutes: 0,
      zone2Minutes: 0,
      workoutCount: 0,
    });
    expect(res.days[0]?.restingHr).toBeUndefined();
    expect(res.days[0]?.vo2Max).toBeUndefined();
    expect(res.workouts).toHaveLength(0);
  });

  it("unions overlapping asleep stages, ignores awake/inBed, and attributes nights to wake-up shifted date (including dayResetHour)", () => {
    const res = normalizeNativeHealthSamples(
      {
        sleep: [
          // InBed wrapper MUST be ignored
          {
            startDate: "2026-04-06T03:00:00.000Z",
            endDate: "2026-04-06T12:00:00.000Z",
            stage: "inBed",
          },
          // Overlapping Core + Deep from Apple Watch + Oura (04:00 -> 08:00 = 240m union)
          {
            startDate: "2026-04-06T04:00:00.000Z", // 00:00 EDT
            endDate: "2026-04-06T07:00:00.000Z",
            stage: "core",
          },
          {
            startDate: "2026-04-06T05:00:00.000Z",
            endDate: "2026-04-06T08:00:00.000Z",
            stage: "deep",
          },
          // Awake gap 08:00 -> 08:15 MUST be ignored
          {
            startDate: "2026-04-06T08:00:00.000Z",
            endDate: "2026-04-06T08:15:00.000Z",
            stage: "awake",
          },
          // REM resume 08:15 -> 11:15 (180m) -> total 420m attributed to wake-up date 2026-04-06
          {
            startDate: "2026-04-06T08:15:00.000Z",
            endDate: "2026-04-06T11:15:00.000Z", // 07:15 EDT
            stage: "rem",
          },
          // Sleep starting 2026-04-07T03:00Z (11pm EDT Apr 6) and waking 2026-04-07T11:00Z (7am EDT Apr 7)
          {
            startDate: "2026-04-07T03:00:00.000Z",
            endDate: "2026-04-07T11:00:00.000Z",
            stage: "asleep",
          },
        ],
      },
      { source: "apple_healthkit", timeZone: "America/New_York" },
    );

    expect(res.days).toHaveLength(2);
    expect(res.days[0]).toMatchObject({ localDate: "2026-04-06", sleepMinutes: 420 });
    expect(res.days[1]).toMatchObject({ localDate: "2026-04-07", sleepMinutes: 480 });

    // With dayResetHour: 8, waking at 07:15 EDT shifts back to the prior day (2026-04-05)
    const shifted = normalizeNativeHealthSamples(
      {
        sleep: [
          {
            startDate: "2026-04-06T04:00:00.000Z",
            endDate: "2026-04-06T11:15:00.000Z", // 07:15 EDT < 08:00 reset -> 2026-04-05
            stage: "asleepCore",
          },
        ],
      },
      { source: "apple_healthkit", timeZone: "America/New_York", dayResetHour: 8 },
    );
    expect(shifted.days[0]).toMatchObject({ localDate: "2026-04-05", sleepMinutes: 435 });
  });

  it("handles >= 50% workout collapse boundary, < 50% non-collapse, Exercise Ring Math.max, and clamps corrupt multi-day endMs", () => {
    const res = normalizeNativeHealthSamples(
      {
        // Day 1 (Garmin-on-iOS): Exercise Ring 0m, >= 50% overlap collapses to 1 workout with unioned 45m activeMinutes
        // Day 2: exerciseMinutes (55m) > workoutMinutes (30m) -> activeMinutes = 55m
        // Day 3: < 50% overlap pair keeps workoutCount: 2 with unioned activeMinutes
        // Day 4: exact 50% overlap collapses to workoutCount: 1
        // Day 5: corrupt multi-day endDate with durationSec: 1800 is strictly clamped to 30m (NOT 1440m!)
        exerciseMinutes: [
          {
            startDate: "2026-04-06T00:00:00.000Z",
            endDate: "2026-04-06T23:59:59.000Z",
            minutes: 0,
          },
          {
            startDate: "2026-04-07T00:00:00.000Z",
            endDate: "2026-04-07T23:59:59.000Z",
            minutes: 55,
          },
        ],
        workouts: [
          // Day 1: 45m vs 42m nested
          {
            externalId: "garmin-run",
            type: "running",
            startDate: "2026-04-06T12:00:00.000Z",
            endDate: "2026-04-06T12:45:00.000Z",
            activeKcal: 480,
          },
          {
            externalId: "strava-mirror",
            type: "run",
            startDate: "2026-04-06T12:02:00.000Z",
            endDate: "2026-04-06T12:44:00.000Z",
            avgHr: 146,
            zone2Minutes: 25,
          },
          // Day 2: 30m workout < 55m exerciseMinutes
          {
            externalId: "day2-walk",
            type: "walk",
            startDate: "2026-04-07T12:00:00.000Z",
            endDate: "2026-04-07T12:30:00.000Z",
          },
          // Day 3: 10m overlap out of 30m shorter workout = 33% (< 50% -> NO collapse!)
          {
            externalId: "day3-a",
            type: "lift",
            startDate: "2026-04-08T12:00:00.000Z",
            endDate: "2026-04-08T12:30:00.000Z",
          },
          {
            externalId: "day3-b",
            type: "run",
            startDate: "2026-04-08T12:20:00.000Z",
            endDate: "2026-04-08T12:50:00.000Z",
          },
          // Day 4: 15m overlap out of 30m = exactly 50% (>= 50% -> collapses!)
          {
            externalId: "day4-a",
            type: "ride",
            startDate: "2026-04-09T12:00:00.000Z",
            endDate: "2026-04-09T12:30:00.000Z",
          },
          {
            externalId: "day4-b",
            type: "ride",
            startDate: "2026-04-09T12:15:00.000Z",
            endDate: "2026-04-09T12:45:00.000Z",
          },
          // Day 5: corrupt 48h endDate with explicit durationSec: 1800 -> MUST clamp to 30m
          {
            externalId: "\0",
            type: "run",
            startDate: "2026-04-10T12:00:00.000Z",
            endDate: "2026-04-12T12:00:00.000Z",
            durationSec: 1800,
          },
        ],
      },
      { source: "apple_healthkit", timeZone: "UTC" },
    );

    expect(res.collapsedWorkoutCount).toBe(2);
    expect(res.days[0]).toMatchObject({
      localDate: "2026-04-06",
      activeMinutes: 45,
      workoutCount: 1,
      zone2Minutes: 25,
    });
    expect(res.days[1]).toMatchObject({
      localDate: "2026-04-07",
      activeMinutes: 55,
      workoutCount: 1,
    });
    expect(res.days[2]).toMatchObject({
      localDate: "2026-04-08",
      activeMinutes: 50, // union of 12:00-12:30 and 12:20-12:50
      workoutCount: 2,
    });
    expect(res.days[3]).toMatchObject({
      localDate: "2026-04-09",
      activeMinutes: 45, // union of 12:00-12:30 and 12:15-12:45
      workoutCount: 1,
    });
    expect(res.days[4]).toMatchObject({
      localDate: "2026-04-10",
      activeMinutes: 30, // clamped to durationSec=1800, NOT 48h!
      workoutCount: 1,
    });
    // \0 externalId must fall back to deterministic generated ID (non-empty)
    const day5Workout = res.workouts.find((w) => w.startedAt.startsWith("2026-04-10"));
    expect(day5Workout?.externalId.length).toBeGreaterThan(5);
  });

  it("caps sparse heart-rate gaps, brackets chest-strap duplicate averaging with sub-second timestamps, averages restingHR/vo2Max, and ignores invalid dates", () => {
    const samples = [
      // Duplicate sub-second chest-strap readings BOTH outside Zone 2 [114, 138]: 100 and 150 -> avg 125 (inside Z2!)
      { startDate: "2026-04-06T12:00:00.100Z", value: 100 },
      { startDate: "2026-04-06T12:00:00.900Z", value: 150 },
      // 90s gap INSIDE workout (<= 150s workout gap cap, credited in full: Garmin ~2-min cadence)
      { startDate: "2026-04-06T12:01:30.000Z", value: 126 },
      // 30s step inside workout (credits 30s)
      { startDate: "2026-04-06T12:02:00.000Z", value: 128 },
      // 180s gap INSIDE workout (> 150s -> MUST NOT credit!)
      { startDate: "2026-04-06T12:05:00.000Z", value: 125 },
      // Exact workout endDate (12:10:00Z): half-open check means 90s gap from 12:10:00 -> 12:11:30 uses 60s non-workout cap -> MUST NOT credit!
      { startDate: "2026-04-06T12:10:00.000Z", value: 125 },
      { startDate: "2026-04-06T12:11:30.000Z", value: 125 },
      // 90s gap OUTSIDE workout (> 60s non-workout gap cap -> MUST NOT credit!)
      { startDate: "2026-04-06T14:00:00.000Z", value: 125 },
      { startDate: "2026-04-06T14:01:30.000Z", value: 125 },
      // 30s step OUTSIDE workout (credits 30s)
      { startDate: "2026-04-06T14:02:00.000Z", value: 125 },
      // Out-of-bounds HR MUST be dropped
      { startDate: "2026-04-06T14:02:10.000Z", value: 300 },
    ];
    // Total credited Zone 2 = 90s (from 12:00:00 avg 125) + 30s (12:01:30) + 30s (14:01:30) = 150s -> rounds to 3 min!
    // Workout credited Zone 2 = 90s + 30s = 120s = 2 min!
    const res = normalizeNativeHealthSamples(
      {
        steps: [
          // Malformed localDate + missing startDate MUST be skipped (never bucketed to 1970-01-01)
          { startDate: "", endDate: "", localDate: "not-a-date", count: 5000 },
        ],
        workouts: [
          {
            externalId: "w-z2",
            type: "run",
            startDate: "2026-04-06T12:00:00.000Z",
            endDate: "2026-04-06T12:10:00.000Z",
          },
          // High-HR workout with HR pairs outside Z2 suppresses explicitZone2Minutes fallback
          {
            externalId: "w-sprint",
            type: "run",
            startDate: "2026-04-06T16:00:00.000Z",
            endDate: "2026-04-06T16:10:00.000Z",
            zone2Minutes: 10,
          },
        ],
        heartRate: [
          ...samples,
          { startDate: "2026-04-06T16:00:00.000Z", value: 175 },
          { startDate: "2026-04-06T16:00:30.000Z", value: 178 },
        ],
        restingHr: [
          { startDate: "2026-04-06T07:00:00.000Z", value: 52 },
          { startDate: "2026-04-06T08:00:00.000Z", value: 55 },
          { startDate: "2026-04-06T09:00:00.000Z", value: 15 }, // out of bounds -> dropped
        ],
        vo2Max: [
          { startDate: "2026-04-06T07:00:00.000Z", value: 48.2 },
          { startDate: "2026-04-06T08:00:00.000Z", value: 49.5 },
          { startDate: "2026-04-06T09:00:00.000Z", value: 120 }, // out of bounds -> dropped
        ],
      },
      { source: "health_connect", timeZone: "UTC", zone2MinBpm: 114, zone2MaxBpm: 138 },
    );

    expect(res.days).toHaveLength(1);
    expect(res.days[0]).toMatchObject({
      localDate: "2026-04-06",
      zone2Minutes: 3,
      restingHr: 54,
      vo2Max: 48.9,
    });
    expect(res.workouts[0]?.zone2Minutes).toBe(2);
    expect(res.workouts[1]?.zone2Minutes).toBe(0);
  });

  it("omits all-zero days, guards NaN batch options, and preserves all 15 days and 105 workouts across <= 14d / <= 100w chunks", () => {
    const steps = Array.from({ length: 16 }, (_, i) => ({
      localDate: `2026-04-${String(i + 1).padStart(2, "0")}`,
      startDate: `2026-04-${String(i + 1).padStart(2, "0")}T08:00:00.000Z`,
      endDate: `2026-04-${String(i + 1).padStart(2, "0")}T20:00:00.000Z`,
      count: i === 0 ? 0 : 7000,
    }));
    const workouts = Array.from({ length: 105 }, (_, i) => ({
      externalId: `w-${i}`,
      type: "walk",
      startDate: new Date(Date.parse("2026-04-02T00:00:00.000Z") + i * 600_000).toISOString(),
      endDate: new Date(
        Date.parse("2026-04-02T00:00:00.000Z") + i * 600_000 + 120_000,
      ).toISOString(),
    }));

    const res = normalizeNativeHealthSamples(
      { steps, workouts },
      {
        source: "health_connect",
        timeZone: "UTC",
        maxDaysPerBatch: Number.NaN,
        maxWorkoutsPerBatch: Number.NaN,
      },
    );

    expect(res.omittedEmptyDays).toBe(1);
    expect(res.days).toHaveLength(15);
    expect(res.batches).toHaveLength(3); // 14d + 100w, 5w overflow, 1d
    expect(res.batches.every((b) => b.days.length <= 14)).toBe(true);
    expect(res.batches.every((b) => (b.workouts?.length ?? 0) <= 100)).toBe(true);
    expect(new Set(res.batches.flatMap((b) => b.days.map((d) => d.localDate))).size).toBe(15);
    expect(
      new Set(res.batches.flatMap((b) => (b.workouts ?? []).map((w) => w.externalId))).size,
    ).toBe(105);

    const hk = new AppleHealthKitConnector();
    const hc = new HealthConnectConnector();
    for (const batch of res.batches) {
      const normalized = hc.normalize(batch, { userId: "u-1", defaultTimeZone: "UTC" });
      expect(normalized.source).toBe("health_connect");
      expect(normalized.provenance).toBe("watch");
    }
    const hkSample = hk.normalize(
      { days: [{ localDate: "2026-04-06", steps: 10000, sleepMinutes: 420 }] },
      { userId: "u-1", defaultTimeZone: "UTC" },
    );
    expect(hkSample.source).toBe("apple_healthkit");
    expect(hkSample.provenance).toBe("watch");
  });
});

describe("Garmin Connect cadence", () => {
  it("credits a steady Zone 2 Garmin run in full when heart rate arrives every 2 minutes", () => {
    const start = Date.parse("2026-12-15T15:30:00.000Z");
    const heartRate = Array.from({ length: 23 }, (_, i) => ({
      startDate: new Date(start + i * 120_000).toISOString(),
      value: 125,
    }));
    // Background readings after the run at the same cadence stay uncredited (strict 60s rule)
    heartRate.push(
      { startDate: "2026-12-15T17:00:00.000Z", value: 125 },
      { startDate: "2026-12-15T17:02:00.000Z", value: 125 },
    );
    const res = normalizeNativeHealthSamples(
      {
        workouts: [
          {
            externalId: "garmin-run",
            type: "running",
            startDate: "2026-12-15T15:30:00.000Z",
            endDate: "2026-12-15T16:15:00.000Z",
            sourceName: "Connect",
          },
        ],
        heartRate,
      },
      { source: "apple_healthkit", timeZone: "UTC" },
    );
    expect(res.workouts[0]?.zone2Minutes).toBe(44);
    expect(res.days[0]).toMatchObject({ zone2Minutes: 44, activeMinutes: 45, workoutCount: 1 });
  });
});
