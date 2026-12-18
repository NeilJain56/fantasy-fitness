import type { ParsedHealthImportBatch } from "@fantasy-fitness/connectors/import-parser";
import { CheckCircle2, RefreshCw, Ticket, Watch } from "lucide-react";
import type {
  IngestTokenSummary,
  InvitePreviewResponse,
  OAuthConnectionSummary,
  OAuthProvider,
  SyncVerificationStatus,
} from "../lib/types.js";
import { SyncHubPanel } from "./SyncHubPanel.js";

export interface SyncOnboardingViewProps {
  displayName: string;
  timezone: string;
  syncStatus: SyncVerificationStatus | null;
  pendingJoinCode: string | null;
  invitePreview: InvitePreviewResponse | null;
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
  busy: boolean;
}

export function SyncOnboardingView({
  displayName,
  timezone,
  syncStatus,
  pendingJoinCode,
  invitePreview,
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
  busy,
}: SyncOnboardingViewProps) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="module" aria-label="Onboarding progress">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <Watch size={16} aria-hidden="true" />
            Step 2 of 3 · Verify Your Activity Sync
          </h2>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            disabled={busy}
            onClick={() => void onRecheckSyncStatus()}
          >
            <RefreshCw size={13} aria-hidden="true" />
            Check Verification Status
          </button>
        </div>
        <div className="module-body">
          <ol className="onboarding-stepper" aria-label="Setup steps">
            <li className="onboarding-step is-done">
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>1. Signed in as {displayName}</span>
            </li>
            <li className="onboarding-step is-active">
              <Watch size={15} aria-hidden="true" />
              <span>2. Connect &amp; Verify Data Sync</span>
            </li>
            <li className="onboarding-step">
              <span>3. My Leagues</span>
            </li>
          </ol>

          <p className="small" style={{ margin: "12px 0 0", color: "var(--ink-primary)" }}>
            Before joining a league, verify one real fitness data source below (watch sync,
            Strava/Fitbit link, health export file, verified Shortcut token, or a baseline day
            check-in). You can switch or disconnect your sync source anytime in{" "}
            <strong>Settings</strong>.
          </p>

          {pendingJoinCode ? (
            <div className="onboarding-invite-note" role="status">
              <Ticket size={15} aria-hidden="true" />
              <span>
                Verify your data sync below to unlock joining{" "}
                <strong>{invitePreview?.leagueName ?? "your invited private league"}</strong>.
              </span>
            </div>
          ) : null}

          {syncStatus && !syncStatus.verified ? (
            <p className="muted small" style={{ margin: "10px 0 0" }}>
              Status: Waiting for first verified sync ({syncStatus.realSnapshotCount} real day(s),{" "}
              {syncStatus.verifiedTokenCount} verified watch token(s)).
            </p>
          ) : null}
        </div>
      </section>

      <SyncHubPanel
        timezone={timezone}
        activeSyncTimeZone={timezone}
        selectedWeek={1}
        isDemoSession={false}
        isDemoLeague={false}
        isSignedInAccount={true}
        inZeroLeagueLaunchpad={true}
        title="Verify Your First Data Source"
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
        busy={busy}
      />
    </div>
  );
}
