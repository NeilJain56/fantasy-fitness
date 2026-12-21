import { AlertCircle, CheckCircle2, RefreshCw, ShieldAlert } from "lucide-react";
import { formatCalendarDate, formatLocalDateTime } from "../lib/mvp-helpers.js";
import type {
  NativeHealthDayTotals,
  NativeHealthReadReportEntry,
  NativeHealthReadType,
} from "../lib/native-health.js";
import type { WatchBrandId } from "../lib/native-platform.js";
import type { SyncVerificationStatus } from "../lib/types.js";
import { formatSleepDuration } from "./TeamShield.js";

export interface DataPullCheckCardProps {
  timezone: string;
  selectedBrand: WatchBrandId;
  syncStatus: SyncVerificationStatus | null;
  checking?: boolean | undefined;
  lastPullNoData?: boolean | undefined;
  lastPullError?: string | null | undefined;
  permissionDenied?: boolean | undefined;
  onCheckDataPull: () => Promise<void>;
  onOpenHealthSettings?: (() => Promise<void>) | undefined;
  showContinueBar?: boolean | undefined;
  pendingJoinCode?: string | null | undefined;
  onContinue?: (() => void) | undefined;
  title?: string | undefined;
  idleHint?: string | undefined;
  /** Per-type counts from the last on-device read, so an empty type is visible instead of silent. */
  readReport?: NativeHealthReadReportEntry[] | undefined;
  /** Daily totals from the last on-device sync, so days other than today are visible. */
  days?: NativeHealthDayTotals[] | undefined;
}

const READ_TYPE_LABELS: Record<NativeHealthReadType, string> = {
  steps: "Steps",
  sleep: "Sleep",
  workouts: "Workouts",
  heartRate: "Heart rate",
  restingHeartRate: "Resting HR",
  exerciseTime: "Exercise minutes",
  vo2Max: "VO2 Max",
};

// Read but not scored (most watches never write them), so the card leaves them out.
const UNSCORED_READ_TYPES = new Set<NativeHealthReadType>(["exerciseTime", "vo2Max"]);

function formatReadCount(entry: NativeHealthReadReportEntry): string {
  if (entry.type === "steps") return `${entry.count} day${entry.count === 1 ? "" : "s"}`;
  return `${entry.count.toLocaleString()} record${entry.count === 1 ? "" : "s"}`;
}

/** True when every step record came from a phone, i.e. the watch app is not writing steps. */
export function isPhoneOnlySteps(entry: NativeHealthReadReportEntry | undefined): boolean {
  if (!entry || entry.count === 0 || entry.sources.length === 0) return false;
  return entry.sources.every((name) => /\b(iphone|phone|pixel|galaxy)\b/i.test(name));
}

export function getEmptyTypeHint(
  source: SyncVerificationStatus["activeSource"],
  brand: WatchBrandId,
): string {
  if (source === "health_connect") {
    return "Nothing came back for the types marked 0. Check Health Connect → App permissions → Fantasy Fitness, and that your watch app shares those types with Health Connect.";
  }
  const permissions =
    "Check Settings → Health → Data Access & Devices → Fantasy Fitness has those types on.";
  switch (brand) {
    case "garmin":
      return `Nothing came back for the types marked 0. If other types did come through, permissions are fine and Garmin Connect is not writing these to Apple Health: in the Health app, Browse → Heart → Heart Rate → Data Sources & Access should list Connect. If it doesn't, in Garmin Connect open More → Settings → Connected Apps → Apple Health, turn it off and back on, allow every type, then sync your watch. ${permissions}`;
    case "whoop":
      return `Nothing came back for the types marked 0. Check WHOOP → More → App Settings → Integrations → Apple Health shares them. ${permissions}`;
    default:
      return `Nothing came back for the types marked 0. ${permissions} Also check your watch app shares them with Apple Health.`;
  }
}

