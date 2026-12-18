import type { ParsedHealthImportBatch } from "@fantasy-fitness/connectors/import-parser";
import { CheckCircle2, LogOut, RefreshCw, Shield, UserCheck, Watch } from "lucide-react";
import { formatCalendarDate, formatLocalDateTime } from "../lib/mvp-helpers.js";
import type {
  IngestTokenSummary,
  OAuthConnectionSummary,
  OAuthProvider,
  SyncVerificationMethod,
  SyncVerificationStatus,
} from "../lib/types.js";
import { type LoadedCheckInDay, SyncHubPanel } from "./SyncHubPanel.js";

const METHOD_LABELS: Record<SyncVerificationMethod, string> = {
  oauth: "OAuth Wearable",
  watch_token: "Verified Watch Token",
  snapshot: "Activity Snapshot",
};

export interface SettingsViewProps {
  displayName: string;
  timezone: string;
  dayResetHour?: number | undefined;
  syncStatus: SyncVerificationStatus | null;
  loadedDay?: LoadedCheckInDay | null | undefined;
  tokens: IngestTokenSummary[];
  freshTokenSecret: string | null;
  oauthAvailable: { strava: boolean; fitbit: boolean };
  oauthConnections: OAuthConnectionSummary[];
  appleShortcutUrl: string | null;
  mobileApps?:
    | {
        iosAppUrl: string | null;
        androidAppUrl: string | null;
      }
    | undefined;
  nativeWatchState?:
    | {
        connected: boolean;
        lastSyncedAt: string | null;
        permissionDenied: boolean;
        availabilityReason: string | null;
        syncing: boolean;
      }
    | undefined;
  onConnectNativeWatch?: (() => Promise<void>) | undefined;
  onSyncNativeWatch?: (() => Promise<void>) | undefined;
  onDisconnectNativeWatch?: (() => Promise<void>) | undefined;
  onOpenNativeHealthSettings?: (() => Promise<void>) | undefined;
  onOpenPrivacyModal: () => void;
  onStartOAuthConnect: (provider: OAuthProvider) => Promise<void>;
  onSyncOAuthProvider: (provider: OAuthProvider) => Promise<void>;
  onDisconnectOAuthProvider: (provider: OAuthProvider) => Promise<void>;
  onSubmitManualMetrics: (payload: {
    localDate: string;
    steps: number;
    sleepMinutes: number;
    zone2Minutes: number;
    activeMinutes: number;
    workoutMinutes: number;
    vo2Max?: number | undefined;
    restingHr?: number | undefined;
    clearManualWorkoutDates?: string[] | undefined;
  }) => Promise<boolean>;
  onMintSyncToken: (label: string) => Promise<void>;
  onRevokeSyncToken: (tokenId: string) => Promise<void>;
  onTestSyncToken: (syncToken: string) => Promise<{
    ok: boolean;
    label?: string | undefined;
    checkedAt?: string | undefined;
    error?: string | undefined;
  }>;
  onImportHealthBatches: (batches: ParsedHealthImportBatch[]) => Promise<boolean>;
  onRecheckSyncStatus: () => Promise<void>;
  onSignOut: () => void;
  busy: boolean;
}

