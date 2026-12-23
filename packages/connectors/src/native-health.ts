import {
  getShiftedLocalDateInTimeZone,
  isValidLocalDate,
  isValidTimeZone,
} from "@fantasy-fitness/scoring-engine";
import { DAILY_METRIC_CAPS } from "./validation.js";

export type NativeHealthSource = "apple_healthkit" | "health_connect";

export interface NativeHealthEntryMetadata {
  localDate?: string | undefined;
  wasUserEntered?: boolean | undefined;
  recordingMethod?: string | undefined;
  sourceName?: string | undefined;
}

export interface NativeHealthStepBucket extends NativeHealthEntryMetadata {
  startDate: string;
  endDate: string;
  count: number;
}

export interface NativeHealthSleepSample extends NativeHealthEntryMetadata {
  startDate: string;
  endDate: string;
  stage?: string | undefined;
}

export interface NativeHealthExerciseBucket extends NativeHealthEntryMetadata {
  startDate: string;
  endDate: string;
  minutes: number;
}

export interface NativeHealthWorkoutSample extends NativeHealthEntryMetadata {
  externalId?: string | undefined;
  id?: string | undefined;
  type: string;
  startDate: string;
  endDate: string;
  durationSec?: number | undefined;
  activeKcal?: number | undefined;
  avgHr?: number | undefined;
  zone2Minutes?: number | undefined;
}

export interface NativeHealthQuantitySample extends NativeHealthEntryMetadata {
  startDate: string;
  endDate?: string | undefined;
  value: number;
}

export interface NativeHealthRawData {
  steps?: readonly NativeHealthStepBucket[] | undefined;
  sleep?: readonly NativeHealthSleepSample[] | undefined;
  exerciseMinutes?: readonly NativeHealthExerciseBucket[] | undefined;
  workouts?: readonly NativeHealthWorkoutSample[] | undefined;
  heartRate?: readonly NativeHealthQuantitySample[] | undefined;
  restingHr?: readonly NativeHealthQuantitySample[] | undefined;
  vo2Max?: readonly NativeHealthQuantitySample[] | undefined;
}

export interface NormalizeNativeHealthOptions {
  source: NativeHealthSource;
  timeZone: string;
  dayResetHour?: number | undefined;
  zone2MinBpm?: number | undefined;
  zone2MaxBpm?: number | undefined;
  maxDaysPerBatch?: number | undefined;
  maxWorkoutsPerBatch?: number | undefined;
  /**
   * Drop days (and their workouts) before this local date. Background syncs read sleep from the
   * evening before their window so the first day's sleep is complete, which would otherwise emit a
   * partial earlier day that overwrites a good stored total.
   */
  fromLocalDate?: string | undefined;
}

export interface NativeHealthDayPayload {
  localDate: string;
  steps: number;
  sleepMinutes: number;
  zone2Minutes: number;
  activeMinutes: number;
  workoutCount: number;
  vo2Max?: number | undefined;
  restingHr?: number | undefined;
}

export interface NativeHealthWorkoutPayload {
  externalId: string;
  type: string;
  startedAt: string;
  durationSec: number;
  zone2Minutes?: number | undefined;
  activeKcal?: number | undefined;
  avgHr?: number | undefined;
}

export interface NativeHealthIngestBatch {
  source: NativeHealthSource;
  days: NativeHealthDayPayload[];
  workouts?: NativeHealthWorkoutPayload[] | undefined;
}

export interface NormalizeNativeHealthResult {
  source: NativeHealthSource;
  days: NativeHealthDayPayload[];
  workouts: NativeHealthWorkoutPayload[];
  batches: NativeHealthIngestBatch[];
  skippedManualCount: number;
  omittedEmptyDays: number;
  collapsedWorkoutCount: number;
}

const DEFAULT_ZONE2_MIN_BPM = 114;
const DEFAULT_ZONE2_MAX_BPM = 138;
const DEFAULT_MAX_DAYS_PER_BATCH = 14;
const DEFAULT_MAX_WORKOUTS_PER_BATCH = 100;