function formatLatest(iso: string | undefined, timezone: string): string {
  if (!iso) return "";
  return ` · newest ${formatLocalDateTime(iso, timezone)}`;
}

function getZeroDataTroubleshooting(brand: WatchBrandId): { step1: string; step2: string } {
  switch (brand) {
    case "apple_watch":
      return {
        step1: "Open iOS Settings → Health → Data Access & Devices → Fantasy Fitness.",
        step2:
          "Confirm read switches are enabled, wear your watch for a few minutes, then check again.",
      };
    case "garmin":
      return {
        step1: "Open Garmin Connect → More → Settings → Connected Apps.",
        step2:
          "Verify Apple Health (or Health Connect) sharing is turned on, sync your watch, then check again.",
      };
    case "pixel_watch":
      return {
        step1: "Open the Pixel Watch companion app → Health Connect.",
        step2:
          "Make sure syncing and read permissions for Fantasy Fitness are enabled, then check again.",
      };
    case "whoop":
      return {
        step1: "Open WHOOP → More → App Settings → Integrations → Apple Health / Health Connect.",
        step2:
          "Confirm data sharing is active (keep Steps on so daily steps count too), then check again.",
      };
  }
}

function formatSourceLabel(source: SyncVerificationStatus["activeSource"]): string {
  if (source === "apple_healthkit") return "Apple Health";
  if (source === "health_connect") return "Health Connect";
  return "No Watch Linked";
}

