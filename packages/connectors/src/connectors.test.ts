import { buildSeasonWeeks, getLocalDateInTimeZone } from "@fantasy-fitness/scoring-engine";
import { describe, expect, it } from "vitest";
import {
  AppleHealthKitConnector,
  buildDailySnapshotKey,
  buildWorkoutKey,
  ConnectorValidationError,
  generateDeterministicMockWeek,
  hashSecretToken,
  MAX_DAYS_PER_PAYLOAD,
  MAX_WORKOUTS_PER_PAYLOAD,
  SimulatorConnector,
} from "./index.js";

describe("deterministic SHA-256 keys & token hashing", () => {
  it("produces deterministic keys resistant to delimiter & path-traversal collisions", () => {
    const k1 = buildDailySnapshotKey("u-alice", "apple_shortcut", "2026-04-06");
    const k2 = buildDailySnapshotKey("u-alice", "apple_shortcut", "2026-04-06");
    expect(k1).toBe(k2);
    expect(k1).toMatch(/^[a-f0-9]{64}$/);

    const wA = buildWorkoutKey("a_b", "apple_shortcut", "c");
    const wB = buildWorkoutKey("a", "apple_shortcut", "b_c");
    const wPath = buildWorkoutKey("u-alice", "apple_shortcut", "../../etc/passwd");
    expect(wA).not.toBe(wB);
    expect(wPath).toMatch(/^[a-f0-9]{64}$/);
    expect(wPath).not.toContain("/");

    expect(() => buildWorkoutKey("u-alice", "apple_shortcut", "bad\0id")).toThrow(
      ConnectorValidationError,
    );

    const tokenHash = hashSecretToken("ff_sync_secret_token_value");
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenHash).not.toBe("ff_sync_secret_token_value");
  });
});