const SLEEP_CLUSTER_GAP_MS = 3 * 60 * 60 * 1000;
// Garmin Connect writes heart rate to Apple Health / Health Connect at ~2-minute cadence (Apple Watch
// records every few seconds during a workout). Inside a recorded workout a gap up to 150s is credited
// in full so a Garmin run is not scored at half its Zone 2 time. Heart rate outside a recorded
// workout earns no Zone 2.
const WORKOUT_GAP_CAP_SEC = 150;
const WORKOUT_OVERLAP_COLLAPSE_RATIO = 0.5;

const ASLEEP_STAGES = new Set([
  "asleep",
  "asleepcore",
  "core",
  "light",
  "asleepdeep",
  "deep",
  "asleeprem",
  "rem",
  "asleepunspecified",
  "sleeping",
]);

interface TimeInterval {
  startMs: number;
  endMs: number;
}

interface KeptWorkout {
  externalId: string;
  type: string;
  startMs: number;
  endMs: number;
  durationSec: number;
  localDate: string;
  activeKcal?: number | undefined;
  avgHr?: number | undefined;
  explicitZone2Minutes?: number | undefined;
  hasHrSamples: boolean;
  derivedZone2Sec: number;
}

interface DayAccumulator {
  steps: number;
  sleepMinutes: number;
  exerciseMinutes: number;
  workoutIntervals: TimeInterval[];
  workoutCount: number;
  hrZone2Sec: number;
  explicitZone2FallbackMin: number;
  vo2Values: number[];
  restingHrValues: number[];
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function isManualEntry(entry: NativeHealthEntryMetadata): boolean {
  if (entry.wasUserEntered === true) return true;
  if (typeof entry.recordingMethod !== "string") return false;
  const compact = entry.recordingMethod
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  return (
    compact === "manual" || compact === "manualentry" || compact === "recordingmethodmanualentry"
  );
}

function parseIsoMs(iso: string | undefined): number | null {
  if (typeof iso !== "string" || iso.trim().length === 0) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeSleepStage(stage: string | undefined): boolean {
  if (stage === undefined) return true;
  const compact = stage
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  if (compact.length === 0) return true;
  return ASLEEP_STAGES.has(compact);
}

function mergeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  if (intervals.length <= 1) return [...intervals];
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs);
  const first = sorted[0];
  if (!first) return [];
  const merged: TimeInterval[] = [{ startMs: first.startMs, endMs: first.endMs }];
  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    const prev = merged[merged.length - 1];
    if (!curr || !prev) continue;
    if (curr.startMs <= prev.endMs) {
      if (curr.endMs > prev.endMs) {
        prev.endMs = curr.endMs;
      }
    } else {
      merged.push({ startMs: curr.startMs, endMs: curr.endMs });
    }
  }
  return merged;
}

function totalIntervalMinutes(intervals: TimeInterval[]): number {
  const merged = mergeIntervals(intervals);
  let totalMs = 0;
  for (const span of merged) {
    totalMs += span.endMs - span.startMs;
  }
  return totalMs / 60_000;
}

function overlapRatio(a: TimeInterval, b: TimeInterval): number {
  const overlapStart = Math.max(a.startMs, b.startMs);
  const overlapEnd = Math.min(a.endMs, b.endMs);
  const overlapMs = Math.max(0, overlapEnd - overlapStart);
  if (overlapMs === 0) return 0;
  const minDuration = Math.min(a.endMs - a.startMs, b.endMs - b.startMs);
  if (minDuration <= 0) return 0;
  return overlapMs / minDuration;
}

function slugifyType(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 32) : "workout";
}

function sanitizeWorkoutType(raw: string): string {
  const trimmed = raw.trim().replace(/\0/g, "");
  return trimmed.length > 0 ? trimmed.slice(0, 64) : "workout";
}

function buildDeterministicExternalId(
  source: NativeHealthSource,
  startMs: number,
  durationSec: number,
  type: string,
): string {
  const stamp = new Date(startMs)
    .toISOString()
    .replace(/[^0-9]/g, "")
    .slice(0, 14);
  return `${source}-${stamp}-${Math.round(durationSec)}-${slugifyType(type)}`.slice(0, 128);
}

function getOrCreateDay(map: Map<string, DayAccumulator>, localDate: string): DayAccumulator {
  const existing = map.get(localDate);
  if (existing) return existing;
  const created: DayAccumulator = {
    steps: 0,
    sleepMinutes: 0,
    exerciseMinutes: 0,
    workoutIntervals: [],
    workoutCount: 0,
    hrZone2Sec: 0,
    explicitZone2FallbackMin: 0,
    vo2Values: [],
    restingHrValues: [],
  };
  map.set(localDate, created);
  return created;
}

