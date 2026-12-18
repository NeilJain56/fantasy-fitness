import {
  getLocalDateInTimeZone,
  isValidLocalDate,
  localDateTimeToUtcIso,
} from "@fantasy-fitness/scoring-engine";
import { ConnectorValidationError } from "./errors.js";

const MAX_IMPORT_DAYS_TOTAL = 90;
const MAX_IMPORT_WORKOUTS_TOTAL = 1000;
const BATCH_DAY_LIMIT = 14;
const BATCH_WORKOUT_LIMIT = 100;
const WORKOUT_BONUS_MIN_SECONDS = 1200;

const FORGED_SCORE_KEYS = new Set([
  "points",
  "fantasypoints",
  "score",
  "totalpoints",
  "allypoints",
  "owntotalpoints",
  "provenance",
  "userid",
  "idempotencykey",
]);

const PROTOTYPE_POLLUTION_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const HEALTH_AUTO_EXPORT_DATE_REGEX =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s*(Z|[+-]\d{2}:?\d{2})?)?$/;

export interface ParsedHealthDay {
  localDate: string;
  steps: number;
  sleepMinutes: number;
  zone2Minutes: number;
  activeMinutes: number;
  workoutCount: number;
  vo2Max?: number | undefined;
  restingHr?: number | undefined;
  workoutMinutes?: number | undefined;
}

export interface ParsedHealthWorkout {
  externalId: string;
  type: string;
  startedAt: string;
  durationSec: number;
  zone2Minutes?: number | undefined;
  activeKcal?: number | undefined;
  avgHr?: number | undefined;
}

export interface ParsedHealthImportBatch {
  source: "manual";
  days: Array<{
    localDate: string;
    steps: number;
    sleepMinutes: number;
    zone2Minutes: number;
    activeMinutes: number;
    workoutCount: number;
    vo2Max?: number | undefined;
    restingHr?: number | undefined;
  }>;
  workouts?: ParsedHealthWorkout[] | undefined;
}

export interface ParsedHealthImportResult {
  format: "csv" | "health_auto_export" | "json";
  days: ParsedHealthDay[];
  workouts: ParsedHealthWorkout[];
  warnings: string[];
  batches: ParsedHealthImportBatch[];
}

type RecognizedMetricField =
  "steps" | "sleepMinutes" | "activeMinutes" | "zone2Minutes" | "vo2Max" | "restingHr";

interface LocalizedWorkoutEntry {
  workout: ParsedHealthWorkout;
  localDate: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertCleanRecordKeys(obj: Record<string, unknown>, path: string): void {
  for (const key of Object.keys(obj)) {
    if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        `Disallowed property "${key}" at ${path}.`,
        `${path}.${key}`,
      );
    }
    if (FORGED_SCORE_KEYS.has(key.trim().toLowerCase())) {
      throw new ConnectorValidationError(
        "FORGED_SCORE_FIELD",
        `Client payloads cannot supply server-authoritative field "${key}".`,
        `${path}.${key}`,
      );
    }
  }
}

function fnv64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i * 31) & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function clampOrThrowFinite(
  value: unknown,
  field: string,
  min: number,
  max: number,
  integerOnly = false,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      `${field} must be a finite number.`,
      field,
    );
  }
  if (integerOnly && !Number.isInteger(value)) {
    throw new ConnectorValidationError("OUT_OF_RANGE", `${field} must be an integer.`, field);
  }
  if (value < min || value > max) {
    throw new ConnectorValidationError(
      "OUT_OF_RANGE",
      `${field} must be between ${min} and ${max}, received ${value}.`,
      field,
    );
  }
  return value;
}

function normalizeOffsetToken(rawOffset: string | undefined): string {
  if (!rawOffset) return "Z";
  if (rawOffset === "Z") return "Z";
  if (/^[+-]\d{2}:\d{2}$/.test(rawOffset)) return rawOffset;
  if (/^[+-]\d{4}$/.test(rawOffset)) {
    return `${rawOffset.slice(0, 3)}:${rawOffset.slice(3)}`;
  }
  return "Z";
}

function parseHealthDateAndTimestamp(
  rawValue: unknown,
  defaultTimeZone: string,
  fieldPath: string,
): { localDate: string; utcIso: string | null } {
  if (typeof rawValue !== "string") {
    throw new ConnectorValidationError(
      "INVALID_DATE",
      `${fieldPath} must be a valid date string.`,
      fieldPath,
    );
  }
  const trimmed = rawValue.trim();
  const match = HEALTH_AUTO_EXPORT_DATE_REGEX.exec(trimmed);
  if (!match) {
    throw new ConnectorValidationError(
      "INVALID_DATE",
      `${fieldPath} has invalid date format "${trimmed}".`,
      fieldPath,
    );
  }
  const datePart = match[1] ?? "";
  if (!isValidLocalDate(datePart)) {
    throw new ConnectorValidationError(
      "INVALID_DATE",
      `${fieldPath} is not a valid calendar date "${datePart}".`,
      fieldPath,
    );
  }
  const timePart = match[2];
  const offsetPart = match[3];
  if (!timePart) {
    return { localDate: datePart, utcIso: null };
  }
  const normalizedOffset = normalizeOffsetToken(offsetPart);
  const isoCandidate = `${datePart}T${timePart}${normalizedOffset}`;
  const parsedMs = Date.parse(isoCandidate);
  if (!Number.isFinite(parsedMs)) {
    throw new ConnectorValidationError(
      "INVALID_TIMESTAMP",
      `${fieldPath} timestamp could not be parsed.`,
      fieldPath,
    );
  }
  const utcIso = new Date(parsedMs).toISOString();
  const localDate =
    normalizedOffset === "Z" && offsetPart === "Z"
      ? getLocalDateInTimeZone(utcIso, defaultTimeZone)
      : datePart;
  return { localDate, utcIso };
}

