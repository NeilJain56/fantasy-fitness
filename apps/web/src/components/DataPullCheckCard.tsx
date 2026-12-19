import { AlertCircle, CheckCircle2, RefreshCw, ShieldAlert } from "lucide-react";
import { formatCalendarDate, formatLocalDateTime } from "../lib/mvp-helpers.js";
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
}: DataPullCheckCardProps) {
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
                Select your watch above and link it through Apple Health (iOS) or Health Connect
                (Android), then tap <strong>Check Data Pull</strong> anytime to confirm daily stats
                are flowing in.
              </>
            )}
          </p>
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
