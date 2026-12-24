import { AlertCircle, RefreshCw } from "lucide-react";
import { formatCalendarDate, formatLocalDateTime } from "../lib/mvp-helpers.js";
import type {
  NativeHealthDayTotals,
  NativeHealthReadReportEntry,
  NativeHealthReadType,
} from "../lib/native-health.js";
import { getNativePlatform, type WatchBrandId } from "../lib/native-platform.js";
import type { SyncVerificationStatus } from "../lib/types.js";
import { healthHubName } from "../lib/watch-brands.js";
import { formatSleepDuration } from "./TeamShield.js";

export interface WatchSyncDetailsProps {
  timezone: string;
  selectedBrand: WatchBrandId;
  syncStatus: SyncVerificationStatus | null;
  checking?: boolean | undefined;
  lastPullNoData?: boolean | undefined;
  lastPullError?: string | null | undefined;
  permissionDenied?: boolean | undefined;
  onOpenHealthSettings?: (() => Promise<void>) | undefined;
  /**
   * Web viewer only: re-reads the server's sync status. In the app, the watch card's Sync Now
   * button runs the full check, so no extra button is shown here.
   */
  onRefresh?: (() => Promise<void>) | undefined;
  /** Shown before any sync result exists. */
  idleHint?: string | undefined;
  /** Per-type counts from the last on-device read, so an empty type is visible instead of silent. */
  readReport?: NativeHealthReadReportEntry[] | undefined;
  /** Daily totals for the last 7 days (stored server-side, or from the last on-device sync). */
  days?: NativeHealthDayTotals[] | undefined;
}

const READ_TYPE_LABELS: Record<NativeHealthReadType, string> = {
  steps: "Steps",
  sleep: "Sleep",
  workouts: "Workouts",
  heartRate: "Heart rate",
  restingHeartRate: "Resting HR",
};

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
    return "Nothing came back for the types marked 0. Check Health Connect → App permissions → Scrimmage, and that your watch app shares those types with Health Connect.";
  }
  const permissions =
    "Check Settings → Health → Data Access & Devices → Scrimmage has those types on.";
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

