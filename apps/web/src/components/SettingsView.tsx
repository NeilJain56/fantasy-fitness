import { LogOut, Shield, Smartphone, UserCheck } from "lucide-react";
import { isNativeApp, type NativePlatformName, type WatchBrandId } from "../lib/native-platform.js";
import type { SyncVerificationStatus } from "../lib/types.js";
import { DataPullCheckCard } from "./DataPullCheckCard.js";
import { MobileAppCallout } from "./MobileAppCallout.js";
import { WatchConnectPanel } from "./WatchConnectPanel.js";

export interface SettingsViewProps {
  displayName: string;
  timezone: string;
  syncStatus: SyncVerificationStatus | null;
  selectedBrand: WatchBrandId;
  onSelectBrand: (brand: WatchBrandId) => void;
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
  lastPullNoData?: boolean | undefined;
  lastPullError?: string | null | undefined;
  onConnectNativeWatch?: (() => Promise<void>) | undefined;
  onSyncNativeWatch?: (() => Promise<void>) | undefined;
  onDisconnectNativeWatch?: (() => Promise<void>) | undefined;
  onOpenNativeHealthSettings?: (() => Promise<void>) | undefined;
  onOpenPrivacyModal: () => void;
  onCheckDataPull: () => Promise<void>;
  onSignOut: () => void;
  busy: boolean;
  /** Optional overrides used for deterministic SSR tests. */
  platformOverride?: NativePlatformName | undefined;
  isNativeOverride?: boolean | undefined;
}

function formatWatchSourceLabel(source: SyncVerificationStatus["activeSource"]): string {
  if (source === "apple_healthkit") return "Apple Health (iOS)";
  if (source === "health_connect") return "Health Connect (Android)";
  return "Managed in Mobile App";
}

export function SettingsView({
  displayName,
  timezone,
  syncStatus,
  selectedBrand,
  onSelectBrand,
  mobileApps,
  nativeWatchState,
  lastPullNoData = false,
  lastPullError = null,
  onConnectNativeWatch,
  onSyncNativeWatch,
  onDisconnectNativeWatch,
  onOpenNativeHealthSettings,
  onOpenPrivacyModal,
  onCheckDataPull,
  onSignOut,
  busy,
  platformOverride,
  isNativeOverride,
}: SettingsViewProps) {
  const native = isNativeOverride ?? isNativeApp();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <DataPullCheckCard
        timezone={timezone}
        selectedBrand={selectedBrand}
        syncStatus={syncStatus}
        checking={busy || Boolean(nativeWatchState?.syncing)}
        lastPullNoData={lastPullNoData}
        lastPullError={lastPullError}
        permissionDenied={Boolean(nativeWatchState?.permissionDenied)}
        onCheckDataPull={onCheckDataPull}
        onOpenHealthSettings={onOpenNativeHealthSettings}
      />

      {native ? (
        <WatchConnectPanel
          title="Manage Watch Connection"
          timezone={timezone}
          selectedBrand={selectedBrand}
          onSelectBrand={onSelectBrand}
          mobileApps={mobileApps}
          nativeWatchState={nativeWatchState}
          onConnectNativeWatch={onConnectNativeWatch}
          onSyncNativeWatch={onSyncNativeWatch}
          onDisconnectNativeWatch={onDisconnectNativeWatch}
          onOpenNativeHealthSettings={onOpenNativeHealthSettings}
          onOpenPrivacyModal={onOpenPrivacyModal}
          busy={busy}
          platformOverride={platformOverride}
          isNativeOverride={native}
        />
      ) : (
        <section className="module" aria-label="Mobile app watch connection">
          <div className="module-bar">
            <h2 className="module-bar-title">
              <Smartphone size={16} aria-hidden="true" />
              Mobile App Watch Connection
            </h2>
            <span className="stamp stamp-navy">WEB VIEWER</span>
          </div>
          <div
            className="module-body"
            style={{ display: "flex", flexDirection: "column", gap: "10px" }}
          >
            <div className="settings-status-row">
              <span className="small" style={{ color: "var(--ink-primary)", fontWeight: 600 }}>
                Active source: {formatWatchSourceLabel(syncStatus?.activeSource ?? null)}
              </span>
              {syncStatus?.activeDeviceLabel ? (
                <span className="stamp stamp-dark">{syncStatus.activeDeviceLabel}</span>
              ) : null}
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              Supported watches: <strong>Apple Watch</strong>, <strong>Garmin</strong>,{" "}
              <strong>Pixel Watch</strong>, and <strong>WHOOP</strong> via Apple Health (iOS) or
              Health Connect (Android).
            </p>
            <MobileAppCallout
              compact
              heading="Manage or Switch Your Watch in the Mobile App"
              body="Watch linking runs inside the Fantasy Fitness iOS or Android app. Use Check Data Pull above anytime to verify the latest synced totals on web."
              mobileApps={mobileApps}
            />
          </div>
          <div className="sync-module-footer">
            <span className="small muted">Automatic daily sync · Raw samples stay private.</span>
            <button
              type="button"
              className="link-inline sync-privacy-link"
              onClick={onOpenPrivacyModal}
            >
              <Shield size={13} aria-hidden="true" />
              Privacy &amp; Data Control
            </button>
          </div>
        </section>
      )}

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