export function SettingsView({
  displayName,
  timezone,
  dayResetHour = 0,
  syncStatus,
  loadedDay,
  tokens,
  freshTokenSecret,
  oauthAvailable,
  oauthConnections,
  appleShortcutUrl,
  mobileApps,
  nativeWatchState,
  onConnectNativeWatch,
  onSyncNativeWatch,
  onDisconnectNativeWatch,
  onOpenNativeHealthSettings,
  onOpenPrivacyModal,
  onStartOAuthConnect,
  onSyncOAuthProvider,
  onDisconnectOAuthProvider,
  onSubmitManualMetrics,
  onMintSyncToken,
  onRevokeSyncToken,
  onTestSyncToken,
  onImportHealthBatches,
  onRecheckSyncStatus,
  onSignOut,
  busy,
}: SettingsViewProps) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="module" aria-label="Data sync verification status">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <Watch size={16} aria-hidden="true" />
            Data Sync Verification
          </h2>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            disabled={busy}
            onClick={() => void onRecheckSyncStatus()}
          >
            <RefreshCw size={13} aria-hidden="true" />
            Re-check Status
          </button>
        </div>
        <div className="module-body">
          <div className="settings-status-row">
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              {syncStatus?.verified ? (
                <span className="stamp stamp-turf">
                  <CheckCircle2 size={12} aria-hidden="true" />
                  SYNC VERIFIED
                </span>
              ) : (
                <span className="stamp stamp-correcting">ACTION NEEDED</span>
              )}
              {syncStatus?.methods.map((method) => (
                <span key={method} className="stamp stamp-navy">
                  {METHOD_LABELS[method]}
                </span>
              ))}
            </div>
            {syncStatus?.verifiedAt ? (
              <span className="small muted tabular">
                Last verified {formatLocalDateTime(syncStatus.verifiedAt, timezone)}
              </span>
            ) : null}
          </div>

          <div className="settings-kpi-grid tabular">
            <div className="settings-kpi-tile">
              <span className="ticket-spec-k">Connected Apps</span>
              <strong className="ticket-spec-v">
                {syncStatus?.connectedProviders.length
                  ? syncStatus.connectedProviders
                      .map((p) => (p === "strava" ? "Strava" : "Fitbit"))
                      .join(", ")
                  : "None"}
              </strong>
            </div>
            <div className="settings-kpi-tile">
              <span className="ticket-spec-k">Verified Tokens</span>
              <strong className="ticket-spec-v">{syncStatus?.verifiedTokenCount ?? 0}</strong>
            </div>
            <div className="settings-kpi-tile">
              <span className="ticket-spec-k">Real Days Synced</span>
              <strong className="ticket-spec-v">{syncStatus?.realSnapshotCount ?? 0}</strong>
            </div>
            <div className="settings-kpi-tile">
              <span className="ticket-spec-k">Latest Activity Date</span>
              <strong className="ticket-spec-v">
                {syncStatus?.latestSnapshotDate
                  ? formatCalendarDate(syncStatus.latestSnapshotDate)
                  : "—"}
              </strong>
            </div>
          </div>
        </div>
      </section>

      <SyncHubPanel
        timezone={timezone}
        activeSyncTimeZone={timezone}
        dayResetHour={dayResetHour}
        selectedWeek={1}
        isDemoSession={false}
        isDemoLeague={false}
        isSignedInAccount={true}
        inZeroLeagueLaunchpad={false}
        title="Manage or Switch Data Sync Source"
        tokens={tokens}
        freshTokenSecret={freshTokenSecret}
        oauthAvailable={oauthAvailable}
        oauthConnections={oauthConnections}
        appleShortcutUrl={appleShortcutUrl}
        mobileApps={mobileApps}
        nativeWatchState={nativeWatchState}
        onConnectNativeWatch={onConnectNativeWatch}
        onSyncNativeWatch={onSyncNativeWatch}
        onDisconnectNativeWatch={onDisconnectNativeWatch}
        onOpenNativeHealthSettings={onOpenNativeHealthSettings}
        onOpenPrivacyModal={onOpenPrivacyModal}
        onStartOAuthConnect={onStartOAuthConnect}
        onSyncOAuthProvider={onSyncOAuthProvider}
        onDisconnectOAuthProvider={onDisconnectOAuthProvider}
        onSubmitManualMetrics={onSubmitManualMetrics}
        onMintSyncToken={onMintSyncToken}
        onRevokeSyncToken={onRevokeSyncToken}
        onTestSyncToken={onTestSyncToken}
        onImportHealthBatches={onImportHealthBatches}
        onRequireSignIn={() => undefined}
        loadedDay={loadedDay}
        busy={busy}
      />

      <section className="module" aria-label="Account and privacy settings">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <UserCheck size={16} aria-hidden="true" />
            Account &amp; Privacy
          </h2>
        </div>
        <div className="module-body">
          <div className="settings-account-row">
            <div>
              <strong style={{ fontSize: "0.95rem" }}>{displayName}</strong>
              <p className="muted small" style={{ margin: "2px 0 0" }}>
                One account works across all your private leagues. Raw watch samples stay private.
              </p>
            </div>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onOpenPrivacyModal}
              >
                <Shield size={14} aria-hidden="true" />
                Privacy &amp; Data Control
              </button>
              <button type="button" className="btn btn-dark btn-sm" onClick={onSignOut}>
                <LogOut size={14} aria-hidden="true" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