function getZeroDataTroubleshooting(
  brand: WatchBrandId,
  hub: string,
): { step1: string; step2: string } {
  switch (brand) {
    case "apple_watch":
      return {
        step1: "Open iOS Settings → Health → Data Access & Devices → Scrimmage.",
        step2:
          "Confirm read switches are enabled, wear your watch for a few minutes, then check again.",
      };
    case "garmin":
      return {
        step1: "Open Garmin Connect → More → Settings → Connected Apps.",
        step2: `Verify ${hub} sharing is turned on, sync your watch, then check again.`,
      };
    case "pixel_watch":
      return {
        step1: "Open the Pixel Watch companion app → Health Connect.",
        step2:
          "Make sure syncing and read permissions for Scrimmage are enabled, then check again.",
      };
    case "whoop":
      return {
        step1: `Open WHOOP → More → App Settings → Integrations → ${hub}.`,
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

/**
 * What the last sync found, shown inside the "Your watch" card under Sync Now: status, fixes for
 * missing data, the last 7 days, and (collapsed) what each health type returned.
 */
export function WatchSyncDetails({
  timezone,
  selectedBrand,
  syncStatus,
  checking = false,
  lastPullNoData = false,
  lastPullError = null,
  permissionDenied = false,
  onOpenHealthSettings,
  onRefresh,
  idleHint,
  readReport,
  days,
}: WatchSyncDetailsProps) {
  const visibleReport = readReport ?? [];
  const isErrorState = Boolean(permissionDenied || lastPullError);
  const isNoDataState =
    !isErrorState && (lastPullNoData || syncStatus?.status === "token_only_no_data");
  const isVerifiedState =
    !isErrorState &&
    !isNoDataState &&
    Boolean(syncStatus?.verified && syncStatus.status === "verified");

  const stamp = isErrorState
    ? { cls: "stamp stamp-red", label: permissionDenied ? "PERMISSION NEEDED" : "SYNC FAILED" }
    : isNoDataState
      ? { cls: "stamp stamp-correcting", label: "0 RECORDS FOUND" }
      : isVerifiedState
        ? { cls: "stamp stamp-turf", label: "DATA COMING IN" }
        : null;

  const troubleshooting = getZeroDataTroubleshooting(
    selectedBrand,
    healthHubName(getNativePlatform()),
  );
  const latestPull = syncStatus?.latestPull ?? null;
  const deviceLabel =
    syncStatus?.activeDeviceLabel ??
    (syncStatus?.activeSource ? formatSourceLabel(syncStatus.activeSource) : null);
  const hasDays = Boolean(days && days.length > 0);
  // Newest first: big tiles for the latest day, a small card for each earlier day.
  const newestFirst = [...(days ?? [])].sort((a, b) => b.localDate.localeCompare(a.localDate));
  type DayTiles = Pick<
    NativeHealthDayTotals,
    "localDate" | "steps" | "sleepMinutes" | "activeMinutes" | "zone2Minutes" | "workoutCount"
  >;
  const latestDay: DayTiles | null =
    newestFirst[0] ?? (isVerifiedState && latestPull ? latestPull : null);
  const earlierDays = newestFirst.slice(1);
  const latestRestingHr =
    latestPull && latestDay && latestPull.localDate === latestDay.localDate
      ? latestPull.restingHr
      : null;

  return (
    <div className="watch-sync-details">
      {stamp || onRefresh ? (
        <div className="settings-status-row">
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {stamp ? <span className={stamp.cls}>{stamp.label}</span> : null}
            {stamp && deviceLabel ? <span className="stamp stamp-navy">{deviceLabel}</span> : null}
          </div>
          {onRefresh ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={checking}
              onClick={() => void onRefresh()}
            >
              <RefreshCw size={13} aria-hidden="true" />
              {checking ? "Refreshing..." : "Refresh"}
            </button>
          ) : null}
        </div>
      ) : null}

      {isErrorState ? (
        <div className="pull-callout is-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: "2px" }} />
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", flex: 1 }}>
            <span className="small">
              {permissionDenied
                ? "Health permissions are required before Scrimmage can pull your daily watch totals."
                : lastPullError}
            </span>
            {permissionDenied && onOpenHealthSettings ? (
              <div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={checking}
                  onClick={() => void onOpenHealthSettings()}
                >
                  Open Health Settings
                </button>
              </div>
            ) : null}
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
          </div>
        </div>
      ) : null}

      {latestDay ? (
        <>
          <div className="pull-kpi-caption tabular">
            Latest day · {formatCalendarDate(latestDay.localDate)}
          </div>
          <div className="pull-kpi-grid tabular">
            <div className="settings-kpi-tile">
              <span className="ticket-spec-k">Steps</span>
              <strong className="ticket-spec-v">{latestDay.steps.toLocaleString()}</strong>
            </div>
            <div className="settings-kpi-tile">
              <span className="ticket-spec-k">Sleep</span>
              <strong className="ticket-spec-v">
                {formatSleepDuration(latestDay.sleepMinutes)}
              </strong>
            </div>
            <div className="settings-kpi-tile">
              <span className="ticket-spec-k">Active</span>
              <strong className="ticket-spec-v">{latestDay.activeMinutes}m</strong>
            </div>
            <div className="settings-kpi-tile">
              <span className="ticket-spec-k">Zone 2</span>
              <strong className="ticket-spec-v">{latestDay.zone2Minutes}m</strong>
            </div>
            <div className="settings-kpi-tile">
              <span className="ticket-spec-k">Workouts</span>
              <strong className="ticket-spec-v">{latestDay.workoutCount}</strong>
            </div>
            {latestRestingHr !== null ? (
              <div className="settings-kpi-tile">
                <span className="ticket-spec-k">Resting HR</span>
                <strong className="ticket-spec-v">{latestRestingHr} bpm</strong>
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      {earlierDays.length > 0 ? (
        <div className="watch-day-cards">
          <div className="pull-kpi-caption tabular">Earlier this week</div>
          {earlierDays.map((day) => (
            <div key={day.localDate} className="ledger-card is-readonly">
              <div className="ledger-card-top">
                <strong className="tabular">{formatCalendarDate(day.localDate)}</strong>
              </div>
              <div className="ledger-card-stats tabular">
                <span>{day.steps.toLocaleString()} steps</span>
                <span>{formatSleepDuration(day.sleepMinutes)} sleep</span>
                <span>{day.activeMinutes}m active</span>
                <span>{day.zone2Minutes}m Z2</span>
                <span>
                  {day.workoutCount} workout{day.workoutCount === 1 ? "" : "s"}
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {!stamp && !hasDays && idleHint ? (
        <p className="small muted" style={{ margin: 0 }}>
          {idleHint}
        </p>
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
                {syncStatus?.activeSource === "health_connect" ? "Health Connect" : "Apple Health"}{" "}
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
    </div>
  );
}
