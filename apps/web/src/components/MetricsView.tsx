import { LEAGUE_MEDIAN_OPPONENT_ID } from "@fantasy-fitness/scoring-engine";
import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { formatCalendarDate, formatCalendarRange } from "../lib/mvp-helpers.js";
import type {
  LeagueDetailResponse,
  MatchupsResponse,
  MemberProfile,
  SideScore,
  StandingsResponse,
} from "../lib/types.js";
import { formatSleepDuration } from "./TeamShield.js";

type DailyRow = NonNullable<SideScore["ownBreakdown"]>["dailyBreakdowns"][number];

export type MetricKey = "steps" | "sleep" | "zone2" | "active" | "points";

const METRICS: readonly { key: MetricKey; label: string }[] = [
  { key: "steps", label: "Steps" },
  { key: "sleep", label: "Sleep" },
  { key: "zone2", label: "Zone 2" },
  { key: "active", label: "Active" },
  { key: "points", label: "Points" },
];

export interface MetricsViewProps {
  detail: LeagueDetailResponse;
  /** This week's matchups (already loaded for the Matchup tab). */
  currentWeekMatchups: MatchupsResponse;
  currentWeekNumber: number;
  standingsData?: StandingsResponse | undefined;
  currentUserId: string;
  /** Loads one earlier week's matchups; null when it can't (signed out, offline). */
  onLoadWeek: (weekNumber: number) => Promise<MatchupsResponse | null>;
}

/** One week from your point of view: your side, your opponent, and the result. */
export interface WeekSummary {
  weekNumber: number;
  status: string;
  me: SideScore | null;
  opp: SideScore | null;
  result: "W" | "L" | "T" | null;
}

export function summarizeWeek(
  weekNumber: number,
  data: MatchupsResponse | undefined,
  currentUserId: string,
): WeekSummary {
  const m = data?.matchups.find(
    (x) => x.home.userId === currentUserId || x.away.userId === currentUserId,
  );
  if (!m) return { weekNumber, status: "bye", me: null, opp: null, result: null };
  const mine = m.home.userId === currentUserId;
  const me = mine ? m.home : m.away;
  const opp = mine ? m.away : m.home;
  let result: WeekSummary["result"] = null;
  if (m.status === "final") {
    result = m.isTie ? "T" : m.finalWinnerId === currentUserId ? "W" : "L";
  }
  return { weekNumber, status: m.status, me, opp, result };
}

function profileName(profiles: Record<string, MemberProfile> | undefined, uid: string): string {
  if (uid === LEAGUE_MEDIAN_OPPONENT_ID) return "League Median";
  return profiles?.[uid]?.displayName ?? uid;
}

/** A day with data from a watch, an app or a manual entry (future days have none). */
export function isSyncedDay(d: DailyRow): boolean {
  return d.provenance !== null;
}

function metricValue(d: DailyRow, key: MetricKey): number {
  switch (key) {
    case "steps":
      return d.steps;
    case "sleep":
      return d.sleepMinutes;
    case "zone2":
      return d.zone2Minutes;
    case "active":
      return d.activeMinutes;
    default:
      return d.dailyTotalPoints;
  }
}

/** The week's seven local dates, from its start date. */
export function weekDates(startLocalDate: string): string[] {
  const start = Date.parse(`${startLocalDate}T12:00:00.000Z`);
  if (Number.isNaN(start)) return [];
  return Array.from({ length: 7 }, (_, i) =>
    new Date(start + i * 86_400_000).toISOString().slice(0, 10),
  );
}

function weekdayLetter(localDate: string): string {
  const day = new Date(`${localDate}T12:00:00.000Z`).getUTCDay();
  return ["S", "M", "T", "W", "T", "F", "S"][day] ?? "";
}