function resolveMetricField(rawName: string): RecognizedMetricField | null {
  const normalizedName = rawName
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (normalizedName === "step_count" || normalizedName === "steps") {
    return "steps";
  }
  if (
    normalizedName === "sleep_analysis" ||
    normalizedName === "sleep" ||
    normalizedName === "sleep_minutes"
  ) {
    return "sleepMinutes";
  }
  if (
    normalizedName === "apple_exercise_time" ||
    normalizedName === "exercise_time" ||
    normalizedName === "exercise_minutes" ||
    normalizedName === "active_minutes"
  ) {
    return "activeMinutes";
  }
  if (
    normalizedName === "zone_2_minutes" ||
    normalizedName === "zone2_minutes" ||
    normalizedName === "zone2"
  ) {
    return "zone2Minutes";
  }
  if (normalizedName === "vo2_max" || normalizedName === "vo2max") {
    return "vo2Max";
  }
  if (normalizedName === "resting_heart_rate" || normalizedName === "resting_hr") {
    return "restingHr";
  }
  return null;
}

function extractNumericSampleValue(
  sample: Record<string, unknown>,
  isSleep: boolean,
  unitsRaw: string | undefined,
  fieldPath: string,
): number | null {
  const units = (unitsRaw ?? "").trim().toLowerCase();
  const candidate = isSleep
    ? (sample.totalSleep ?? sample.asleep ?? sample.qty ?? sample.value)
    : (sample.qty ?? sample.avg ?? sample.value);
  if (candidate === undefined || candidate === null) {
    return null;
  }
  if (typeof candidate !== "number" || !Number.isFinite(candidate) || candidate < 0) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      `${fieldPath} numeric measurement must be non-negative.`,
      fieldPath,
    );
  }
  if (!isSleep) {
    return candidate;
  }
  if (units.includes("hr") || units.includes("hour")) {
    return candidate * 60;
  }
  if ((units === "s" || units.includes("sec")) && !units.includes("min")) {
    return candidate / 60;
  }
  return candidate;
}

function extractWorkoutQuantity(
  rawField: unknown,
  fieldPath: string,
  expectedUnitKind: "energy" | "hr" | "duration",
): number | undefined {
  if (rawField === undefined || rawField === null) {
    return undefined;
  }
  if (typeof rawField === "number") {
    return Number.isFinite(rawField) ? rawField : undefined;
  }
  if (isPlainRecord(rawField)) {
    assertCleanRecordKeys(rawField, fieldPath);
    const qty = rawField.qty ?? rawField.avg ?? rawField.value;
    if (typeof qty !== "number" || !Number.isFinite(qty)) {
      return undefined;
    }
    const units = typeof rawField.units === "string" ? rawField.units.trim().toLowerCase() : "";
    if (expectedUnitKind === "duration") {
      if (units.includes("hr") || units.includes("hour")) return qty * 3600;
      if (units.includes("min")) return qty * 60;
    }
    if (expectedUnitKind === "energy" && units.includes("kj")) {
      return qty / 4.184;
    }
    return qty;
  }
  return undefined;
}

export function isHealthAutoExportPayload(rawPayload: unknown): boolean {
  if (!isPlainRecord(rawPayload)) {
    return false;
  }
  if (isPlainRecord(rawPayload.data)) {
    return Array.isArray(rawPayload.data.metrics) || Array.isArray(rawPayload.data.workouts);
  }
  return Array.isArray(rawPayload.metrics);
}

