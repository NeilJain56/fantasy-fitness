import { buildSeasonWeeks, getLocalDateInTimeZone } from "@fantasy-fitness/scoring-engine";
import { describe, expect, it } from "vitest";
import {
  AppleShortcutConnector,
  buildAppleShortcutTemplate,
  buildDailySnapshotKey,
  buildHealthAutoExportGuide,
  buildWorkoutKey,
  ConnectorValidationError,
  generateDeterministicDemoWeek,
  HealthAutoExportConnector,
  hashSecretToken,
  MAX_DAYS_PER_PAYLOAD,
  MAX_WORKOUTS_PER_PAYLOAD,
  ManualConnector,
  parseHealthImportText,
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
  const shortcut = new AppleShortcutConnector();
  const manual = new ManualConnector();
  const simulator = new SimulatorConnector();
  const ctx = { userId: "u-alice", defaultTimeZone: "America/New_York" };

  it("normalizes single-day Apple Shortcut payload, valid multi-day batches, and workout-only payloads", () => {
    const single = shortcut.normalize(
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
    expect(single.source).toBe("apple_shortcut");
    expect(single.provenance).toBe("shortcut");
    expect(single.snapshots).toHaveLength(1);
    expect(single.workouts).toHaveLength(1);
    expect(single.workouts[0]?.startedAt).toBe("2026-04-06T11:15:00.000Z");

    // Multi-day batch normalization + in-batch duplicate externalId workout deduplication
    const batch = shortcut.normalize(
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
    const workoutsOnly = manual.normalize(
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
        manual.normalize({ localDate: "2026-04-06", steps: 8000, ...forgedField }, ctx),
      ).toThrowError(ConnectorValidationError);

      expect(() =>
        shortcut.normalize(
          { days: [{ localDate: "2026-04-06", steps: 8000, ...forgedField }] },
          ctx,
        ),
      ).toThrowError(ConnectorValidationError);

      expect(() =>
        shortcut.normalize(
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

    expect(() => shortcut.normalize(rootPolluted, ctx)).toThrow(ConnectorValidationError);
    expect(() => shortcut.normalize(dayPolluted, ctx)).toThrow(ConnectorValidationError);
    expect(() => shortcut.normalize(workoutPolluted, ctx)).toThrow(ConnectorValidationError);
  });

  it("rejects out-of-range metrics, invalid calendar dates, ambiguous shapes, duplicate localDate, and batch overflows", () => {
    // Calendar rollover checks
    expect(() => shortcut.normalize({ localDate: "2026-02-30", steps: 5000 }, ctx)).toThrow(
      ConnectorValidationError,
    );
    expect(() =>
      shortcut.normalize(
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
      { localDate: "2026-04-06", sleepMinutes: 1500 },
      { localDate: "2026-04-06", zone2Minutes: -1 },
      { localDate: "2026-04-06", activeMinutes: 1441 },
      { localDate: "2026-04-06", workoutCount: 1.5 },
      { localDate: "2026-04-06", vo2Max: 5 },
      { localDate: "2026-04-06", restingHr: 250 },
      { localDate: "2026-04-06", steps: Number.NaN },
    ]) {
      expect(() => shortcut.normalize(badDay, ctx)).toThrow(ConnectorValidationError);
    }

    // Invalid workout bounds & missing timezone offset
    expect(() =>
      shortcut.normalize(
        {
          workouts: [
            { externalId: "w-1", type: "run", startedAt: "2026-04-06T08:00:00", durationSec: 1200 },
          ],
        },
        ctx,
      ),
    ).toThrow(ConnectorValidationError);
    expect(() =>
      shortcut.normalize(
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
      shortcut.normalize(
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
      shortcut.normalize(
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
    expect(() => shortcut.normalize({ days: tooManyDays }, ctx)).toThrow(ConnectorValidationError);

    const tooManyWorkouts = Array.from({ length: MAX_WORKOUTS_PER_PAYLOAD + 1 }, (_, i) => ({
      externalId: `w-${i}`,
      type: "run",
      startedAt: "2026-04-06T12:00:00Z",
      durationSec: 1200,
    }));
    expect(() => shortcut.normalize({ workouts: tooManyWorkouts }, ctx)).toThrow(
      ConnectorValidationError,
    );

    expect(() => simulator.normalize({}, ctx)).toThrow(ConnectorValidationError);
  });

  it("produces deterministic timezone-aware demo payloads and builds Apple Shortcut guide", () => {
    const [week1] = buildSeasonWeeks({
      seasonStartDate: "2026-04-06",
      totalWeeks: 1,
      timeZone: "Pacific/Auckland",
    });
    if (!week1) throw new Error("week1 missing");

    const run1 = generateDeterministicDemoWeek({
      userId: "demo-user-1",
      localDates: week1.localDates,
      timeZone: "Pacific/Auckland",
      seed: 7,
      archetype: "runner",
    });
    const run2 = generateDeterministicDemoWeek({
      userId: "demo-user-1",
      localDates: week1.localDates,
      timeZone: "Pacific/Auckland",
      seed: 7,
      archetype: "runner",
    });
    const sleeper = generateDeterministicDemoWeek({
      userId: "demo-user-1",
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

    const tpl = buildAppleShortcutTemplate("https://fantasy.example.com/");
    expect(tpl.endpoint).toBe("https://fantasy.example.com/api/ingest/metrics");
    expect(tpl.method).toBe("POST");
    expect(tpl.steps.length).toBeGreaterThanOrEqual(3);

    const haeGuide = buildHealthAutoExportGuide("https://fantasy.example.com/");
    expect(haeGuide.endpoint).toBe("https://fantasy.example.com/api/ingest/health-auto-export");
    expect(haeGuide.method).toBe("POST");
  });
});

describe("HealthAutoExportConnector & CSV/JSON parseHealthImportText", () => {
  const hae = new HealthAutoExportConnector();
  const ctx = { userId: "u-alice", defaultTimeZone: "America/New_York" };

  it("aggregates Health Auto Export v2 JSON metrics, converts sleep units, normalizes workouts, and blocks forged keys", () => {
    const normalized = hae.normalize(
      {
        data: {
          metrics: [
            {
              name: "step_count",
              units: "count",
              data: [
                { date: "2026-04-06 08:00:00 -0400", qty: 4200 },
                { date: "2026-04-06 18:30:00 -0400", qty: 6300 },
                { date: "2026-04-07 12:00:00 -0400", qty: 8100 },
              ],
            },
            {
              name: "sleep_analysis",
              units: "hr",
              data: [{ date: "2026-04-06 07:00:00 -0400", totalSleep: 7.5 }],
            },
            {
              name: "apple_exercise_time",
              units: "min",
              data: [{ date: "2026-04-06 19:00:00 -0400", qty: 48 }],
            },
            {
              name: "vo2_max",
              units: "ml/kg/min",
              data: [{ date: "2026-04-06 19:00:00 -0400", qty: 49.4 }],
            },
            {
              name: "resting_heart_rate",
              units: "bpm",
              data: [{ date: "2026-04-06 07:00:00 -0400", qty: 52 }],
            },
          ],
          workouts: [
            {
              name: "Outdoor Run",
              start: "2026-04-06 18:00:00 -0400",
              duration: 2100,
              activeEnergyBurned: { qty: 340, units: "kcal" },
              zone2Minutes: 28,
            },
            {
              // Same workout without explicit id deduplicates deterministically
              name: "Outdoor Run",
              start: "2026-04-06 18:00:00 -0400",
              duration: 2100,
            },
          ],
        },
      },
      ctx,
    );

    expect(normalized.source).toBe("health_auto_export");
    expect(normalized.provenance).toBe("shortcut");
    expect(normalized.snapshots).toHaveLength(2);
    expect(normalized.snapshots[0]).toMatchObject({
      localDate: "2026-04-06",
      steps: 10500,
      sleepMinutes: 450,
      activeMinutes: 48,
      workoutCount: 1,
      vo2Max: 49.4,
      restingHr: 52,
      provenance: "shortcut",
    });
    expect(normalized.snapshots[1]?.steps).toBe(8100);
    expect(normalized.workouts).toHaveLength(1);
    expect(normalized.workouts[0]?.startedAt).toBe("2026-04-06T22:00:00.000Z");
    expect(normalized.workouts[0]?.zone2Minutes).toBe(28);

    // Rejects forged score keys and __proto__ pollution inside nested samples
    expect(() =>
      hae.normalize(
        {
          data: {
            metrics: [
              {
                name: "step_count",
                data: [{ date: "2026-04-06 08:00:00 -0400", qty: 5000, fantasyPoints: 999 }],
              },
            ],
          },
        },
        ctx,
      ),
    ).toThrow(ConnectorValidationError);

    const polluted = JSON.parse('{"data":{"__proto__":{"admin":true},"metrics":[]}}');
    expect(() => hae.normalize(polluted, ctx)).toThrow(ConnectorValidationError);

    // Enforces 14-day webhook cap
    const fifteenDays = Array.from({ length: 15 }, (_, i) => ({
      date: `2026-04-${String(i + 1).padStart(2, "0")}`,
      qty: 6000,
    }));
    expect(() =>
      hae.normalize({ data: { metrics: [{ name: "step_count", data: fifteenDays }] } }, ctx),
    ).toThrow(ConnectorValidationError);

    // Enforces >100 workouts cap on webhook and truncates >256-char IDs before deduplicating
    const tooManyHaeWorkouts = Array.from({ length: MAX_WORKOUTS_PER_PAYLOAD + 1 }, (_, i) => ({
      id: `hae-w-${i}`,
      name: "Walk",
      start: "2026-04-06 10:00:00 -0400",
      duration: 1500,
    }));
    expect(() =>
      hae.normalize({ data: { metrics: [], workouts: tooManyHaeWorkouts } }, ctx),
    ).toThrow(ConnectorValidationError);

    const longPrefix = "w-".padEnd(260, "x");
    const dedupLongIds = hae.normalize(
      {
        data: {
          metrics: [{ name: "step_count", data: [{ date: "2026-04-06", qty: 5000 }] }],
          workouts: [
            {
              id: `${longPrefix}-a`,
              name: "Run",
              start: "2026-04-06 10:00:00 -0400",
              duration: 1500,
            },
            {
              id: `${longPrefix}-b`,
              name: "Run",
              start: "2026-04-06 10:00:00 -0400",
              duration: 1500,
            },
          ],
        },
      },
      ctx,
    );
    expect(dedupLongIds.workouts).toHaveLength(1);
    expect(dedupLongIds.snapshots[0]?.workoutCount).toBe(1);

    // Sleep units in seconds convert cleanly, sub-20m workout keeps workoutCount = 0, and >= 20m gets 1
    const sleepSecAndShortWorkout = hae.normalize(
      {
        data: {
          metrics: [
            {
              name: "sleep_analysis",
              units: "s",
              data: [{ date: "2026-04-06 07:00:00 -0400", totalSleep: 27000 }],
            },
          ],
          workouts: [{ name: "Warmup", start: "2026-04-06 09:00:00 -0400", duration: 600 }],
        },
      },
      ctx,
    );
    expect(sleepSecAndShortWorkout.snapshots[0]?.sleepMinutes).toBe(450);
    expect(sleepSecAndShortWorkout.snapshots[0]?.workoutCount).toBe(0);

    // Unrecognized HealthKit metrics do NOT create zeroed-out snapshots or bypass empty check
    expect(() =>
      hae.normalize(
        {
          data: {
            metrics: [
              {
                name: "walking_running_distance",
                units: "km",
                data: [{ date: "2026-04-06 08:00:00 -0400", qty: 5.2 }],
              },
            ],
          },
        },
        ctx,
      ),
    ).toThrow(ConnectorValidationError);
  });

  it("parses CSV exports with flexible headers, quoted commas, duplicate cleanup, NZ/evening TZ batch-edge workouts, and multi-week HAE/JSON imports", () => {
    const rows: string[] = [
      'Date,"Step Count (count)","Sleep (hrs)",Zone 2 Minutes,Active Minutes,Workout Minutes,VO2 Max',
    ];
    // 04/01/2026 12:00 NZDT (+13:00) = 2026-03-31T23:00:00.000Z -> UTC date 2026-03-31 falls OUTSIDE batch[0]
    rows.push('04/01/2026,"9,010",7.5,25,35,30,47.5');
    rows.push('04/02/2026,"9,015",7.5,25,35,10,47.5'); // sub-20m workout -> workoutCount stays 0
    rows.push('04/02/2026,"9,020",7.5,25,35,0,47.5'); // duplicate date resets workoutMinutes to 0 -> drops workout
    for (let i = 3; i <= 18; i++) {
      rows.push(
        `04/${String(i).padStart(2, "0")}/2026,"9,${String(i * 10).padStart(3, "0")}",7.5,25,35,0,47.5`,
      );
    }
    rows.push("bad-date,5000,7,10,15,0,");
    rows.push("2026-04-04,-500,7,10,15,0,");

    const parsed = parseHealthImportText(rows.join("\n"), {
      fileName: "apple-export.csv",
      defaultTimeZone: "Pacific/Auckland",
    });

    expect(parsed.format).toBe("csv");
    expect(parsed.days).toHaveLength(18);
    expect(parsed.days[0]).toMatchObject({
      localDate: "2026-04-01",
      steps: 9010,
      sleepMinutes: 450,
      workoutCount: 1,
    });
    expect(parsed.days[1]).toMatchObject({
      localDate: "2026-04-02",
      steps: 9020,
      workoutCount: 0,
    });
    expect(parsed.workouts).toHaveLength(1);
    expect(parsed.batches).toHaveLength(2);
    expect(parsed.batches[0]?.days).toHaveLength(14);
    expect(parsed.batches[0]?.workouts).toHaveLength(1);
    expect(parsed.batches[0]?.workouts?.[0]?.externalId).toBe("manual-2026-04-01");
    expect(parsed.batches[1]?.days).toHaveLength(4);
    expect(parsed.batches[1]?.workouts).toBeUndefined();
    expect(parsed.batches[0]?.source).toBe("manual");
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(3);

    // >90 days CSV fails fast cleanly
    const over90Csv = [
      "date,steps",
      ...Array.from({ length: 91 }, (_, i) => {
        const dt = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
        return `${dt},6000`;
      }),
    ].join("\n");
    expect(() => parseHealthImportText(over90Csv, { fileName: "over90.csv" })).toThrow(
      ConnectorValidationError,
    );

    // Multi-week HAE JSON (>14 days) keeps evening batch-edge & metric-less workouts and rejects >90 days
    const twentyHaeDays = Array.from({ length: 20 }, (_, i) => ({
      date: `2026-04-${String(i + 1).padStart(2, "0")} 09:00:00 -0400`,
      qty: 7000 + i * 100,
    }));
    const haeMultiWeek = parseHealthImportText(
      JSON.stringify({
        data: {
          metrics: [{ name: "step_count", data: twentyHaeDays }],
          workouts: [
            {
              name: "Night Ride",
              // Local date is 2026-04-14 (end of batch[0]); UTC date is 2026-04-15 (start of batch[1])
              start: "2026-04-14 21:30:00 -0400",
              duration: 1800,
            },
            {
              name: "Unscheduled Workout Day",
              start: "2026-04-28 10:00:00 -0400",
              duration: 1500,
            },
          ],
        },
      }),
      { fileName: "hae-20days.json", defaultTimeZone: "America/New_York" },
    );
    expect(haeMultiWeek.format).toBe("health_auto_export");
    expect(haeMultiWeek.days).toHaveLength(20);
    expect(haeMultiWeek.batches).toHaveLength(3); // 14 days + 6 days + metric-less workout day
    expect(haeMultiWeek.batches[0]?.workouts).toHaveLength(1);
    expect(haeMultiWeek.batches[1]?.workouts).toBeUndefined();
    expect(haeMultiWeek.batches[2]?.days).toHaveLength(0);
    expect(haeMultiWeek.batches[2]?.workouts).toHaveLength(1);

    const ninetyOneHaeDays = Array.from({ length: 91 }, (_, i) => ({
      date: `${new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)} 09:00:00 -0400`,
      qty: 6000,
    }));
    expect(() =>
      parseHealthImportText(
        JSON.stringify({ data: { metrics: [{ name: "step_count", data: ninetyOneHaeDays }] } }),
        { fileName: "hae-91.json" },
      ),
    ).toThrow(ConnectorValidationError);

    // Generic JSON { days } import chunks cleanly
    const jsonImport = parseHealthImportText(
      JSON.stringify({
        days: [
          { localDate: "2026-04-06", steps: 8000, sleepMinutes: 420 },
          { localDate: "2026-04-07", steps: 9000, sleepMinutes: 450 },
        ],
      }),
      { fileName: "backup.json" },
    );
    expect(jsonImport.format).toBe("json");
    expect(jsonImport.days).toHaveLength(2);
    expect(jsonImport.batches).toHaveLength(1);

    expect(() => parseHealthImportText("steps,sleep\n8000,7", { fileName: "bad.csv" })).toThrow(
      ConnectorValidationError,
    );
  });
});
