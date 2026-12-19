import { Check, CheckCircle2, Copy, Shield, Smartphone, Ticket, Watch } from "lucide-react";
import { useState } from "react";
import { isNativeApp, type NativePlatformName, type WatchBrandId } from "../lib/native-platform.js";
import type { InvitePreviewResponse, SyncVerificationStatus } from "../lib/types.js";
import { DataPullCheckCard } from "./DataPullCheckCard.js";
import { MobileAppCallout } from "./MobileAppCallout.js";
import { WatchConnectPanel } from "./WatchConnectPanel.js";

export interface SyncOnboardingViewProps {
  displayName: string;
  timezone: string;
  syncStatus: SyncVerificationStatus | null;
  selectedBrand: WatchBrandId;
  onSelectBrand: (brand: WatchBrandId) => void;
  pendingJoinCode: string | null;
  invitePreview: InvitePreviewResponse | null;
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
  onContinue?: (() => void) | undefined;
  busy: boolean;
  /** Optional overrides used for deterministic SSR tests. */
  platformOverride?: NativePlatformName | undefined;
  isNativeOverride?: boolean | undefined;
}

export function SyncOnboardingView({
  displayName,
  timezone,
  syncStatus,
  selectedBrand,
  onSelectBrand,
  pendingJoinCode,
  invitePreview,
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
  onContinue,
  busy,
  platformOverride,
  isNativeOverride,
}: SyncOnboardingViewProps) {
  const [inviteCopied, setInviteCopied] = useState(false);
  const native = isNativeOverride ?? isNativeApp();

  function handleCopyInviteCode() {
    if (!pendingJoinCode) return;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(pendingJoinCode).catch(() => undefined);
    }
    setInviteCopied(true);
    setTimeout(() => setInviteCopied(false), 2000);
  }

  if (!native) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
        <section className="module" aria-label="Finish setup in the mobile app">
          <div className="module-bar">
            <h2 className="module-bar-title">
              <Smartphone size={16} aria-hidden="true" />
              Finish Setup in the Mobile App
            </h2>
            <span className="stamp stamp-navy">WEB VIEWER</span>
          </div>
          <div
            className="module-body"
            style={{ display: "flex", flexDirection: "column", gap: "12px" }}
          >
            <ol className="onboarding-stepper" aria-label="Setup steps">
              <li className="onboarding-step is-done">
                <CheckCircle2 size={15} aria-hidden="true" />
                <span>1. Signed in as {displayName}</span>
              </li>
              <li className="onboarding-step is-active">
                <Smartphone size={15} aria-hidden="true" />
                <span>2. Link Watch in Mobile App</span>
              </li>
              <li className="onboarding-step">
                <span>3. View Leagues on Web</span>
              </li>
            </ol>

            <p className="small" style={{ margin: 0, color: "var(--ink-primary)" }}>
              Watch linking runs in the Fantasy Fitness iOS or Android app using Apple Health or
              Health Connect for <strong>Apple Watch</strong>, <strong>Garmin</strong>,{" "}
              <strong>Pixel Watch</strong>, and <strong>WHOOP</strong>. Your daily totals pull
              automatically once a day, then appear here on the web scoreboard.
            </p>

            {pendingJoinCode ? (
              <div className="onboarding-invite-note" role="status">
                <Ticket size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "10px",
                    flexWrap: "wrap",
                    flex: 1,
                  }}
                >
                  <span>
                    Invited to{" "}
                    <strong>
                      {invitePreview?.leagueName ?? "a private Fantasy Fitness league"}
                    </strong>
                    {" · "}
                    Code: <code className="tabular">{pendingJoinCode}</code>
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm mobile-app-callout-btn"
                    onClick={handleCopyInviteCode}
                  >
                    {inviteCopied ? (
                      <Check size={13} aria-hidden="true" />
                    ) : (
                      <Copy size={13} aria-hidden="true" />
                    )}
                    {inviteCopied ? "Copied Code" : "Copy Invite Code"}
                  </button>
                </div>
              </div>
            ) : null}

            <MobileAppCallout
              heading="Download Fantasy Fitness on Your Phone"
              body="Open the mobile app with this same account to connect your watch, create or join a league, and make weekly moves. Come back to web anytime to view live matchups and standings."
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

        <DataPullCheckCard
          title="Already Set Up on Your Phone?"
          idleHint="Open the mobile app with this same account to connect your watch, then tap Check Data Pull anytime to confirm daily stats are flowing in."
          timezone={timezone}
          selectedBrand={selectedBrand}
          syncStatus={syncStatus}
          checking={busy || Boolean(nativeWatchState?.syncing)}
          lastPullNoData={lastPullNoData}
          lastPullError={lastPullError}
          permissionDenied={Boolean(nativeWatchState?.permissionDenied)}
          onCheckDataPull={onCheckDataPull}
          onOpenHealthSettings={onOpenNativeHealthSettings}
          showContinueBar={Boolean(syncStatus?.verified && onContinue)}
          pendingJoinCode={pendingJoinCode}
          onContinue={onContinue}
        />
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="module" aria-label="Onboarding progress">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <Watch size={16} aria-hidden="true" />
            Step 2 of 3 · Connect Your Watch
          </h2>
        </div>
        <div className="module-body">
          <ol className="onboarding-stepper" aria-label="Setup steps">
            <li className="onboarding-step is-done">
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>1. Signed in as {displayName}</span>
            </li>
            <li className="onboarding-step is-active">
              <Watch size={15} aria-hidden="true" />
              <span>2. Connect Your Watch</span>
            </li>
            <li className="onboarding-step">
              <span>3. My Leagues</span>
            </li>
          </ol>

          <p className="small" style={{ margin: "12px 0 0", color: "var(--ink-primary)" }}>
            Link Apple Watch, Garmin, Pixel Watch, or WHOOP via Apple Health (iOS) or Health Connect
            (Android) so your daily totals sync automatically once a day.
          </p>

          {pendingJoinCode ? (
            <div className="onboarding-invite-note" role="status">
              <Ticket size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "10px",
                  flexWrap: "wrap",
                  flex: 1,
                }}
              >
                <span>
                  Invited to{" "}
                  <strong>{invitePreview?.leagueName ?? "a private Fantasy Fitness league"}</strong>
                  {" · "}
                  Code: <code className="tabular">{pendingJoinCode}</code>
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleCopyInviteCode}
                >
                  {inviteCopied ? (
                    <Check size={13} aria-hidden="true" />
                  ) : (
                    <Copy size={13} aria-hidden="true" />
                  )}
                  {inviteCopied ? "Copied Code" : "Copy Invite Code"}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <WatchConnectPanel
        title="Choose Your Watch"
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
        showContinueBar={Boolean(syncStatus?.verified && onContinue)}
        pendingJoinCode={pendingJoinCode}
        onContinue={onContinue}
      />
    </div>
  );
}