function parseHealthAutoExportInternal(
  rawPayload: unknown,
  defaultTimeZone = "UTC",
  limits: { maxDays?: number; maxWorkouts?: number } = {},
): {
  days: ParsedHealthDay[];
  workouts: ParsedHealthWorkout[];
  localizedWorkouts: LocalizedWorkoutEntry[];
} {
  const maxDays = limits.maxDays ?? BATCH_DAY_LIMIT;
  const maxWorkouts = limits.maxWorkouts ?? BATCH_WORKOUT_LIMIT;

  if (!isPlainRecord(rawPayload)) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      "Health Auto Export payload must be a JSON object.",
    );
  }
  assertCleanRecordKeys(rawPayload, "payload");

  let dataRoot: Record<string, unknown> = rawPayload;
  if (rawPayload.data !== undefined) {
    if (!isPlainRecord(rawPayload.data)) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        "payload.data must be a JSON object.",
        "data",
      );
    }
    assertCleanRecordKeys(rawPayload.data, "data");
    dataRoot = rawPayload.data;
  }

  const metricsRaw = dataRoot.metrics ?? [];
  const workoutsRaw = dataRoot.workouts ?? [];
  if (!Array.isArray(metricsRaw)) {
    throw new ConnectorValidationError("INVALID_PAYLOAD", "metrics must be an array.", "metrics");
  }
  if (!Array.isArray(workoutsRaw)) {
    throw new ConnectorValidationError("INVALID_PAYLOAD", "workouts must be an array.", "workouts");
  }

  const dayMap = new Map<string, ParsedHealthDay>();
  const getOrCreateDay = (localDate: string): ParsedHealthDay => {
    let entry = dayMap.get(localDate);
    if (!entry) {
      entry = {
        localDate,
        steps: 0,
        sleepMinutes: 0,
        zone2Minutes: 0,
        activeMinutes: 0,
        workoutCount: 0,
      };
      dayMap.set(localDate, entry);
    }
    return entry;
  };

  for (let mIdx = 0; mIdx < metricsRaw.length; mIdx++) {
    const metric = metricsRaw[mIdx];
    const mPath = `metrics[${mIdx}]`;
    if (!isPlainRecord(metric)) {
      throw new ConnectorValidationError("INVALID_PAYLOAD", `${mPath} must be an object.`, mPath);
    }
    assertCleanRecordKeys(metric, mPath);

    const targetField = resolveMetricField(typeof metric.name === "string" ? metric.name : "");
    const units = typeof metric.units === "string" ? metric.units : undefined;
    const samples = metric.data ?? [];
    if (!Array.isArray(samples)) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        `${mPath}.data must be an array.`,
        `${mPath}.data`,
      );
    }

    const isSleepMetric = targetField === "sleepMinutes";

    for (let sIdx = 0; sIdx < samples.length; sIdx++) {
      const sample = samples[sIdx];
      const sPath = `${mPath}.data[${sIdx}]`;
      if (!isPlainRecord(sample)) {
        throw new ConnectorValidationError("INVALID_PAYLOAD", `${sPath} must be an object.`, sPath);
      }
      assertCleanRecordKeys(sample, sPath);

      if (targetField === null) {
        continue;
      }

      const dateInput = sample.date ?? sample.startDate ?? sample.sleepEnd ?? sample.localDate;
      if (dateInput === undefined) {
        continue;
      }
      const { localDate } = parseHealthDateAndTimestamp(
        dateInput,
        defaultTimeZone,
        `${sPath}.date`,
      );
      const value = extractNumericSampleValue(sample, isSleepMetric, units, sPath);
      if (value === null) {
        continue;
      }

      const day = getOrCreateDay(localDate);
      if (targetField === "steps") {
        day.steps += value;
      } else if (targetField === "sleepMinutes") {
        day.sleepMinutes += value;
      } else if (targetField === "activeMinutes") {
        day.activeMinutes += value;
      } else if (targetField === "zone2Minutes") {
        day.zone2Minutes += value;
      } else if (targetField === "vo2Max") {
        day.vo2Max = value;
      } else if (targetField === "restingHr") {
        day.restingHr = value;
      }
    }
  }

  if (workoutsRaw.length > maxWorkouts) {
    throw new ConnectorValidationError(
      "OUT_OF_RANGE",
      `workouts cannot exceed ${maxWorkouts} events per payload.`,
      "workouts",
    );
  }

  const localizedWorkouts: LocalizedWorkoutEntry[] = [];
  const seenWorkoutIds = new Set<string>();

  for (let wIdx = 0; wIdx < workoutsRaw.length; wIdx++) {
    const w = workoutsRaw[wIdx];
    const wPath = `workouts[${wIdx}]`;
    if (!isPlainRecord(w)) {
      throw new ConnectorValidationError("INVALID_WORKOUT", `${wPath} must be an object.`, wPath);
    }
    assertCleanRecordKeys(w, wPath);

    const rawType = w.name ?? w.type;
    if (typeof rawType !== "string" || rawType.trim().length === 0 || rawType.includes("\0")) {
      throw new ConnectorValidationError(
        "INVALID_WORKOUT",
        `${wPath}.name must be a non-empty string.`,
        `${wPath}.name`,
      );
    }
    const type = rawType.trim().slice(0, 64);

    const startInput = w.start ?? w.startDate ?? w.startedAt;
    const { localDate, utcIso } = parseHealthDateAndTimestamp(
      startInput,
      defaultTimeZone,
      `${wPath}.start`,
    );
    if (!utcIso) {
      throw new ConnectorValidationError(
        "INVALID_TIMESTAMP",
        `${wPath}.start must include a time and timezone offset.`,
        `${wPath}.start`,
      );
    }

    let durationSec = extractWorkoutQuantity(
      w.durationSec ?? w.duration,
      `${wPath}.duration`,
      "duration",
    );
    if (durationSec === undefined && (w.end !== undefined || w.endDate !== undefined)) {
      const endParsed = parseHealthDateAndTimestamp(
        w.end ?? w.endDate,
        defaultTimeZone,
        `${wPath}.end`,
      );
      if (endParsed.utcIso) {
        durationSec = Math.round((Date.parse(endParsed.utcIso) - Date.parse(utcIso)) / 1000);
      }
    }
    const validDuration = clampOrThrowFinite(durationSec, `${wPath}.durationSec`, 1, 86_400);

    const activeKcal = extractWorkoutQuantity(
      w.activeEnergyBurned ?? w.activeKcal,
      `${wPath}.activeEnergyBurned`,
      "energy",
    );
    const avgHr = extractWorkoutQuantity(w.avgHeartRate ?? w.avgHr, `${wPath}.avgHeartRate`, "hr");
    const zone2Raw = w.zone2Minutes ?? w.zone_2_minutes;
    const zone2Minutes =
      typeof zone2Raw === "number"
        ? clampOrThrowFinite(zone2Raw, `${wPath}.zone2Minutes`, 0, 1440)
        : undefined;

    const rawExternalId =
      typeof w.id === "string" && w.id.trim().length > 0
        ? w.id.trim()
        : typeof w.externalId === "string" && w.externalId.trim().length > 0
          ? w.externalId.trim()
          : `hae-${fnv64Hex(`${type}\0${utcIso}\0${validDuration}`)}`;
    const externalId = rawExternalId.slice(0, 256);

    if (!seenWorkoutIds.has(externalId)) {
      seenWorkoutIds.add(externalId);
      localizedWorkouts.push({
        localDate,
        workout: {
          externalId,
          type,
          startedAt: utcIso,
          durationSec: Math.round(validDuration),
          ...(zone2Minutes !== undefined ? { zone2Minutes: Math.round(zone2Minutes) } : {}),
          ...(activeKcal !== undefined ? { activeKcal: Math.round(activeKcal * 10) / 10 } : {}),
          ...(avgHr !== undefined ? { avgHr: Math.round(avgHr * 10) / 10 } : {}),
        },
      });

      const day = dayMap.get(localDate);
      if (day && validDuration >= WORKOUT_BONUS_MIN_SECONDS) {
        day.workoutCount += 1;
      }
    }
  }

  const days = [...dayMap.values()]
    .map((day) => {
      const steps = clampOrThrowFinite(Math.round(day.steps), "steps", 0, 250_000);
      const sleepMinutes = clampOrThrowFinite(
        Math.round(day.sleepMinutes),
        "sleepMinutes",
        0,
        1440,
      );
      const zone2Minutes = clampOrThrowFinite(
        Math.round(day.zone2Minutes),
        "zone2Minutes",
        0,
        1440,
      );
      const activeMinutes = clampOrThrowFinite(
        Math.round(day.activeMinutes),
        "activeMinutes",
        0,
        1440,
      );
      const workoutCount = clampOrThrowFinite(day.workoutCount, "workoutCount", 0, 50, true);
      const vo2Max =
        day.vo2Max !== undefined ? clampOrThrowFinite(day.vo2Max, "vo2Max", 10, 100) : undefined;
      const restingHr =
        day.restingHr !== undefined
          ? clampOrThrowFinite(day.restingHr, "restingHr", 25, 220)
          : undefined;
      return {
        localDate: day.localDate,
        steps,
        sleepMinutes,
        zone2Minutes,
        activeMinutes,
        workoutCount,
        ...(vo2Max !== undefined ? { vo2Max: Math.round(vo2Max * 10) / 10 } : {}),
        ...(restingHr !== undefined ? { restingHr: Math.round(restingHr) } : {}),
      };
    })
    .sort((a, b) => a.localDate.localeCompare(b.localDate));

  if (days.length > maxDays) {
    throw new ConnectorValidationError(
      "OUT_OF_RANGE",
      `Health Auto Export payload spans ${days.length} days, exceeding limit of ${maxDays} days per call.`,
      "days",
    );
  }
  if (days.length === 0 && localizedWorkouts.length === 0) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      "Health Auto Export payload contained no recognized metrics or workouts.",
    );
  }

  return {
    days,
    workouts: localizedWorkouts.map((entry) => entry.workout),
    localizedWorkouts,
  };
}