describe("wearable connectors validation & anti-forgery", () => {
  const watch = new AppleHealthKitConnector();
  const simulator = new SimulatorConnector();
  const ctx = { userId: "u-alice", defaultTimeZone: "America/New_York" };

  it("normalizes single-day watch payload, valid multi-day batches, and workout-only payloads", () => {
    const single = watch.normalize(
      {
        localDate: "2026-04-06",
        steps: 10500,
        sleepMinutes: 455,
        zone2Minutes: 32,
        activeMinutes: 45,
        workoutCount: 1,
        vo2Max: 48.2,
        restingHr: 53,
        workouts: [
          {
            externalId: "hk-100",
            type: "run",
            startedAt: "2026-04-06T07:15:00-04:00",
            durationSec: 2100,
          },
        ],
      },
      ctx,
    );
    expect(single.source).toBe("apple_healthkit");
    expect(single.provenance).toBe("watch");
    expect(single.snapshots).toHaveLength(1);
    expect(single.workouts).toHaveLength(1);
    expect(single.workouts[0]?.startedAt).toBe("2026-04-06T11:15:00.000Z");

    // Multi-day batch normalization + in-batch duplicate externalId workout deduplication
    const batch = watch.normalize(
      {
        days: [
          { localDate: "2026-04-06", steps: 8000, sleepMinutes: 430 },
          { localDate: "2026-04-07", steps: 9500, activeMinutes: 30 },
        ],
        workouts: [
          {
            externalId: "dup-1",
            type: "run",
            startedAt: "2026-04-06T12:00:00Z",
            durationSec: 1500,
          },
          {
            externalId: "dup-1",
            type: "run",
            startedAt: "2026-04-06T12:00:00Z",
            durationSec: 1500,
          },
        ],
      },
      ctx,
    );
    expect(batch.snapshots).toHaveLength(2);
    expect(batch.workouts).toHaveLength(1);

    // Workout-only payload (no days / localDate)
    const workoutsOnly = watch.normalize(
      {
        workouts: [
          {
            externalId: "man-only-1",
            type: "lift",
            startedAt: "2026-04-08T17:00:00Z",
            durationSec: 2700,
          },
        ],
      },
      ctx,
    );
    expect(workoutsOnly.snapshots).toHaveLength(0);
    expect(workoutsOnly.workouts).toHaveLength(1);
  });

  it("rejects forged score, provenance, and server-only fields at root, days[], and workouts[]", () => {
    for (const forgedField of [
      { points: 500 },
      { fantasyPoints: 999 },
      { score: 200 },
      { totalPoints: 300 },
      { provenance: "oauth" },
      { userId: "u-victim" },
      { idempotencyKey: "custom-key" },
    ]) {
      expect(() =>
        watch.normalize({ localDate: "2026-04-06", steps: 8000, ...forgedField }, ctx),
      ).toThrowError(ConnectorValidationError);

      expect(() =>
        watch.normalize({ days: [{ localDate: "2026-04-06", steps: 8000, ...forgedField }] }, ctx),
      ).toThrowError(ConnectorValidationError);

      expect(() =>
        watch.normalize(
          {
            workouts: [
              {
                externalId: "w-forged",
                type: "run",
                startedAt: "2026-04-06T12:00:00Z",
                durationSec: 1200,
                ...forgedField,
              },
            ],
          },
          ctx,
        ),
      ).toThrowError(ConnectorValidationError);
    }
  });

  it("blocks __proto__, constructor, and prototype pollution keys across root, days[], and workouts[]", () => {
    const rootPolluted = JSON.parse(
      '{"localDate":"2026-04-06","steps":5000,"__proto__":{"admin":true}}',
    );
    const dayPolluted = JSON.parse('{"days":[{"localDate":"2026-04-06","constructor":{}}]}');
    const workoutPolluted = JSON.parse(
      '{"workouts":[{"externalId":"w1","type":"run","startedAt":"2026-04-06T12:00:00Z","durationSec":900,"prototype":{}}]}',
    );

    expect(() => watch.normalize(rootPolluted, ctx)).toThrow(ConnectorValidationError);
    expect(() => watch.normalize(dayPolluted, ctx)).toThrow(ConnectorValidationError);
    expect(() => watch.normalize(workoutPolluted, ctx)).toThrow(ConnectorValidationError);
  });

  it("rejects out-of-range metrics, invalid calendar dates, ambiguous shapes, duplicate localDate, and batch overflows", () => {
    // Calendar rollover checks
    expect(() => watch.normalize({ localDate: "2026-02-30", steps: 5000 }, ctx)).toThrow(
      ConnectorValidationError,
    );
    expect(() =>
      watch.normalize(
        {
          workouts: [
            {
              externalId: "w-bad-cal",
              type: "run",
              startedAt: "2026-02-30T10:00:00Z",
              durationSec: 1200,
            },
          ],
        },
        ctx,
      ),
    ).toThrow(ConnectorValidationError);

    // Metric bounds across all fields
    for (const badDay of [
      { localDate: "2026-04-06", steps: 300_000 },
      { localDate: "2026-04-06", steps: 100_001 },
      { localDate: "2026-04-06", sleepMinutes: 1500 },
      { localDate: "2026-04-06", sleepMinutes: 1081 },
      { localDate: "2026-04-06", workoutCount: 31 },
      { localDate: "2026-04-06", zone2Minutes: -1 },
      { localDate: "2026-04-06", activeMinutes: 1441 },
      { localDate: "2026-04-06", workoutCount: 1.5 },
      { localDate: "2026-04-06", vo2Max: 5 },
      { localDate: "2026-04-06", restingHr: 250 },
      { localDate: "2026-04-06", steps: Number.NaN },
    ]) {
      expect(() => watch.normalize(badDay, ctx)).toThrow(ConnectorValidationError);
    }
    // The caps themselves are accepted (a marathon-plus day, 18h of sleep, a busy training day)
    expect(
      watch.normalize(
        { localDate: "2026-04-06", steps: 100_000, sleepMinutes: 1080, workoutCount: 30 },
        ctx,
      ).snapshots[0],
    ).toMatchObject({ steps: 100_000, sleepMinutes: 1080, workoutCount: 30 });

    // Invalid workout bounds & missing timezone offset
    expect(() =>
      watch.normalize(
        {
          workouts: [
            { externalId: "w-1", type: "run", startedAt: "2026-04-06T08:00:00", durationSec: 1200 },
          ],
        },
        ctx,
      ),
    ).toThrow(ConnectorValidationError);
    expect(() =>
      watch.normalize(
        {
          workouts: [
            { externalId: "w-2", type: "run", startedAt: "2026-04-06T08:00:00Z", durationSec: 0 },
          ],
        },
        ctx,
      ),
    ).toThrow(ConnectorValidationError);

    // Duplicate localDate inside batch & mixed days + top-level localDate
    expect(() =>
      watch.normalize(
        {
          days: [
            { localDate: "2026-04-06", steps: 5000 },
            { localDate: "2026-04-06", steps: 6000 },
          ],
        },
        ctx,
      ),
    ).toThrow(ConnectorValidationError);
    expect(() =>
      watch.normalize(
        {
          localDate: "2026-04-06",
          days: [{ localDate: "2026-04-06", steps: 5000 }],
        },
        ctx,
      ),
    ).toThrow(ConnectorValidationError);

    // Batch limits (days & workouts) + empty object
    const tooManyDays = Array.from({ length: MAX_DAYS_PER_PAYLOAD + 1 }, (_, i) => ({
      localDate: `2026-04-${String(i + 1).padStart(2, "0")}`,
      steps: 5000,
    }));
    expect(() => watch.normalize({ days: tooManyDays }, ctx)).toThrow(ConnectorValidationError);

    const tooManyWorkouts = Array.from({ length: MAX_WORKOUTS_PER_PAYLOAD + 1 }, (_, i) => ({
      externalId: `w-${i}`,
      type: "run",
      startedAt: "2026-04-06T12:00:00Z",
      durationSec: 1200,
    }));
    expect(() => watch.normalize({ workouts: tooManyWorkouts }, ctx)).toThrow(
      ConnectorValidationError,
    );

    expect(() => simulator.normalize({}, ctx)).toThrow(ConnectorValidationError);
  });

  it("produces deterministic timezone-aware mock payloads", () => {
    const [week1] = buildSeasonWeeks({
      seasonStartDate: "2026-04-06",
      totalWeeks: 1,
      timeZone: "Pacific/Auckland",
    });
    if (!week1) throw new Error("week1 missing");

    const run1 = generateDeterministicMockWeek({
      userId: "mock-user-1",
      localDates: week1.localDates,
      timeZone: "Pacific/Auckland",
      seed: 7,
      archetype: "runner",
    });
    const run2 = generateDeterministicMockWeek({
      userId: "mock-user-1",
      localDates: week1.localDates,
      timeZone: "Pacific/Auckland",
      seed: 7,
      archetype: "runner",
    });
    const sleeper = generateDeterministicMockWeek({
      userId: "mock-user-1",
      localDates: week1.localDates,
      timeZone: "Pacific/Auckland",
      seed: 7,
      archetype: "sleeper",
    });

    expect(run1).toEqual(run2);
    expect(run1.provenance).toBe("simulator");
    expect(run1.snapshots).toHaveLength(7);
    expect(run1.snapshots).not.toEqual(sleeper.snapshots);
    for (const w of run1.workouts) {
      expect(week1.localDates).toContain(getLocalDateInTimeZone(w.startedAt, "Pacific/Auckland"));
    }
  });
});