function resolveLocalDate(
  ms: number,
  explicitLocalDate: string | undefined,
  timeZone: string,
  dayResetHour: number,
): string {
  if (typeof explicitLocalDate === "string" && isValidLocalDate(explicitLocalDate)) {
    return explicitLocalDate;
  }
  return getShiftedLocalDateInTimeZone(new Date(ms).toISOString(), timeZone, dayResetHour);
}

function isTimestampInWorkout(ts: number, workout: KeptWorkout): boolean {
  return ts >= workout.startMs && ts < workout.endMs;
}

function chunkNativeBatches(
  source: NativeHealthSource,
  days: NativeHealthDayPayload[],
  workouts: NativeHealthWorkoutPayload[],
  workoutDatesByExternalId: Map<string, string>,
  timeZone: string,
  dayResetHour: number,
  maxDays: number,
  maxWorkouts: number,
): NativeHealthIngestBatch[] {
  const workoutsByDate = new Map<string, NativeHealthWorkoutPayload[]>();
  const unassignedWorkouts: NativeHealthWorkoutPayload[] = [];
  const dayDateSet = new Set(days.map((d) => d.localDate));

  for (const w of workouts) {
    const localDate =
      workoutDatesByExternalId.get(w.externalId) ??
      getShiftedLocalDateInTimeZone(w.startedAt, timeZone, dayResetHour);
    if (dayDateSet.has(localDate)) {
      const list = workoutsByDate.get(localDate);
      if (list) {
        list.push(w);
      } else {
        workoutsByDate.set(localDate, [w]);
      }
    } else {
      unassignedWorkouts.push(w);
    }
  }

  const batches: NativeHealthIngestBatch[] = [];
  for (let i = 0; i < days.length; i += maxDays) {
    const sliceDays = days.slice(i, i + maxDays);
    const attachedWorkouts: NativeHealthWorkoutPayload[] = [];
    for (const day of sliceDays) {
      const list = workoutsByDate.get(day.localDate);
      if (list) {
        attachedWorkouts.push(...list);
      }
    }
    if (attachedWorkouts.length <= maxWorkouts) {
      batches.push({
        source,
        days: sliceDays,
        ...(attachedWorkouts.length > 0 ? { workouts: attachedWorkouts } : {}),
      });
    } else {
      batches.push({
        source,
        days: sliceDays,
        workouts: attachedWorkouts.slice(0, maxWorkouts),
      });
      for (let wIdx = maxWorkouts; wIdx < attachedWorkouts.length; wIdx += maxWorkouts) {
        batches.push({
          source,
          days: [],
          workouts: attachedWorkouts.slice(wIdx, wIdx + maxWorkouts),
        });
      }
    }
  }

  for (let wIdx = 0; wIdx < unassignedWorkouts.length; wIdx += maxWorkouts) {
    batches.push({
      source,
      days: [],
      workouts: unassignedWorkouts.slice(wIdx, wIdx + maxWorkouts),
    });
  }

  return batches;
}

/**
 * Pure, browser-safe normalizer for raw Apple HealthKit / Google Health Connect samples.
 * Zero node:* imports so it runs identically inside Capacitor WebViews and Vitest.
 */