export function parseHealthAutoExportToDailyPayload(
  rawPayload: unknown,
  defaultTimeZone = "UTC",
  limits: { maxDays?: number; maxWorkouts?: number } = {},
): { days: ParsedHealthDay[]; workouts: ParsedHealthWorkout[] } {
  const parsed = parseHealthAutoExportInternal(rawPayload, defaultTimeZone, limits);
  return {
    days: parsed.days,
    workouts: parsed.workouts,
  };
}

function parseCsvRows(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

function normalizeCsvHeader(rawHeader: string): string {
  return rawHeader
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const CSV_MONTH_INDEX: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

function normalizeCsvDate(raw: string, defaultTimeZone = "UTC"): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoOffsetMatch =
    /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})$/.exec(trimmed);
  if (isoOffsetMatch?.[1] && isValidLocalDate(isoOffsetMatch[1])) {
    const offset = normalizeOffsetToken(isoOffsetMatch[2]);
    const ms = Date.parse(`${isoOffsetMatch[1]}T${trimmed.slice(11, 19)}${offset}`);
    if (Number.isFinite(ms)) {
      return getLocalDateInTimeZone(new Date(ms).toISOString(), defaultTimeZone);
    }
  }

  const isoMatch = /^(\d{4}-\d{2}-\d{2})(?:$|[T ]\d{2}:\d{2})/.exec(trimmed);
  if (isoMatch?.[1] && isValidLocalDate(isoMatch[1])) {
    return isoMatch[1];
  }

  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:$|[ ,T]+\d{1,2}:\d{2})/.exec(trimmed);
  if (slashMatch) {
    const month = (slashMatch[1] ?? "").padStart(2, "0");
    const day = (slashMatch[2] ?? "").padStart(2, "0");
    const year = slashMatch[3] ?? "";
    const candidate = `${year}-${month}-${day}`;
    return isValidLocalDate(candidate) ? candidate : null;
  }

  const namedMonthMatch = /^([a-zA-Z]+)\.?\s+(\d{1,2}),?\s+(\d{4})(?:$|[ ,]+\d{1,2}:\d{2})/.exec(
    trimmed,
  );
  if (namedMonthMatch) {
    const monthKey = (namedMonthMatch[1] ?? "").toLowerCase();
    const month = Object.hasOwn(CSV_MONTH_INDEX, monthKey) ? CSV_MONTH_INDEX[monthKey] : undefined;
    if (month) {
      const day = (namedMonthMatch[2] ?? "").padStart(2, "0");
      const year = namedMonthMatch[3] ?? "";
      const candidate = `${year}-${month}-${day}`;
      return isValidLocalDate(candidate) ? candidate : null;
    }
  }

  return null;
}

const CSV_MISSING_TOKENS = new Set(["-", "--", "---", "—", "n/a", "na", "null"]);
const MAX_IMPORT_BYTES = 5_000_000;

function parseOptionalNumberCell(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/,/g, "");
  if (!trimmed || CSV_MISSING_TOKENS.has(trimmed.toLowerCase())) return undefined;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : Number.NaN;
}

