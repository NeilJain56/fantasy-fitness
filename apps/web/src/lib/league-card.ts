import { formatCalendarDate, getTodayLocalDate } from "./mvp-helpers.js";
import type { LeagueRecord, StandingsResponse } from "./types.js";

/** Where a league is in its season, for the Leagues list stat card. */
export type LeagueWeekStatus =
  | { kind: "preseason"; kickoffDate: string }
  | { kind: "in-season"; week: number; totalWeeks: number }
  | { kind: "final" };

const DAY_MS = 86_400_000;

function ymdToUtcMs(ymd: string): number {
  return Date.parse(`${ymd}T00:00:00.000Z`);
}

/**
 * Week N of the season from the league's Week 1 Monday (`seasonStartDate`) and today's date in the
 * league time zone. Simple 7-day buckets; the league page remains the source of truth.
 */
export function getLeagueWeekStatus(
  league: Pick<LeagueRecord, "seasonStartDate" | "totalWeeks" | "timezone">,
  now: Date = new Date(),
): LeagueWeekStatus {
  const startMs = ymdToUtcMs(league.seasonStartDate);
  const todayMs = ymdToUtcMs(getTodayLocalDate(league.timezone || "UTC", now));
  if (Number.isNaN(startMs) || Number.isNaN(todayMs) || todayMs < startMs) {
    return { kind: "preseason", kickoffDate: league.seasonStartDate };
  }
  const week = Math.floor((todayMs - startMs) / DAY_MS / 7) + 1;
  if (week > league.totalWeeks) return { kind: "final" };
  return { kind: "in-season", week, totalWeeks: league.totalWeeks };
}

export interface LeagueCardStat {
  label: string;
  value: string;
  sub?: string | undefined;
}

/** The three stat tiles on a league card: Managers · Week · Your rank. */
export function buildLeagueCardStats(
  league: Pick<
    LeagueRecord,
    "seasonStartDate" | "totalWeeks" | "timezone" | "memberUids" | "maxMembers"
  >,
  rank: number | null | undefined,
  now: Date = new Date(),
): [LeagueCardStat, LeagueCardStat, LeagueCardStat] {
  const status = getLeagueWeekStatus(league, now);
  const week: LeagueCardStat =
    status.kind === "preseason"
      ? { label: "Week", value: formatCalendarDate(status.kickoffDate, false), sub: "Kickoff" }
      : status.kind === "final"
        ? { label: "Week", value: "Final" }
        : { label: "Week", value: `Wk ${status.week}`, sub: `of ${status.totalWeeks}` };
  const rankValue =
    status.kind !== "preseason" && typeof rank === "number" && rank > 0 ? `#${rank}` : "—";
  return [
    {
      label: "Managers",
      value: `${league.memberUids.length}/${league.maxMembers ?? 12}`,
    },
    week,
    { label: "Your rank", value: rankValue },
  ];
}

/** Your rank in a standings response, or null when unseeded / not listed. */
export function findMyRank(standings: StandingsResponse | null, userId: string): number | null {
  if (!standings || standings.schedulePending) return null;
  const row = standings.standings.find((s) => s.userId === userId);
  return row && row.rank > 0 ? row.rank : null;
}

/** Runs `worker` over `items` with at most `limit` in flight. Never rejects. */
export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      try {
        await worker(item);
      } catch {
        // Per-item failures are handled by the worker's caller (shown as "—").
      }
    }
  });
  await Promise.all(lanes);
}