function DailyBarChart({
  rows,
  dates,
  metric,
}: {
  rows: DailyRow[];
  dates: string[];
  metric: MetricKey;
}) {
  const byDate = new Map(rows.map((r) => [r.localDate, r]));
  const values = dates.map((d) => {
    const row = byDate.get(d);
    return row ? metricValue(row, metric) : null;
  });
  const max = Math.max(1, ...values.map((v) => v ?? 0));
  const w = 280;
  const h = 110;
  const top = 16;
  const bottom = 18;
  const slot = w / Math.max(1, dates.length);
  const barW = slot * 0.62;
  const label = METRICS.find((m) => m.key === metric)?.label ?? "";
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width="100%"
      role="img"
      aria-label={`${label} per day`}
      className="metrics-chart"
    >
      {values.map((v, i) => {
        const date = dates[i] ?? "";
        const x = i * slot + (slot - barW) / 2;
        const barH = v === null ? 0 : Math.max(2, ((h - top - bottom) * v) / max);
        const y = h - bottom - barH;
        return (
          <g key={date}>
            {v === null ? (
              <rect
                x={x}
                y={h - bottom - 2}
                width={barW}
                height={2}
                rx={1}
                className="metrics-bar-empty"
              />
            ) : (
              <>
                <rect x={x} y={y} width={barW} height={barH} rx={3} className="metrics-bar" />
                <text x={x + barW / 2} y={y - 4} textAnchor="middle" className="metrics-bar-value">
                  {metric === "steps" && v >= 1000
                    ? `${(v / 1000).toFixed(1)}k`
                    : metric === "sleep"
                      ? `${(v / 60).toFixed(1)}h`
                      : metric === "points"
                        ? v.toFixed(0)
                        : Math.round(v)}
                </text>
              </>
            )}
            <text x={x + barW / 2} y={h - 4} textAnchor="middle" className="metrics-axis">
              {weekdayLetter(date)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Your points and your opponent's, week by week. */
function SeasonChart({ weeks }: { weeks: WeekSummary[] }) {
  const played = weeks.filter((w) => w.me && w.opp);
  if (played.length < 2) return null;
  const w = 280;
  const h = 120;
  const pad = { l: 8, r: 8, t: 10, b: 18 };
  const all = played.flatMap((x) => [x.me?.totalPoints ?? 0, x.opp?.totalPoints ?? 0]);
  const max = Math.max(1, ...all);
  const step = (w - pad.l - pad.r) / Math.max(1, played.length - 1);
  const xAt = (i: number) => pad.l + i * step;
  const yAt = (v: number) => pad.t + (h - pad.t - pad.b) * (1 - v / max);
  const line = (pick: (x: WeekSummary) => number) =>
    played.map((x, i) => `${xAt(i).toFixed(1)},${yAt(pick(x)).toFixed(1)}`).join(" ");
  return (
    <figure className="metrics-season">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        role="img"
        aria-label="Your points and your opponent's points each week"
        className="metrics-chart"
      >
        <polyline points={line((x) => x.opp?.totalPoints ?? 0)} className="metrics-line-opp" />
        <polyline points={line((x) => x.me?.totalPoints ?? 0)} className="metrics-line-me" />
        {played.map((x, i) => (
          <g key={x.weekNumber}>
            <circle
              cx={xAt(i)}
              cy={yAt(x.me?.totalPoints ?? 0)}
              r={3.5}
              className={
                x.result === "W"
                  ? "metrics-dot-win"
                  : x.result === "L"
                    ? "metrics-dot-loss"
                    : "metrics-dot"
              }
            />
            <text x={xAt(i)} y={h - 4} textAnchor="middle" className="metrics-axis">
              {x.weekNumber}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="metrics-legend small muted">
        <span className="metrics-key metrics-key-me" /> You
        <span className="metrics-key metrics-key-opp" /> Opponent
      </figcaption>
    </figure>
  );
}

/** Stat tiles, a daily chart, and the daily box score for one week. */
function WeekMetrics({
  side,
  dates,
  defaultMetric = "steps",
}: {
  side: SideScore;
  dates: string[];
  defaultMetric?: MetricKey;
}) {
  const [metric, setMetric] = useState<MetricKey>(defaultMetric);
  // Days that haven't happened (or haven't synced) come back empty; leave them out of the averages.
  const rows = (side.ownBreakdown?.dailyBreakdowns ?? []).filter(isSyncedDay);
  if (rows.length === 0) {
    return (
      <p className="small muted" style={{ margin: 0 }}>
        No synced days yet this week.
      </p>
    );
  }
  const sum = (pick: (d: DailyRow) => number) => rows.reduce((t, d) => t + pick(d), 0);
  const slept = rows.filter((d) => d.sleepMinutes > 0);
  const tiles = [
    { label: "Steps / day", value: Math.round(sum((d) => d.steps) / rows.length).toLocaleString() },
    {
      label: "Sleep avg",
      value: slept.length ? formatSleepDuration(sum((d) => d.sleepMinutes) / slept.length) : "None",
    },
    { label: "Zone 2", value: `${sum((d) => d.zone2Minutes)} min` },
    { label: "Active", value: `${sum((d) => d.activeMinutes)} min` },
  ];
  return (
    <div className="metrics-week">
      <div className="metrics-tiles">
        {tiles.map((t) => (
          <div key={t.label} className="metrics-tile">
            <span className="metrics-tile-label">{t.label}</span>
            <span className="metrics-tile-value tabular">{t.value}</span>
          </div>
        ))}
      </div>
      <fieldset className="metrics-chips">
        <legend className="sr-only">Chart metric</legend>
        {METRICS.map((m) => (
          <button
            key={m.key}
            type="button"
            className={`metrics-chip${metric === m.key ? " is-on" : ""}`}
            aria-pressed={metric === m.key}
            onClick={() => setMetric(m.key)}
          >
            {m.label}
          </button>
        ))}
      </fieldset>
      <DailyBarChart rows={rows} dates={dates} metric={metric} />
      <details className="metrics-boxscore">
        <summary className="metrics-summary metrics-boxscore-summary">
          Daily box score
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th className="num">Steps</th>
                <th className="num">Sleep</th>
                <th className="num">Zone 2</th>
                <th className="num">Active</th>
                <th className="num">Wkts</th>
                <th className="num">Pts</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.localDate}>
                  <td className="tabular">{formatCalendarDate(d.localDate)}</td>
                  <td className="num tabular">{d.steps.toLocaleString()}</td>
                  <td className="num tabular">{formatSleepDuration(d.sleepMinutes)}</td>
                  <td className="num tabular">{d.zone2Minutes}m</td>
                  <td className="num tabular">{d.activeMinutes}m</td>
                  <td className="num tabular">{d.qualifyingWorkoutCount}</td>
                  <td className="num tabular">{d.dailyTotalPoints.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={6}>Own score (incl. Zone 2, streak, cardio)</td>
                <td className="num tabular">
                  {(side.ownBreakdown?.ownTotalPoints ?? 0).toFixed(1)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </details>
    </div>
  );
}

export function MetricsView({
  detail,
  currentWeekMatchups,
  currentWeekNumber,
  standingsData,
  currentUserId,
  onLoadWeek,
}: MetricsViewProps) {
  const [pastWeeks, setPastWeeks] = useState<Record<number, MatchupsResponse | null>>({});
  const profiles = currentWeekMatchups.memberProfiles ?? detail.league.memberProfiles;

  const thisWeek = Math.max(0, Math.min(detail.league.totalWeeks, currentWeekNumber));
  const pastWeekNumbers = Array.from({ length: Math.max(0, thisWeek - 1) }, (_, i) => i + 1);

  // Earlier weeks load once when the tab opens; the server sends your own daily stats for each.
  // biome-ignore lint/correctness/useExhaustiveDependencies: load once per league and week
  useEffect(() => {
    let active = true;
    for (const week of pastWeekNumbers) {
      void onLoadWeek(week).then((data) => {
        if (active) setPastWeeks((prev) => ({ ...prev, [week]: data }));
      });
    }
    return () => {
      active = false;
    };
  }, [detail.league.leagueId, thisWeek]);

  if (thisWeek === 0 || currentWeekMatchups.schedulePending) {
    return (
      <section className="module" aria-label="Metrics">
        <div className="module-body preseason-empty">
          <h2 className="preseason-empty-title">Your metrics start in Week 1</h2>
          <p className="small muted" style={{ margin: 0 }}>
            Once the season starts, your steps, sleep, Zone 2, active minutes and points show up
            here week by week.
          </p>
        </div>
      </section>
    );
  }

  const current = summarizeWeek(thisWeek, currentWeekMatchups, currentUserId);
  const past = pastWeekNumbers.map((w) =>
    summarizeWeek(w, pastWeeks[w] ?? undefined, currentUserId),
  );
  const season = [...past, current];
  const window = (week: number) => detail.weeks.find((w) => w.weekNumber === week);
  const datesFor = (week: number) => weekDates(window(week)?.startLocalDate ?? "");
  const rangeFor = (week: number) => {
    const w = window(week);
    return w ? formatCalendarRange(w.startLocalDate, w.endLocalDate) : `Week ${week}`;
  };
  const me = standingsData?.standings.find((s) => s.userId === currentUserId);
  const record = me ? `${me.wins}-${me.losses}${me.ties > 0 ? `-${me.ties}` : ""}` : null;
  const scored = season.filter((w) => w.me);
  const avg = scored.length
    ? scored.reduce((t, w) => t + (w.me?.totalPoints ?? 0), 0) / scored.length
    : 0;

  return (
    <div className="matchup-stack">
      <section className="module" aria-label="This week">
        <div className="module-bar">
          <h2 className="module-bar-title">This week · {rangeFor(thisWeek)}</h2>
          {current.me ? (
            <span className="module-bar-sub tabular">{current.me.totalPoints.toFixed(1)} pts</span>
          ) : null}
        </div>
        <div className="module-body">
          {current.me ? (
            <WeekMetrics side={current.me} dates={datesFor(thisWeek)} />
          ) : (
            <p className="small muted" style={{ margin: 0 }}>
              You have a bye this week.
            </p>
          )}
        </div>
      </section>

      {scored.length >= 2 ? (
        <section className="module" aria-label="Season">
          <div className="module-bar">
            <h2 className="module-bar-title">Season{record ? ` · ${record}` : ""}</h2>
            <span className="module-bar-sub tabular">avg {avg.toFixed(1)} pts</span>
          </div>
          <div className="module-body">
            <SeasonChart weeks={season} />
          </div>
        </section>
      ) : null}

      {past.length > 0 ? (
        <section className="module" aria-label="Earlier weeks">
          <div className="module-bar">
            <h2 className="module-bar-title">Earlier weeks</h2>
          </div>
          {[...past].reverse().map((w) => {
            const loaded = w.weekNumber in pastWeeks;
            const oppName = w.opp ? profileName(profiles, w.opp.userId) : "";
            const score =
              w.me && w.opp
                ? `${w.me.totalPoints.toFixed(1)}–${w.opp.totalPoints.toFixed(1)} vs ${oppName}`
                : loaded
                  ? "Bye"
                  : "Loading…";
            return (
              <details key={w.weekNumber} className="metrics-past">
                <summary className="metrics-summary metrics-past-summary">
                  <span className="metrics-past-week">Week {w.weekNumber}</span>
                  {w.result ? (
                    <span
                      className={`metrics-result${w.result === "W" ? " is-win" : w.result === "L" ? " is-loss" : ""}`}
                    >
                      {w.result}
                    </span>
                  ) : null}
                  <span className="metrics-past-score tabular">{score}</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </summary>
                <div className="metrics-past-body">
                  <p className="small muted" style={{ margin: "0 0 8px" }}>
                    {rangeFor(w.weekNumber)}
                  </p>
                  {w.me ? (
                    <WeekMetrics side={w.me} dates={datesFor(w.weekNumber)} />
                  ) : (
                    <p className="small muted" style={{ margin: 0 }}>
                      {loaded ? "No matchup this week." : "Loading…"}
                    </p>
                  )}
                </div>
              </details>
            );
          })}
        </section>
      ) : null}
    </div>
  );
}