export function normalizeNativeHealthSamples(
  raw: NativeHealthRawData,
  options: NormalizeNativeHealthOptions,
): NormalizeNativeHealthResult {
  const timeZone = isValidTimeZone(options.timeZone) ? options.timeZone : "UTC";
  const dayResetHour =
    typeof options.dayResetHour === "number" &&
    Number.isInteger(options.dayResetHour) &&
    options.dayResetHour >= 0 &&
    options.dayResetHour <= 12
      ? options.dayResetHour
      : 0;
  const zone2MinBpm =
    typeof options.zone2MinBpm === "number" &&
    Number.isFinite(options.zone2MinBpm) &&
    options.zone2MinBpm >= 80 &&
    options.zone2MinBpm <= 180
      ? options.zone2MinBpm
      : DEFAULT_ZONE2_MIN_BPM;
  const zone2MaxBpm =
    typeof options.zone2MaxBpm === "number" &&
    Number.isFinite(options.zone2MaxBpm) &&
    options.zone2MaxBpm > zone2MinBpm &&
    options.zone2MaxBpm <= 210
      ? options.zone2MaxBpm
      : Math.max(zone2MinBpm + 10, DEFAULT_ZONE2_MAX_BPM);
  const rawMaxDays = options.maxDaysPerBatch;
  const maxDaysPerBatch =
    typeof rawMaxDays === "number" && Number.isFinite(rawMaxDays)
      ? clamp(Math.floor(rawMaxDays), 1, DEFAULT_MAX_DAYS_PER_BATCH)
      : DEFAULT_MAX_DAYS_PER_BATCH;
  const rawMaxWorkouts = options.maxWorkoutsPerBatch;
  const maxWorkoutsPerBatch =
    typeof rawMaxWorkouts === "number" && Number.isFinite(rawMaxWorkouts)
      ? clamp(Math.floor(rawMaxWorkouts), 1, DEFAULT_MAX_WORKOUTS_PER_BATCH)
      : DEFAULT_MAX_WORKOUTS_PER_BATCH;

  let skippedManualCount = 0;
  let collapsedWorkoutCount = 0;
  const dayMap = new Map<string, DayAccumulator>();

  const hasValidExplicitLocalDate = (value: string | undefined): boolean =>
    typeof value === "string" && isValidLocalDate(value);

  // 1. OS-aggregated steps
  for (const bucket of raw.steps ?? []) {
    if (isManualEntry(bucket)) {
      skippedManualCount += 1;
      continue;
    }
    if (!Number.isFinite(bucket.count) || bucket.count < 0) continue;
    const startMs = parseIsoMs(bucket.startDate);
    if (startMs === null && !hasValidExplicitLocalDate(bucket.localDate)) continue;
    const localDate = resolveLocalDate(startMs ?? 0, bucket.localDate, timeZone, dayResetHour);
    getOrCreateDay(dayMap, localDate).steps += bucket.count;
  }

  // 2. OS-aggregated daily exercise / active minutes
  for (const bucket of raw.exerciseMinutes ?? []) {
    if (isManualEntry(bucket)) {
      skippedManualCount += 1;
      continue;
    }
    if (!Number.isFinite(bucket.minutes) || bucket.minutes < 0) continue;
    const startMs = parseIsoMs(bucket.startDate);
    if (startMs === null && !hasValidExplicitLocalDate(bucket.localDate)) continue;
    const localDate = resolveLocalDate(startMs ?? 0, bucket.localDate, timeZone, dayResetHour);
    getOrCreateDay(dayMap, localDate).exerciseMinutes += bucket.minutes;
  }

  // 3. Sleep: asleep stages only -> interval-union -> cluster nearby stages -> attribute to wake-up shifted local date
  const asleepIntervals: TimeInterval[] = [];
  for (const sample of raw.sleep ?? []) {
    if (isManualEntry(sample)) {
      skippedManualCount += 1;
      continue;
    }
    if (!normalizeSleepStage(sample.stage)) continue;
    const startMs = parseIsoMs(sample.startDate);
    const endMs = parseIsoMs(sample.endDate);
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    asleepIntervals.push({ startMs, endMs });
  }
  const mergedSleep = mergeIntervals(asleepIntervals);
  if (mergedSleep.length > 0) {
    const first = mergedSleep[0];
    if (first) {
      let clusterStartEndMs = first.endMs;
      let clusterAsleepMs = first.endMs - first.startMs;
      for (let i = 1; i < mergedSleep.length; i++) {
        const span = mergedSleep[i];
        if (!span) continue;
        if (span.startMs - clusterStartEndMs <= SLEEP_CLUSTER_GAP_MS) {
          clusterAsleepMs += span.endMs - span.startMs;
          clusterStartEndMs = span.endMs;
        } else {
          const wakeDate = getShiftedLocalDateInTimeZone(
            new Date(clusterStartEndMs).toISOString(),
            timeZone,
            dayResetHour,
          );
          getOrCreateDay(dayMap, wakeDate).sleepMinutes += clusterAsleepMs / 60_000;
          clusterStartEndMs = span.endMs;
          clusterAsleepMs = span.endMs - span.startMs;
        }
      }
      const lastWakeDate = getShiftedLocalDateInTimeZone(
        new Date(clusterStartEndMs).toISOString(),
        timeZone,
        dayResetHour,
      );
      getOrCreateDay(dayMap, lastWakeDate).sleepMinutes += clusterAsleepMs / 60_000;
    }
  }

  // 4. Workouts: filter manual, prefer rich metadata / longer sessions, collapse >= 50% overlaps
  const candidateWorkouts: Array<KeptWorkout & { richness: number }> = [];
  for (const sample of raw.workouts ?? []) {
    if (isManualEntry(sample)) {
      skippedManualCount += 1;
      continue;
    }
    const startMs = parseIsoMs(sample.startDate);
    if (startMs === null) continue;
    const rawEndMs = parseIsoMs(sample.endDate);
    const computedDurationSec =
      typeof sample.durationSec === "number" &&
      Number.isFinite(sample.durationSec) &&
      sample.durationSec > 0
        ? sample.durationSec
        : rawEndMs !== null && rawEndMs > startMs
          ? (rawEndMs - startMs) / 1000
          : 0;
    if (computedDurationSec < 1) continue;
    const durationSec = clamp(Math.round(computedDurationSec), 1, 86_400);
    // Clamp endMs strictly to startMs + durationSec * 1000 to prevent corrupt multi-day spans from inflating activeMinutes or HR workout gaps
    const maxEndMs = startMs + durationSec * 1000;
    const endMs = rawEndMs !== null && rawEndMs > startMs ? Math.min(rawEndMs, maxEndMs) : maxEndMs;
    const type = sanitizeWorkoutType(sample.type);
    const rawExtId = sample.externalId ?? sample.id;
    const cleanedExtId = typeof rawExtId === "string" ? rawExtId.replace(/\0/g, "").trim() : "";
    const externalId =
      cleanedExtId.length > 0
        ? cleanedExtId.slice(0, 128)
        : buildDeterministicExternalId(options.source, startMs, durationSec, type);
    const activeKcal =
      typeof sample.activeKcal === "number" &&
      Number.isFinite(sample.activeKcal) &&
      sample.activeKcal >= 0
        ? clamp(Math.round(sample.activeKcal), 0, 15_000)
        : undefined;
    const avgHr =
      typeof sample.avgHr === "number" &&
      Number.isFinite(sample.avgHr) &&
      sample.avgHr >= 25 &&
      sample.avgHr <= 240
        ? clamp(Math.round(sample.avgHr), 25, 240)
        : undefined;
    const explicitZone2Minutes =
      typeof sample.zone2Minutes === "number" &&
      Number.isFinite(sample.zone2Minutes) &&
      sample.zone2Minutes >= 0
        ? clamp(Math.round(sample.zone2Minutes), 0, Math.min(1440, Math.ceil(durationSec / 60)))
        : undefined;
    const richness =
      (explicitZone2Minutes !== undefined ? 4 : 0) +
      (avgHr !== undefined ? 2 : 0) +
      (activeKcal !== undefined ? 1 : 0);
    const localDate = resolveLocalDate(startMs, sample.localDate, timeZone, dayResetHour);
    // Include every valid non-manual workout interval in the daily union so collapsing duplicates never shrinks active duration
    getOrCreateDay(dayMap, localDate).workoutIntervals.push({ startMs, endMs });
    candidateWorkouts.push({
      externalId,
      type,
      startMs,
      endMs,
      durationSec,
      localDate,
      ...(activeKcal !== undefined ? { activeKcal } : {}),
      ...(avgHr !== undefined ? { avgHr } : {}),
      ...(explicitZone2Minutes !== undefined ? { explicitZone2Minutes } : {}),
      hasHrSamples: false,
      derivedZone2Sec: 0,
      richness,
    });
  }

  candidateWorkouts.sort(
    (a, b) => b.richness - a.richness || b.durationSec - a.durationSec || a.startMs - b.startMs,
  );

  const keptWorkouts: KeptWorkout[] = [];
  for (const cand of candidateWorkouts) {
    const match = keptWorkouts.find(
      (kept) => overlapRatio(kept, cand) >= WORKOUT_OVERLAP_COLLAPSE_RATIO,
    );
    if (match) {
      collapsedWorkoutCount += 1;
      if (match.activeKcal === undefined && cand.activeKcal !== undefined) {
        match.activeKcal = cand.activeKcal;
      }
      if (match.avgHr === undefined && cand.avgHr !== undefined) {
        match.avgHr = cand.avgHr;
      }
      if (match.explicitZone2Minutes === undefined && cand.explicitZone2Minutes !== undefined) {
        match.explicitZone2Minutes = cand.explicitZone2Minutes;
      }
      continue;
    }
    const { richness: _richness, ...clean } = cand;
    keptWorkouts.push(clean);
  }
  keptWorkouts.sort((a, b) => a.startMs - b.startMs || a.externalId.localeCompare(b.externalId));

  const workoutDatesByExternalId = new Map<string, string>();
  for (const w of keptWorkouts) {
    getOrCreateDay(dayMap, w.localDate).workoutCount += 1;
    workoutDatesByExternalId.set(w.externalId, w.localDate);
  }

  // 5. Heart Rate -> chest-strap duplicate timestamp averaging -> strict sparse-gap Zone 2 integration
  const hrBySecond = new Map<number, { sum: number; count: number }>();
  for (const sample of raw.heartRate ?? []) {
    if (isManualEntry(sample)) {
      skippedManualCount += 1;
      continue;
    }
    if (!Number.isFinite(sample.value) || sample.value < 25 || sample.value > 240) continue;
    const ms = parseIsoMs(sample.startDate);
    if (ms === null) continue;
    const bucketSec = Math.floor(ms / 1000);
    const existing = hrBySecond.get(bucketSec);
    if (existing) {
      existing.sum += sample.value;
      existing.count += 1;
    } else {
      hrBySecond.set(bucketSec, { sum: sample.value, count: 1 });
    }
  }

  const hrSeries = [...hrBySecond.entries()]
    .map(([bucketSec, agg]) => ({ ts: bucketSec * 1000, bpm: agg.sum / agg.count }))
    .sort((a, b) => a.ts - b.ts);

  for (let i = 0; i < hrSeries.length - 1; i++) {
    const curr = hrSeries[i];
    const next = hrSeries[i + 1];
    if (!curr || !next) continue;
    const dtSec = (next.ts - curr.ts) / 1000;
    if (dtSec <= 0) continue;

    // Zone 2 counts inside recorded workouts only: every supported watch records workout heart rate,
    // but all-day heart rate density varies too much by brand to score fairly.
    const matchingWorkouts = keptWorkouts.filter((w) => isTimestampInWorkout(curr.ts, w));
    if (matchingWorkouts.length === 0 || dtSec > WORKOUT_GAP_CAP_SEC) continue;

    for (const w of matchingWorkouts) {
      w.hasHrSamples = true;
    }

    if (curr.bpm >= zone2MinBpm && curr.bpm <= zone2MaxBpm) {
      const creditedSec = dtSec;
      const localDate = getShiftedLocalDateInTimeZone(
        new Date(curr.ts).toISOString(),
        timeZone,
        dayResetHour,
      );
      getOrCreateDay(dayMap, localDate).hrZone2Sec += creditedSec;
      for (const w of matchingWorkouts) {
        w.derivedZone2Sec += creditedSec;
      }
    }
  }

  for (const w of keptWorkouts) {
    if (!w.hasHrSamples && w.explicitZone2Minutes !== undefined && w.explicitZone2Minutes > 0) {
      getOrCreateDay(dayMap, w.localDate).explicitZone2FallbackMin += w.explicitZone2Minutes;
    }
  }

  // 6. Resting HR & VO2 Max daily averages
  for (const sample of raw.restingHr ?? []) {
    if (isManualEntry(sample)) {
      skippedManualCount += 1;
      continue;
    }
    if (!Number.isFinite(sample.value) || sample.value < 25 || sample.value > 220) continue;
    const ms = parseIsoMs(sample.startDate);
    if (ms === null && !hasValidExplicitLocalDate(sample.localDate)) continue;
    const localDate = resolveLocalDate(ms ?? 0, sample.localDate, timeZone, dayResetHour);
    getOrCreateDay(dayMap, localDate).restingHrValues.push(sample.value);
  }

  for (const sample of raw.vo2Max ?? []) {
    if (isManualEntry(sample)) {
      skippedManualCount += 1;
      continue;
    }
    if (!Number.isFinite(sample.value) || sample.value < 10 || sample.value > 100) continue;
    const ms = parseIsoMs(sample.startDate);
    if (ms === null && !hasValidExplicitLocalDate(sample.localDate)) continue;
    const localDate = resolveLocalDate(ms ?? 0, sample.localDate, timeZone, dayResetHour);
    getOrCreateDay(dayMap, localDate).vo2Values.push(sample.value);
  }

  // 7. Build final days (omitting all-zero empty days so locked devices never wipe valid totals)
  const fromLocalDate =
    typeof options.fromLocalDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(options.fromLocalDate)
      ? options.fromLocalDate
      : undefined;
  let omittedEmptyDays = 0;
  const days: NativeHealthDayPayload[] = [];
  const sortedDates = [...dayMap.keys()].sort();
  for (const localDate of sortedDates) {
    if (fromLocalDate !== undefined && localDate < fromLocalDate) continue;
    const acc = dayMap.get(localDate);
    if (!acc) continue;
    const steps = clamp(Math.round(acc.steps), 0, DAILY_METRIC_CAPS.steps);
    const sleepMinutes = clamp(Math.round(acc.sleepMinutes), 0, DAILY_METRIC_CAPS.sleepMinutes);
    const workoutMinutes = totalIntervalMinutes(acc.workoutIntervals);
    // Active minutes are recorded workout minutes (the same on every watch), not Apple's Exercise ring.
    const activeMinutes = clamp(Math.round(workoutMinutes), 0, DAILY_METRIC_CAPS.activeMinutes);
    const zone2Minutes = clamp(
      Math.round(acc.hrZone2Sec / 60 + acc.explicitZone2FallbackMin),
      0,
      DAILY_METRIC_CAPS.zone2Minutes,
    );
    const workoutCount = clamp(acc.workoutCount, 0, DAILY_METRIC_CAPS.workoutCount);
    const vo2Max =
      acc.vo2Values.length > 0
        ? clamp(
            Math.round((acc.vo2Values.reduce((s, v) => s + v, 0) / acc.vo2Values.length) * 10) / 10,
            10,
            100,
          )
        : undefined;
    const restingHr =
      acc.restingHrValues.length > 0
        ? clamp(
            Math.round(acc.restingHrValues.reduce((s, v) => s + v, 0) / acc.restingHrValues.length),
            25,
            220,
          )
        : undefined;

    if (
      steps === 0 &&
      sleepMinutes === 0 &&
      zone2Minutes === 0 &&
      activeMinutes === 0 &&
      workoutCount === 0 &&
      vo2Max === undefined &&
      restingHr === undefined
    ) {
      omittedEmptyDays += 1;
      continue;
    }

    days.push({
      localDate,
      steps,
      sleepMinutes,
      zone2Minutes,
      activeMinutes,
      workoutCount,
      ...(vo2Max !== undefined ? { vo2Max } : {}),
      ...(restingHr !== undefined ? { restingHr } : {}),
    });
  }

  const emittedWorkouts =
    fromLocalDate === undefined
      ? keptWorkouts
      : keptWorkouts.filter((w) => w.localDate >= fromLocalDate);
  const workouts: NativeHealthWorkoutPayload[] = emittedWorkouts.map((w) => {
    const derivedMin = Math.round(w.derivedZone2Sec / 60);
    const zone2Minutes = w.hasHrSamples
      ? clamp(derivedMin, 0, Math.min(1440, Math.ceil(w.durationSec / 60)))
      : w.explicitZone2Minutes;
    return {
      externalId: w.externalId,
      type: w.type,
      startedAt: new Date(w.startMs).toISOString(),
      durationSec: w.durationSec,
      ...(zone2Minutes !== undefined ? { zone2Minutes } : {}),
      ...(w.activeKcal !== undefined ? { activeKcal: w.activeKcal } : {}),
      ...(w.avgHr !== undefined ? { avgHr: w.avgHr } : {}),
    };
  });

  const batches = chunkNativeBatches(
    options.source,
    days,
    workouts,
    workoutDatesByExternalId,
    timeZone,
    dayResetHour,
    maxDaysPerBatch,
    maxWorkoutsPerBatch,
  );

  return {
    source: options.source,
    days,
    workouts,
    batches,
    skippedManualCount,
    omittedEmptyDays,
    collapsedWorkoutCount,
  };
}