export function DataPullCheckCard({
  timezone,
  selectedBrand,
  syncStatus,
  checking = false,
  lastPullNoData = false,
  lastPullError = null,
  permissionDenied = false,
  onCheckDataPull,
  onOpenHealthSettings,
  showContinueBar = false,
  pendingJoinCode = null,
  onContinue,
  title = "Data Pull Check",
  idleHint,
  readReport,
  days,
}: DataPullCheckCardProps) {
  const visibleReport = (readReport ?? []).filter((e) => !UNSCORED_READ_TYPES.has(e.type));
  const isErrorState = Boolean(permissionDenied || lastPullError);
  const isNoDataState =
    !isErrorState && (lastPullNoData || syncStatus?.status === "token_only_no_data");
  const isVerifiedState =
    !isErrorState &&
    !isNoDataState &&
    Boolean(syncStatus?.verified && syncStatus.status === "verified");

  const stamp = isErrorState
    ? {
        cls: "stamp stamp-red",
        label: permissionDenied ? "PERMISSION NEEDED" : "CHECK FAILED",
      }
    : isNoDataState
      ? { cls: "stamp stamp-correcting", label: "0 RECORDS FOUND" }
      : isVerifiedState
        ? { cls: "stamp stamp-turf", label: "DATA PULL VERIFIED" }
        : { cls: "stamp stamp-upcoming", label: "NOT CONNECTED" };

  const troubleshooting = getZeroDataTroubleshooting(selectedBrand);
  const latestPull = syncStatus?.latestPull ?? null;
  const deviceLabel =
    syncStatus?.activeDeviceLabel ??
    (syncStatus?.activeSource ? formatSourceLabel(syncStatus.activeSource) : null);

  return (
    <section className="module" aria-label={title}>
      <div className="module-bar">
        <h2 className="module-bar-title">
          {isVerifiedState ? (
            <CheckCircle2 size={16} aria-hidden="true" />
          ) : isErrorState ? (
            <ShieldAlert size={16} aria-hidden="true" />
          ) : (
            <RefreshCw size={16} aria-hidden="true" />
          )}
          {title}
        </h2>
        <button
          type="button"
          className="btn btn-dark btn-sm pull-check-btn"
          disabled={checking}
          onClick={() => void onCheckDataPull()}
        >
          <RefreshCw size={13} aria-hidden="true" />
          {checking ? "Checking..." : "Check Data Pull"}
        </button>
      </div>

      <div className="module-body">
        <div className="settings-status-row">
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <span className={stamp.cls}>{stamp.label}</span>
            {deviceLabel ? <span className="stamp stamp-navy">{deviceLabel}</span> : null}
          </div>
          {syncStatus?.checkedAt ? (
            <span className="small muted tabular">
              Checked {formatLocalDateTime(syncStatus.checkedAt, timezone)}
            </span>
          ) : null}
        </div>

        {isErrorState ? (
          <div className="pull-callout is-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: "2px" }} />
            <div style={{ display: "flex", flexDirection: "column", gap: "8px", flex: 1 }}>
              <span className="small">
                {permissionDenied
                  ? "Health permissions are required before Fantasy Fitness can pull your daily watch totals."
                  : lastPullError}
              </span>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                {permissionDenied && onOpenHealthSettings ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={checking}
                    onClick={() => void onOpenHealthSettings()}
                  >
                    Open Health Settings
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={checking}
                  onClick={() => void onCheckDataPull()}
                >
                  Check Data Pull
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {isNoDataState ? (
          <div className="pull-callout is-warning" role="status">
            <div style={{ display: "flex", flexDirection: "column", gap: "6px", flex: 1 }}>
              <strong style={{ fontSize: "0.86rem" }}>No watch records received yet</strong>
              <p className="small" style={{ margin: 0 }}>
                {troubleshooting.step1}
              </p>
              <p className="small" style={{ margin: 0 }}>
                {troubleshooting.step2}
              </p>
              <div style={{ marginTop: "4px" }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={checking}
                  onClick={() => void onCheckDataPull()}
                >
                  Check Data Pull
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {isVerifiedState ? (
          <>
            {latestPull ? (
              <>
                <div className="pull-kpi-caption tabular">
                  Latest Pulled Day · {formatCalendarDate(latestPull.localDate)} ·{" "}
                  {formatSourceLabel(latestPull.source)}
                </div>
                <div className="pull-kpi-grid tabular">
                  <div className="settings-kpi-tile">
                    <span className="ticket-spec-k">Steps</span>
                    <strong className="ticket-spec-v">{latestPull.steps.toLocaleString()}</strong>
                  </div>
                  <div className="settings-kpi-tile">
                    <span className="ticket-spec-k">Sleep</span>
                    <strong className="ticket-spec-v">
                      {formatSleepDuration(latestPull.sleepMinutes)}
                    </strong>
                  </div>
                  <div className="settings-kpi-tile">
                    <span className="ticket-spec-k">Active</span>
                    <strong className="ticket-spec-v">{latestPull.activeMinutes}m</strong>
                  </div>
                  <div className="settings-kpi-tile">
                    <span className="ticket-spec-k">Zone 2</span>
                    <strong className="ticket-spec-v">{latestPull.zone2Minutes}m</strong>
                  </div>
                  <div className="settings-kpi-tile">
                    <span className="ticket-spec-k">Workouts</span>
                    <strong className="ticket-spec-v">{latestPull.workoutCount}</strong>
                  </div>
                  {latestPull.restingHr !== null ? (
                    <div className="settings-kpi-tile">
                      <span className="ticket-spec-k">Resting HR</span>
                      <strong className="ticket-spec-v">{latestPull.restingHr} bpm</strong>
                    </div>
                  ) : null}
                  {latestPull.vo2Max !== null ? (
                    <div className="settings-kpi-tile">
                      <span className="ticket-spec-k">VO2 Max</span>
                      <strong className="ticket-spec-v">{latestPull.vo2Max.toFixed(1)}</strong>
                    </div>
                  ) : null}
                </div>
              </>
            ) : null}

            <p className="small muted tabular" style={{ margin: "10px 0 0" }}>
              {syncStatus?.watchSnapshotCount ?? 0} watch day(s) ·{" "}
              {syncStatus?.watchWorkoutCount ?? 0} watch workout(s) synced
              {syncStatus?.lastDeviceSyncAt
                ? ` · Last device pull ${formatLocalDateTime(syncStatus.lastDeviceSyncAt, timezone)}`
                : ""}
            </p>
          </>
        ) : null}

        {!isErrorState && !isNoDataState && !isVerifiedState ? (
          <p className="small muted" style={{ margin: 0 }}>
            {idleHint ? (
              idleHint
            ) : (
              <>
                Tap <strong>Check Data Pull</strong> to confirm your stats are coming in.
              </>
            )}
          </p>
        ) : null}

        {days && days.length > 0 ? (
          <div className="pull-read-report">
            <div className="pull-kpi-caption tabular">Synced days · last 7 days</div>
            <table className="small tabular" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr className="muted" style={{ textAlign: "right" }}>
                  <th style={{ textAlign: "left", fontWeight: 600 }}>Day</th>
                  <th style={{ fontWeight: 600 }}>Steps</th>
                  <th style={{ fontWeight: 600 }}>Sleep</th>
                  <th style={{ fontWeight: 600 }}>Active</th>
                  <th style={{ fontWeight: 600 }}>Zone 2</th>
                  <th style={{ fontWeight: 600 }}>Workouts</th>
                </tr>
              </thead>
              <tbody>
                {[...days].reverse().map((day) => (
                  <tr key={day.localDate} style={{ textAlign: "right" }}>
                    <td style={{ textAlign: "left" }}>{formatCalendarDate(day.localDate)}</td>
                    <td>{day.steps.toLocaleString()}</td>
                    <td>{formatSleepDuration(day.sleepMinutes)}</td>
                    <td>{day.activeMinutes}m</td>
                    <td>{day.zone2Minutes}m</td>
                    <td>{day.workoutCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {visibleReport.length > 0 ? (
          <>
            {visibleReport.some((e) => e.count === 0 || e.error !== undefined) ? (
              <p className="small muted" style={{ margin: "10px 0 0" }}>
                {getEmptyTypeHint(syncStatus?.activeSource ?? null, selectedBrand)}
              </p>
            ) : null}
            {isPhoneOnlySteps(visibleReport.find((e) => e.type === "steps")) ? (
              <p className="small muted" style={{ margin: "6px 0 0" }}>
                Steps came only from your phone, so steps taken without it aren't counted. Make sure
                your watch app is allowed to write Steps to{" "}
                {syncStatus?.activeSource === "health_connect" ? "Health Connect" : "Apple Health"}.
              </p>
            ) : null}
            <details className="advanced-sync-details pull-read-report">
              <summary className="advanced-sync-summary">What your watch sent</summary>
              <div className="advanced-sync-body">
                <div className="pull-kpi-caption tabular">
                  From{" "}
                  {syncStatus?.activeSource === "health_connect"
                    ? "Health Connect"
                    : "Apple Health"}{" "}
                  · last 7 days
                </div>
                <ul className="small tabular" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {visibleReport.map((entry) => (
                    <li
                      key={entry.type}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "8px",
                        padding: "2px 0",
                      }}
                    >
                      <span>{READ_TYPE_LABELS[entry.type]}</span>
                      <span
                        className={entry.count === 0 || entry.error ? undefined : "muted"}
                        style={{ textAlign: "right" }}
                      >
                        {entry.error ? `Read failed: ${entry.error}` : formatReadCount(entry)}
                        {!entry.error && entry.sources.length > 0
                          ? ` · ${entry.sources.join(", ")}`
                          : ""}
                        {!entry.error ? formatLatest(entry.latestAt, timezone) : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          </>
        ) : null}

        {showContinueBar && isVerifiedState && onContinue ? (
          <div className="pull-continue-bar">
            <span className="small" style={{ fontWeight: 700, color: "var(--turf-green)" }}>
              Watch data verified. Ready to enter the league.
            </span>
            <button type="button" className="btn btn-turf btn-sm" onClick={onContinue}>
              {pendingJoinCode ? "Continue to League Invite →" : "Continue to My Leagues →"}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