function parseCsvDurationCell(
  raw: string | undefined,
  opts: { inSeconds?: boolean; clockMode?: "hms" | "sleep" } = {},
): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || CSV_MISSING_TOKENS.has(trimmed.toLowerCase())) return undefined;

  const hmWords = /^(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:ins?|inutes?)?)?$/i.exec(trimmed);
  if (hmWords && (hmWords[1] !== undefined || hmWords[2] !== undefined)) {
    const hrs = Number(hmWords[1] ?? 0);
    const mins = Number(hmWords[2] ?? 0);
    return hrs * 60 + mins;
  }

  const threePart = /^(\d{1,2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(trimmed);
  if (threePart) {
    const hrs = Number(threePart[1]);
    const mins = Number(threePart[2]);
    const secs = Number(threePart[3]);
    if (mins < 60 && secs < 60) {
      return hrs * 60 + mins + secs / 60;
    }
    return Number.NaN;
  }

  const twoPart = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (twoPart) {
    const first = Number(twoPart[1]);
    const second = Number(twoPart[2]);
    if (second >= 60) return Number.NaN;
    if (opts.clockMode === "sleep") {
      return first * 60 + second;
    }
    return first + second / 60;
  }

  const num = parseOptionalNumberCell(trimmed);
  if (num === undefined || Number.isNaN(num)) return num;
  return opts.inSeconds ? num / 60 : num;
}

function chunkIntoManualBatches(
  days: ParsedHealthDay[],
  localizedWorkouts: LocalizedWorkoutEntry[],
): ParsedHealthImportBatch[] {
  const batches: ParsedHealthImportBatch[] = [];
  const usedWorkoutIndices = new Set<number>();

  for (let i = 0; i < days.length; i += BATCH_DAY_LIMIT) {
    const sliceDays = days.slice(i, i + BATCH_DAY_LIMIT);
    const dateSet = new Set(sliceDays.map((d) => d.localDate));
    const sliceWorkouts: ParsedHealthWorkout[] = [];

    for (let wIdx = 0; wIdx < localizedWorkouts.length; wIdx++) {
      const item = localizedWorkouts[wIdx];
      if (item && dateSet.has(item.localDate)) {
        sliceWorkouts.push(item.workout);
        usedWorkoutIndices.add(wIdx);
      }
    }

    const firstWorkoutChunk = sliceWorkouts.slice(0, BATCH_WORKOUT_LIMIT);
    batches.push({
      source: "manual",
      days: sliceDays.map((d) => ({
        localDate: d.localDate,
        steps: d.steps,
        sleepMinutes: d.sleepMinutes,
        zone2Minutes: d.zone2Minutes,
        activeMinutes: d.activeMinutes,
        workoutCount: d.workoutCount,
        ...(d.vo2Max !== undefined ? { vo2Max: d.vo2Max } : {}),
        ...(d.restingHr !== undefined ? { restingHr: d.restingHr } : {}),
      })),
      ...(firstWorkoutChunk.length > 0 ? { workouts: firstWorkoutChunk } : {}),
    });

    for (let j = BATCH_WORKOUT_LIMIT; j < sliceWorkouts.length; j += BATCH_WORKOUT_LIMIT) {
      batches.push({
        source: "manual",
        days: [],
        workouts: sliceWorkouts.slice(j, j + BATCH_WORKOUT_LIMIT),
      });
    }
  }

  const remainingWorkouts: ParsedHealthWorkout[] = [];
  for (let wIdx = 0; wIdx < localizedWorkouts.length; wIdx++) {
    if (!usedWorkoutIndices.has(wIdx)) {
      const item = localizedWorkouts[wIdx];
      if (item) {
        remainingWorkouts.push(item.workout);
      }
    }
  }
  for (let i = 0; i < remainingWorkouts.length; i += BATCH_WORKOUT_LIMIT) {
    batches.push({
      source: "manual",
      days: [],
      workouts: remainingWorkouts.slice(i, i + BATCH_WORKOUT_LIMIT),
    });
  }

  return batches;
}

export function parseHealthImportText(
  rawText: string,
  options?: { fileName?: string; defaultTimeZone?: string },
): ParsedHealthImportResult {
  if (rawText.length > MAX_IMPORT_BYTES) {
    throw new ConnectorValidationError(
      "OUT_OF_RANGE",
      `Import text exceeds maximum ${MAX_IMPORT_BYTES}-byte limit.`,
    );
  }
  const trimmed = rawText.replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    throw new ConnectorValidationError("INVALID_PAYLOAD", "Import file is empty.");
  }
  const defaultTimeZone = options?.defaultTimeZone ?? "UTC";
  const fileName = (options?.fileName ?? "").trim().toLowerCase();
  const isJson = fileName.endsWith(".json") || trimmed.startsWith("{") || trimmed.startsWith("[");

  if (isJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new ConnectorValidationError("INVALID_PAYLOAD", "Selected JSON file is invalid.");
    }

    if (isHealthAutoExportPayload(parsed)) {
      const hae = parseHealthAutoExportInternal(parsed, defaultTimeZone, {
        maxDays: MAX_IMPORT_DAYS_TOTAL,
        maxWorkouts: MAX_IMPORT_WORKOUTS_TOTAL,
      });
      return {
        format: "health_auto_export",
        days: hae.days,
        workouts: hae.workouts,
        warnings: [],
        batches: chunkIntoManualBatches(hae.days, hae.localizedWorkouts),
      };
    }

    let rawDaysList: unknown[];
    if (Array.isArray(parsed)) {
      rawDaysList = parsed;
    } else if (isPlainRecord(parsed)) {
      assertCleanRecordKeys(parsed, "import");
      if (Array.isArray(parsed.days)) {
        rawDaysList = parsed.days;
      } else if (parsed.localDate !== undefined) {
        rawDaysList = [parsed];
      } else {
        throw new ConnectorValidationError(
          "INVALID_PAYLOAD",
          "JSON file must be a day object, { days: [...] }, array of days, or Health Auto Export JSON.",
        );
      }
    } else {
      throw new ConnectorValidationError("INVALID_PAYLOAD", "Unsupported JSON root value.");
    }

    if (rawDaysList.length > MAX_IMPORT_DAYS_TOTAL) {
      throw new ConnectorValidationError(
        "OUT_OF_RANGE",
        `Import contains ${rawDaysList.length} days, exceeding the ${MAX_IMPORT_DAYS_TOTAL}-day limit.`,
      );
    }

    const deduped = new Map<string, ParsedHealthDay>();
    const warnings: string[] = [];
    for (let i = 0; i < rawDaysList.length; i++) {
      const item = rawDaysList[i];
      if (!isPlainRecord(item)) {
        warnings.push(`Entry ${i + 1}: skipped non-object record.`);
        continue;
      }
      assertCleanRecordKeys(item, `days[${i}]`);
      if (typeof item.localDate !== "string" || !isValidLocalDate(item.localDate)) {
        warnings.push(`Entry ${i + 1}: skipped invalid localDate.`);
        continue;
      }
      const steps = clampOrThrowFinite(item.steps ?? 0, `days[${i}].steps`, 0, 250_000);
      const sleepMinutes = clampOrThrowFinite(
        item.sleepMinutes ?? 0,
        `days[${i}].sleepMinutes`,
        0,
        1440,
      );
      const zone2Minutes = clampOrThrowFinite(
        item.zone2Minutes ?? 0,
        `days[${i}].zone2Minutes`,
        0,
        1440,
      );
      const activeMinutes = clampOrThrowFinite(
        item.activeMinutes ?? 0,
        `days[${i}].activeMinutes`,
        0,
        1440,
      );
      const workoutCount = clampOrThrowFinite(
        item.workoutCount ?? 0,
        `days[${i}].workoutCount`,
        0,
        50,
        true,
      );
      const vo2Max =
        item.vo2Max !== undefined
          ? clampOrThrowFinite(item.vo2Max, `days[${i}].vo2Max`, 10, 100)
          : undefined;
      const restingHr =
        item.restingHr !== undefined
          ? clampOrThrowFinite(item.restingHr, `days[${i}].restingHr`, 25, 220)
          : undefined;

      deduped.set(item.localDate, {
        localDate: item.localDate,
        steps,
        sleepMinutes,
        zone2Minutes,
        activeMinutes,
        workoutCount,
        ...(vo2Max !== undefined ? { vo2Max } : {}),
        ...(restingHr !== undefined ? { restingHr } : {}),
      });
    }

    const days = [...deduped.values()].sort((a, b) => a.localDate.localeCompare(b.localDate));
    if (days.length === 0) {
      throw new ConnectorValidationError(
        "INVALID_PAYLOAD",
        "No valid metric days found in JSON file.",
      );
    }
    return {
      format: "json",
      days,
      workouts: [],
      warnings,
      batches: chunkIntoManualBatches(days, []),
    };
  }

  const rows = parseCsvRows(trimmed);
  if (rows.length < 2) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      "CSV file must contain a header row and at least one data row.",
    );
  }

  const headerRow = rows[0] ?? [];
  const headers = headerRow.map(normalizeCsvHeader);
  const colIndex = (aliases: string[]): number => {
    for (const alias of aliases) {
      const idx = headers.indexOf(alias);
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const dateCol = colIndex([
    "local_date",
    "localdate",
    "date",
    "day",
    "activity_date",
    "workout_start_time",
    "cycle_start_time",
    "start_time",
    "wake_onset",
    "timestamp",
  ]);
  if (dateCol === -1) {
    throw new ConnectorValidationError(
      "INVALID_DATE",
      "CSV header must include a date column (date, localDate, Activity Date, or Start Time).",
    );
  }

  const stepsCol = colIndex([
    "steps",
    "step_count",
    "step_count_count",
    "steps_count",
    "total_steps",
    "actual_steps",
  ]);
  const sleepMinCol = colIndex([
    "sleep_minutes",
    "sleep_min",
    "sleep_mins",
    "sleep_duration_min",
    "sleep_analysis_min",
    "sleep_analysis_mins",
    "asleep_duration_min",
    "minutes_asleep",
    "time_asleep_minutes",
  ]);
  const sleepHrCol = colIndex([
    "sleep_hours",
    "sleep_hrs",
    "sleep_hr",
    "sleep_analysis_hr",
    "sleep_duration_hr",
    "hours_of_sleep",
  ]);
  const sleepAutoCol = colIndex(["sleep", "sleep_analysis", "sleep_duration"]);
  const zone2Col = colIndex([
    "zone2_minutes",
    "zone_2_minutes",
    "zone2_min",
    "zone_2_min",
    "zone2",
    "zone_2_minutes_min",
    "minutes_in_fat_burn_zone",
    "fat_burn_minutes",
    "aerobic_zone_minutes",
  ]);
  const activeCol = colIndex([
    "active_minutes",
    "active_min",
    "active_minutes_min",
    "exercise_minutes",
    "exercise_minutes_min",
    "apple_exercise_time",
    "apple_exercise_time_min",
    "active_zone_minutes",
    "minutes_very_active",
  ]);
  const fairlyActiveCol = colIndex(["minutes_fairly_active"]);
  const workoutMinCol = colIndex([
    "workout_minutes",
    "workout_min",
    "workout_minutes_min",
    "duration_min",
    "duration_minutes",
    "duration",
  ]);
  const workoutSecCol = colIndex(["moving_time", "duration_sec", "duration_s", "moving_time_s"]);
  const elapsedTimeCol = colIndex(["elapsed_time", "elapsed_time_s"]);
  const garminTimeCol = colIndex(["time"]);
  const workoutCountCol = colIndex(["workout_count", "workouts"]);
  const activityIdCol = colIndex(["activity_id", "workout_id"]);
  const activityTypeCol = colIndex(["activity_type", "sport", "workout_type", "type"]);
  const activityNameCol = colIndex(["activity_name", "title", "workout_name"]);
  const hrZone2PctCol = colIndex(["hr_zone_2", "hr_zone_2_percent", "zone_2"]);
  const avgHrCol = colIndex([
    "avg_hr",
    "avg_hr_bpm",
    "average_heart_rate",
    "average_heart_rate_bpm",
    "average_hr",
    "average_hr_bpm",
    "avg_heart_rate",
  ]);
  const kcalCol = colIndex(["calories", "energy_burned_cal", "active_calories"]);
  const vo2Col = colIndex(["vo2_max", "vo2max", "vo2", "vo2_max_ml_kg_min"]);
  const rhrCol = colIndex([
    "resting_hr",
    "resting_hr_bpm",
    "resting_heart_rate",
    "resting_heart_rate_bpm",
    "rhr",
    "rhr_bpm",
  ]);

  const isActivityLog =
    activityIdCol !== -1 ||
    activityTypeCol !== -1 ||
    activityNameCol !== -1 ||
    workoutSecCol !== -1 ||
    elapsedTimeCol !== -1 ||
    garminTimeCol !== -1;

  const warnings: string[] = [];
  const dayMap = new Map<string, ParsedHealthDay>();
  const workoutByDate = new Map<string, LocalizedWorkoutEntry>();
  const activityWorkouts: LocalizedWorkoutEntry[] = [];
  const seenActivityKeys = new Set<string>();

  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx] ?? [];
    const localDate = normalizeCsvDate(row[dateCol] ?? "", defaultTimeZone);
    if (!localDate) {
      warnings.push(`Row ${rIdx + 1}: skipped invalid or missing date.`);
      continue;
    }

    const stepsRaw = parseOptionalNumberCell(stepsCol !== -1 ? row[stepsCol] : undefined) ?? 0;
    const sleepMinRaw = parseOptionalNumberCell(sleepMinCol !== -1 ? row[sleepMinCol] : undefined);
    const sleepHrRaw = parseOptionalNumberCell(sleepHrCol !== -1 ? row[sleepHrCol] : undefined);
    const sleepAutoCell = sleepAutoCol !== -1 ? row[sleepAutoCol] : undefined;
    const sleepAutoPlain = parseOptionalNumberCell(sleepAutoCell);
    const sleepAutoFormatted =
      sleepAutoPlain === undefined || Number.isNaN(sleepAutoPlain)
        ? parseCsvDurationCell(sleepAutoCell, { clockMode: "sleep" })
        : sleepAutoPlain <= 24
          ? sleepAutoPlain * 60
          : sleepAutoPlain;

    const workoutMinFromMin = parseCsvDurationCell(
      workoutMinCol !== -1 ? row[workoutMinCol] : undefined,
      { clockMode: "hms" },
    );
    const workoutMinFromSec = parseCsvDurationCell(
      workoutSecCol !== -1 ? row[workoutSecCol] : undefined,
      { inSeconds: true, clockMode: "hms" },
    );
    const workoutMinFromElapsed = parseCsvDurationCell(
      elapsedTimeCol !== -1 ? row[elapsedTimeCol] : undefined,
      { inSeconds: true, clockMode: "hms" },
    );
    const workoutMinFromTime = parseCsvDurationCell(
      garminTimeCol !== -1 ? row[garminTimeCol] : undefined,
      { clockMode: "hms" },
    );
    const workoutMinRaw =
      workoutMinFromMin ?? workoutMinFromSec ?? workoutMinFromElapsed ?? workoutMinFromTime ?? 0;

    const zone2RawExplicit = parseOptionalNumberCell(zone2Col !== -1 ? row[zone2Col] : undefined);
    const hrZone2PctRaw = parseOptionalNumberCell(
      zone2Col === -1 && hrZone2PctCol !== -1 ? row[hrZone2PctCol] : undefined,
    );

    const primaryActiveRaw =
      parseOptionalNumberCell(activeCol !== -1 ? row[activeCol] : undefined) ?? 0;
    const fairlyActiveRaw =
      parseOptionalNumberCell(fairlyActiveCol !== -1 ? row[fairlyActiveCol] : undefined) ?? 0;
    const activeRaw =
      activeCol === -1 &&
      fairlyActiveCol === -1 &&
      !Number.isNaN(workoutMinRaw) &&
      workoutMinRaw > 0
        ? Math.min(1440, workoutMinRaw)
        : primaryActiveRaw + fairlyActiveRaw;

    const workoutCountRaw = parseOptionalNumberCell(
      workoutCountCol !== -1 ? row[workoutCountCol] : undefined,
    );
    const avgHrRaw = parseOptionalNumberCell(avgHrCol !== -1 ? row[avgHrCol] : undefined);
    const kcalRaw = parseOptionalNumberCell(kcalCol !== -1 ? row[kcalCol] : undefined);
    const vo2Raw = parseOptionalNumberCell(vo2Col !== -1 ? row[vo2Col] : undefined);
    const rhrRaw = parseOptionalNumberCell(rhrCol !== -1 ? row[rhrCol] : undefined);

    const sleepMinutes =
      sleepMinRaw !== undefined
        ? sleepMinRaw
        : sleepHrRaw !== undefined
          ? sleepHrRaw * 60
          : (sleepAutoFormatted ?? 0);

    if (
      Number.isNaN(stepsRaw) ||
      Number.isNaN(sleepMinutes) ||
      (zone2RawExplicit !== undefined && Number.isNaN(zone2RawExplicit)) ||
      (hrZone2PctRaw !== undefined && Number.isNaN(hrZone2PctRaw)) ||
      Number.isNaN(activeRaw) ||
      Number.isNaN(workoutMinRaw) ||
      (workoutCountRaw !== undefined && Number.isNaN(workoutCountRaw)) ||
      (avgHrRaw !== undefined && Number.isNaN(avgHrRaw)) ||
      (kcalRaw !== undefined && Number.isNaN(kcalRaw)) ||
      (vo2Raw !== undefined && Number.isNaN(vo2Raw)) ||
      (rhrRaw !== undefined && Number.isNaN(rhrRaw))
    ) {
      warnings.push(`Row ${rIdx + 1} (${localDate}): skipped non-numeric value.`);
      continue;
    }

    if (hrZone2PctRaw !== undefined && (hrZone2PctRaw < 0 || hrZone2PctRaw > 100)) {
      warnings.push(`Row ${rIdx + 1} (${localDate}): skipped out-of-range HR Zone 2 percentage.`);
      continue;
    }

    const zone2Raw =
      zone2RawExplicit !== undefined
        ? zone2RawExplicit
        : hrZone2PctRaw !== undefined && workoutMinRaw > 0
          ? Math.min(1440, (hrZone2PctRaw / 100) * workoutMinRaw)
          : 0;

    if (
      stepsRaw < 0 ||
      stepsRaw > 250_000 ||
      sleepMinutes < 0 ||
      sleepMinutes > 1440 ||
      zone2Raw < 0 ||
      zone2Raw > 1440 ||
      activeRaw < 0 ||
      activeRaw > 1440 ||
      workoutMinRaw < 0 ||
      workoutMinRaw > 1440 ||
      (avgHrRaw !== undefined && (avgHrRaw < 25 || avgHrRaw > 240)) ||
      (kcalRaw !== undefined && (kcalRaw < 0 || kcalRaw > 15_000)) ||
      (vo2Raw !== undefined && (vo2Raw < 10 || vo2Raw > 100)) ||
      (rhrRaw !== undefined && (rhrRaw < 25 || rhrRaw > 220))
    ) {
      warnings.push(`Row ${rIdx + 1} (${localDate}): skipped out-of-range value.`);
      continue;
    }

    if (!dayMap.has(localDate) && dayMap.size >= MAX_IMPORT_DAYS_TOTAL) {
      throw new ConnectorValidationError(
        "OUT_OF_RANGE",
        `CSV contains more than the ${MAX_IMPORT_DAYS_TOTAL}-day limit per upload.`,
      );
    }

    const workoutMinutesRounded = Math.round(workoutMinRaw);
    const derivedWorkoutCount =
      workoutCountRaw !== undefined
        ? Math.min(50, Math.max(0, Math.round(workoutCountRaw)))
        : workoutMinutesRounded >= 20
          ? 1
          : 0;

    const prevDay = dayMap.get(localDate);
    if (prevDay && isActivityLog) {
      const mergedWorkoutMinutes = Math.min(
        1440,
        (prevDay.workoutMinutes ?? 0) + workoutMinutesRounded,
      );
      dayMap.set(localDate, {
        localDate,
        steps: Math.max(prevDay.steps, Math.round(stepsRaw)),
        sleepMinutes: Math.max(prevDay.sleepMinutes, Math.round(sleepMinutes)),
        zone2Minutes: Math.min(1440, prevDay.zone2Minutes + Math.round(zone2Raw)),
        activeMinutes: Math.min(1440, prevDay.activeMinutes + Math.round(activeRaw)),
        workoutCount: Math.min(50, prevDay.workoutCount + derivedWorkoutCount),
        ...(vo2Raw !== undefined
          ? { vo2Max: Math.round(vo2Raw * 10) / 10 }
          : prevDay.vo2Max !== undefined
            ? { vo2Max: prevDay.vo2Max }
            : {}),
        ...(rhrRaw !== undefined
          ? { restingHr: Math.round(rhrRaw) }
          : prevDay.restingHr !== undefined
            ? { restingHr: prevDay.restingHr }
            : {}),
        ...(mergedWorkoutMinutes > 0 ? { workoutMinutes: mergedWorkoutMinutes } : {}),
      });
    } else {
      if (prevDay) {
        warnings.push(`Row ${rIdx + 1} (${localDate}): replaced duplicate date row.`);
      }
      dayMap.set(localDate, {
        localDate,
        steps: Math.round(stepsRaw),
        sleepMinutes: Math.round(sleepMinutes),
        zone2Minutes: Math.round(zone2Raw),
        activeMinutes: Math.round(activeRaw),
        workoutCount: derivedWorkoutCount,
        ...(vo2Raw !== undefined ? { vo2Max: Math.round(vo2Raw * 10) / 10 } : {}),
        ...(rhrRaw !== undefined ? { restingHr: Math.round(rhrRaw) } : {}),
        ...(workoutMinutesRounded > 0 ? { workoutMinutes: workoutMinutesRounded } : {}),
      });
    }

    if (isActivityLog) {
      if (workoutMinutesRounded > 0) {
        const rawExt = activityIdCol !== -1 ? (row[activityIdCol] ?? "").trim() : "";
        const externalId = (rawExt.length > 0 ? rawExt : `manual-${localDate}-${rIdx}`)
          .replace(/\0/g, "")
          .slice(0, 256);
        if (!seenActivityKeys.has(externalId)) {
          if (activityWorkouts.length >= MAX_IMPORT_WORKOUTS_TOTAL) {
            throw new ConnectorValidationError(
              "OUT_OF_RANGE",
              `CSV contains more than the ${MAX_IMPORT_WORKOUTS_TOTAL}-workout limit per upload.`,
            );
          }
          seenActivityKeys.add(externalId);
          const rawLabel =
            (activityNameCol !== -1 ? row[activityNameCol] : undefined)?.trim() ||
            (activityTypeCol !== -1 ? row[activityTypeCol] : undefined)?.trim() ||
            "Imported Activity";
          const type = rawLabel.replace(/\0/g, "").slice(0, 64) || "Imported Activity";
          const startedAt = localDateTimeToUtcIso(localDate, 12, 0, 0, defaultTimeZone);
          activityWorkouts.push({
            localDate,
            workout: {
              externalId,
              type,
              startedAt,
              durationSec: workoutMinutesRounded * 60,
              ...(Math.round(zone2Raw) > 0 ? { zone2Minutes: Math.round(zone2Raw) } : {}),
              ...(kcalRaw !== undefined ? { activeKcal: Math.round(kcalRaw) } : {}),
              ...(avgHrRaw !== undefined ? { avgHr: Math.round(avgHrRaw) } : {}),
            },
          });
        }
      }
    } else if (workoutMinutesRounded > 0) {
      const startedAt = localDateTimeToUtcIso(localDate, 12, 0, 0, defaultTimeZone);
      workoutByDate.set(localDate, {
        localDate,
        workout: {
          externalId: `manual-${localDate}`,
          type: "Imported Activity",
          startedAt,
          durationSec: workoutMinutesRounded * 60,
          ...(Math.round(zone2Raw) > 0 ? { zone2Minutes: Math.round(zone2Raw) } : {}),
        },
      });
    } else {
      workoutByDate.delete(localDate);
    }
  }

  const days = [...dayMap.values()].sort((a, b) => a.localDate.localeCompare(b.localDate));
  if (days.length === 0) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      warnings[0] ?? "CSV contained zero valid metric rows.",
    );
  }

  const localizedWorkouts = (isActivityLog ? activityWorkouts : [...workoutByDate.values()]).sort(
    (a, b) => a.localDate.localeCompare(b.localDate),
  );
  return {
    format: "csv",
    days,
    workouts: localizedWorkouts.map((entry) => entry.workout),
    warnings,
    batches: chunkIntoManualBatches(days, localizedWorkouts),
  };
}
