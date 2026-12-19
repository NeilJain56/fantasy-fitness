import { LogOut, Shield, Smartphone, Trash2, UserCheck } from "lucide-react";
import { useState } from "react";
import { isNativeApp, type NativePlatformName, type WatchBrandId } from "../lib/native-platform.js";
import type { BlockedUserRecord, SyncVerificationStatus } from "../lib/types.js";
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
  blockedUsers?: BlockedUserRecord[] | undefined;
  onUnmuteUser?: ((blockedUid: string) => Promise<void>) | undefined;
  onDeleteAccount?: (() => Promise<boolean>) | undefined;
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
  blockedUsers = [],
  onUnmuteUser,
  onDeleteAccount,
  busy,
  platformOverride,
  isNativeOverride,
}: SettingsViewProps) {
  const native = isNativeOverride ?? isNativeApp();
  const [deleteStepOpen, setDeleteStepOpen] = useState<boolean>(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState<string>("");
  const canDeleteAccount = deleteConfirmText.trim().toUpperCase() === "DELETE ACCOUNT";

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
        <div
          className="module-body"
          style={{ display: "flex", flexDirection: "column", gap: "14px" }}
        >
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

          {blockedUsers.length > 0 ? (
            <div
              style={{
                paddingTop: "12px",
                borderTop: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: "8px",
              }}
            >
              <strong style={{ fontSize: "0.85rem" }}>Muted Managers</strong>
              {blockedUsers.map((u) => (
                <div
                  key={u.blockedUid}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "8px",
                    flexWrap: "wrap",
                  }}
                >
                  <span className="small">{u.displayName}</span>
                  {onUnmuteUser ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => void onUnmuteUser(u.blockedUid)}
                    >
                      Unmute
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          {onDeleteAccount ? (
            <div className="danger-zone" style={{ marginTop: 0 }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "10px",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <strong style={{ fontSize: "0.88rem", color: "var(--broadcast-red)" }}>
                    Delete Account
                  </strong>
                  <div className="small muted">
                    Permanently deletes your account, sign-in record, leagues you own solo, chat
                    messages, watch tokens, and synced health data.
                  </div>
                </div>
                {!deleteStepOpen ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={busy}
                    onClick={() => setDeleteStepOpen(true)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    Delete Account
                  </button>
                ) : null}
              </div>

              {deleteStepOpen ? (
                <div
                  style={{
                    marginTop: "10px",
                    paddingTop: "10px",
                    borderTop: "1px solid rgba(204, 0, 0, 0.25)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                  }}
                >
                  <label htmlFor="confirm-delete-account-input" className="field-label">
                    Type DELETE ACCOUNT to confirm permanent account deletion
                  </label>
                  <div
                    style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}
                  >
                    <input
                      id="confirm-delete-account-input"
                      type="text"
                      className="input"
                      style={{ flex: "1 1 200px" }}
                      disabled={busy}
                      value={deleteConfirmText}
                      onChange={(e) => setDeleteConfirmText(e.target.value)}
                      placeholder="DELETE ACCOUNT"
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      className="btn btn-red btn-sm"
                      disabled={busy || !canDeleteAccount}
                      onClick={() => {
                        void onDeleteAccount().then((ok) => {
                          if (ok) {
                            setDeleteStepOpen(false);
                            setDeleteConfirmText("");
                          }
                        });
                      }}
                    >
                      Permanently Delete Account
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => {
                        setDeleteStepOpen(false);
                        setDeleteConfirmText("");
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <div
            className="small muted"
            style={{
              paddingTop: "10px",
              borderTop: "1px solid var(--border-subtle)",
              display: "flex",
              gap: "12px",
              flexWrap: "wrap",
            }}
          >
            <a href="https://fantasyfitness.club/support" target="_blank" rel="noopener noreferrer">
              Support
            </a>
            <a href="https://fantasyfitness.club/privacy" target="_blank" rel="noopener noreferrer">
              Privacy Policy
            </a>
            <a href="https://fantasyfitness.club/terms" target="_blank" rel="noopener noreferrer">
              Terms of Service
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
