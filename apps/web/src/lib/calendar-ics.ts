export interface LeagueReminderIcsParams {
  leagueId: string;
  leagueName: string;
  weekNumber: number;
  allyPickLockUtc: string;
  weekEndUtc: string;
  url?: string | undefined;
  nowUtc?: string | undefined;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

function sanitizeIcsUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  const cleaned = rawUrl
    .split("")
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
    .join("")
    .trim();
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

export function formatUtcIsoToIcsStamp(utcIso: string): string {
  const parsed = new Date(utcIso);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError(`Invalid UTC ISO timestamp for .ics generation: "${utcIso}"`);
  }
  const y = parsed.getUTCFullYear();
  const mo = String(parsed.getUTCMonth() + 1).padStart(2, "0");
  const d = String(parsed.getUTCDate()).padStart(2, "0");
  const h = String(parsed.getUTCHours()).padStart(2, "0");
  const mi = String(parsed.getUTCMinutes()).padStart(2, "0");
  const s = String(parsed.getUTCSeconds()).padStart(2, "0");
  return `${y}${mo}${d}T${h}${mi}${s}Z`;
}

function addMinutesUtcIso(utcIso: string, deltaMinutes: number): string {
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`Invalid UTC ISO timestamp for .ics generation: "${utcIso}"`);
  }
  return new Date(ms + deltaMinutes * 60_000).toISOString();
}

export function buildLeagueReminderIcs(params: LeagueReminderIcsParams): string {
  const safeLeagueId = params.leagueId.replace(/[^a-zA-Z0-9_-]/g, "");
  const stamp = formatUtcIsoToIcsStamp(params.nowUtc ?? new Date().toISOString());
  const safeUrl = sanitizeIcsUrl(params.url);
  const urlLine = safeUrl ? `URL:${safeUrl}` : null;

  // Event 1: Sunday Night Score, Watch Sync & IR Pass Lock (pinned to this week's windowEndUtc)
  const irStart = addMinutesUtcIso(params.weekEndUtc, -30);
  const irEnd = params.weekEndUtc;

  // Event 2: Monday Morning Ally Flex Lineup Lock
  const allyStart = addMinutesUtcIso(params.allyPickLockUtc, -30);
  const allyEnd = params.allyPickLockUtc;

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Fantasy Fitness//Broadcast Reminders//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:ff-${safeLeagueId}-w${params.weekNumber}-sunday-lock@fantasyfitness`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${formatUtcIsoToIcsStamp(irStart)}`,
    `DTEND:${formatUtcIsoToIcsStamp(irEnd)}`,
    `SUMMARY:${escapeIcsText(`${params.leagueName}: Week ${params.weekNumber} Watch Sync & IR Lock`)}`,
    `DESCRIPTION:${escapeIcsText(`Make sure your watch has synced and apply an IR Pass before Week ${params.weekNumber} locks Sunday night.`)}${safeUrl ? `\\n${escapeIcsText(safeUrl)}` : ""}`,
    ...(urlLine ? [urlLine] : []),
    "BEGIN:VALARM",
    "TRIGGER:-PT2H",
    "ACTION:DISPLAY",
    "DESCRIPTION:Fantasy Fitness Sunday Night Sync & IR Lock",
    "END:VALARM",
    "END:VEVENT",
    "BEGIN:VEVENT",
    `UID:ff-${safeLeagueId}-w${params.weekNumber}-ally-lock@fantasyfitness`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${formatUtcIsoToIcsStamp(allyStart)}`,
    `DTEND:${formatUtcIsoToIcsStamp(allyEnd)}`,
    `SUMMARY:${escapeIcsText(`${params.leagueName}: Week ${params.weekNumber} Ally Flex Lock`)}`,
    `DESCRIPTION:${escapeIcsText("Lock in your weekly Ally Flex teammate pick before Monday lock.")}${safeUrl ? `\\n${escapeIcsText(safeUrl)}` : ""}`,
    ...(urlLine ? [urlLine] : []),
    "BEGIN:VALARM",
    "TRIGGER:-PT1H",
    "ACTION:DISPLAY",
    "DESCRIPTION:Fantasy Fitness Ally Flex Deadline",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return `${lines.join("\r\n")}\r\n`;
}

export function downloadLeagueReminderIcs(params: LeagueReminderIcsParams): void {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    return;
  }
  const icsContent = buildLeagueReminderIcs(params);
  const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = `fantasy-fitness-week-${params.weekNumber}-reminders.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}
