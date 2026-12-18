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

    // Enforces 14-day cap
    const fifteenDays = Array.from({ length: 15 }, (_, i) => ({
      date: `2026-04-${String(i + 1).padStart(2, "0")}`,
      qty: 6000,
    }));
    expect(() =>
      hae.normalize({ data: { metrics: [{ name: "step_count", data: fifteenDays }] } }, ctx),
    ).toThrow(ConnectorValidationError);
  });

  it("parses CSV exports with flexible headers, quoted cells, bad-row warnings, and <= 14-day batch chunks", () => {
    const rows: string[] = [
      'Date,"Step Count",Sleep Hours,Zone 2 Minutes,Active Minutes,Workout Minutes,VO2 Max',
    ];
    for (let i = 1; i <= 18; i++) {
      rows.push(
        `04/${String(i).padStart(2, "0")}/2026,"${9000 + i * 10}",7.5,25,35,${i === 1 ? 30 : 0},47.5`,
      );
    }
    rows.push("bad-date,5000,7,10,15,0,");
    rows.push("2026-04-02,-500,7,10,15,0,");

    const parsed = parseHealthImportText(rows.join("\n"), {
      fileName: "apple-export.csv",
      defaultTimeZone: "America/New_York",
    });

    expect(parsed.format).toBe("csv");
    expect(parsed.days).toHaveLength(18);
    expect(parsed.days[0]).toMatchObject({
      localDate: "2026-04-01",
      steps: 9010,
      sleepMinutes: 450,
      zone2Minutes: 25,
      activeMinutes: 35,
      workoutCount: 1,
      vo2Max: 47.5,
    });
    expect(parsed.warnings).toHaveLength(2);
    expect(parsed.batches).toHaveLength(2);
    expect(parsed.batches[0]?.days).toHaveLength(14);
    expect(parsed.batches[0]?.workouts).toHaveLength(1);
    expect(parsed.batches[1]?.days).toHaveLength(4);
    expect(parsed.batches[0]?.source).toBe("manual");

    expect(() => parseHealthImportText("steps,sleep\n8000,7", { fileName: "bad.csv" })).toThrow(
      ConnectorValidationError,
    );
  });
});
