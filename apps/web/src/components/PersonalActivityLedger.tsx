import { Activity, RefreshCw } from "lucide-react";
import {
  formatCalendarDate,
  formatCalendarRange,
  resolvePersonalLedgerRows,
} from "../lib/mvp-helpers.js";
import type {
  MatchupsResponse,
  PersonalSnapshotEntry,
  PersonalWorkoutEntry,
} from "../lib/types.js";
import { formatSleepDuration } from "./TeamShield.js";

export interface PersonalActivityLedgerProps {
  personalMetrics: PersonalSnapshotEntry[];
  personalWorkouts: PersonalWorkoutEntry[];
  metricsRange: { from: string; to: string } | null;
  timeZone: string;
  currentUserId: string;
  /**
   * Demo sandbox only: the ledger is built from the demo matchup's own daily breakdown instead
   * of real watch snapshots, and Check Data Pull is replaced by a DEMO stamp.
   */
  demoMatchups?: MatchupsResponse | undefined;
  onCheckDataPull: () => Promise<void>;
  checking: boolean;
}

/**
 * Your own daily watch totals (steps, sleep, Zone 2, active minutes, workouts) for the last
 * 7 days. Lives in Settings under the watch connection (docs/specs/league-page-two-tabs.md).
 */
export function PersonalActivityLedger({
  personalMetrics,
  personalWorkouts,
  metricsRange,
  timeZone,
  currentUserId,
  demoMatchups,
  onCheckDataPull,
  checking,
}: PersonalActivityLedgerProps) {
  const isDemoLedgerView = demoMatchups !== undefined;
  return (
    <section className="module" aria-label="7-day watch activity ledger">
      <div className="module-bar">
        <h2 className="module-bar-title">
          <Activity size={16} aria-hidden="true" />
          7-Day Watch Activity Ledger
        </h2>
        {!isDemoLedgerView ? (
          <button
            type="button"
            className="btn btn-dark btn-sm pull-check-btn"
            disabled={checking}
            onClick={() => void onCheckDataPull()}
          >
            <RefreshCw size={13} aria-hidden="true" />
            Check Data Pull
          </button>
        ) : (
          <span className="stamp stamp-dark">DEMO</span>
        )}
      </div>
      <div className="module-subbar">
        <span className="tabular">
          {metricsRange
            ? `${formatCalendarRange(metricsRange.from, metricsRange.to)} · Read-only watch totals`
            : "Read-only watch totals synced automatically once a day"}
        </span>
      </div>

      {(() => {
        const ledgerTimeZone = timeZone;
        const myMatchupSide = (demoMatchups?.matchups ?? [])
          .flatMap((m) => [m.home, m.away])
          .find((s) => s.userId === currentUserId);
        const fallbackDemoRows: PersonalSnapshotEntry[] = (
          myMatchupSide?.ownBreakdown?.dailyBreakdowns ?? []
        ).map((d) => ({
          userId: currentUserId,
          localDate: d.localDate,
          steps: d.steps,
          sleepMinutes: d.sleepMinutes,
          zone2Minutes: d.zone2Minutes,
          activeMinutes: d.activeMinutes,
          workoutMinutes: d.qualifyingWorkoutCount * 30,
          provenance: d.provenance ?? "empty",
        }));
        const fallbackWorkoutCountByDate = new Map<string, number>();
        for (const d of myMatchupSide?.ownBreakdown?.dailyBreakdowns ?? []) {
          fallbackWorkoutCountByDate.set(d.localDate, d.qualifyingWorkoutCount);
        }

        const ledgerEntries = resolvePersonalLedgerRows({
          snapshots: isDemoLedgerView ? fallbackDemoRows : personalMetrics,
          workouts: isDemoLedgerView ? [] : personalWorkouts,
          timeZone: ledgerTimeZone,
          fallbackWorkoutCounts: isDemoLedgerView ? fallbackWorkoutCountByDate : undefined,
          maxDays: 7,
        });

        const provBadge = (prov: string) => {
          if (prov === "watch") {
            return { cls: "stamp stamp-turf", label: "Watch" };
          }
          if (prov === "oauth") {
            return { cls: "stamp stamp-turf", label: "Synced" };
          }
          if (prov === "shortcut") {
            return { cls: "stamp stamp-navy", label: "Legacy" };
          }
          if (prov === "manual") {
            return { cls: "stamp stamp-correcting", label: "Manual" };
          }
          if (prov === "simulator") {
            return { cls: "stamp stamp-navy", label: "Demo" };
          }
          return { cls: "stamp stamp-upcoming", label: "No Data" };
        };

        if (ledgerEntries.length === 0) {
          return (
            <div className="module-body">
              <p className="muted small" style={{ margin: 0 }}>
                No watch records pulled in the last 7 days yet. Tap
                <strong>Check Data Pull</strong> above once your watch is linked.
              </p>
            </div>
          );
        }

        return (
          <>
            <div className="ledger-desktop">
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Source</th>
                      <th className="num">Steps</th>
                      <th className="num">Sleep</th>
                      <th className="num">Z2</th>
                      <th className="num">Act</th>
                      <th className="num">Wkts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledgerEntries.map((entry) => {
                      const row = entry.snapshot;
                      const badge = provBadge(row.provenance);
                      return (
                        <tr key={row.localDate}>
                          <td className="tabular">{formatCalendarDate(row.localDate)}</td>
                          <td>
                            <span className={badge.cls}>{badge.label}</span>
                          </td>
                          <td className="num tabular">{(row.steps ?? 0).toLocaleString()}</td>
                          <td className="num tabular">
                            {formatSleepDuration(row.sleepMinutes ?? 0)}
                          </td>
                          <td className="num tabular">{row.zone2Minutes ?? 0}m</td>
                          <td className="num tabular">{row.activeMinutes ?? 0}m</td>
                          <td className="num tabular">{entry.workoutCount}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="module-body ledger-mobile">
              {ledgerEntries.map((entry) => {
                const row = entry.snapshot;
                const badge = provBadge(row.provenance);
                return (
                  <div key={row.localDate} className="ledger-card is-readonly">
                    <div className="ledger-card-top">
                      <strong className="tabular">{formatCalendarDate(row.localDate)}</strong>
                      <span className={badge.cls}>{badge.label}</span>
                    </div>
                    <div className="ledger-card-stats tabular">
                      <span>{(row.steps ?? 0).toLocaleString()} steps</span>
                      <span>{formatSleepDuration(row.sleepMinutes ?? 0)} sleep</span>
                      <span>{row.zone2Minutes ?? 0}m Z2</span>
                      <span>{row.activeMinutes ?? 0}m act</span>
                      <span>{entry.workoutCount} wkts</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        );
      })()}
    </section>
  );
}
