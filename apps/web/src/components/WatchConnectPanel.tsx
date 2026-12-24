import {
  Activity,
  CheckCircle2,
  ExternalLink,
  HeartPulse,
  RefreshCw,
  Shield,
  Smartphone,
  Unlink,
  Watch,
} from "lucide-react";
import type { ReactNode } from "react";
import { useMockWatchHandler } from "../lib/mock-watch.js";
import { formatLocalDateTime } from "../lib/mvp-helpers.js";
import {
  getNativePlatform,
  isNativeApp,
  type NativePlatformName,
  resolveSafeExternalUrl,
  type WatchBrandId,
} from "../lib/native-platform.js";
import {
  connectButtonLabel,
  isBrandComingSoon,
  isBrandPlatformMismatch,
  watchBrandName,
  watchBrandsFor,
  watchSetupTip,
} from "../lib/watch-brands.js";

export interface WatchConnectPanelProps {
  title?: string | undefined;
  timezone: string;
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
  onConnectNativeWatch?: (() => Promise<void>) | undefined;
  onSyncNativeWatch?: (() => Promise<void>) | undefined;
  onDisconnectNativeWatch?: (() => Promise<void>) | undefined;
  onOpenNativeHealthSettings?: (() => Promise<void>) | undefined;
  onOpenPrivacyModal?: (() => void) | undefined;
  busy?: boolean | undefined;
  /** Optional override used for deterministic SSR tests. */
  platformOverride?: NativePlatformName | undefined;
  isNativeOverride?: boolean | undefined;
  /** Sync results, shown under the Sync Now / Disconnect row. */
  children?: ReactNode;
}

function renderBrandIcon(id: WatchBrandId) {
  switch (id) {
    case "apple_watch":
      return <Watch size={18} aria-hidden="true" />;
    case "garmin":
      return <Activity size={18} aria-hidden="true" />;
    case "pixel_watch":
      return <Watch size={18} aria-hidden="true" />;
    case "whoop":
      return <HeartPulse size={18} aria-hidden="true" />;
  }
}

export function WatchConnectPanel({
  title = "Your watch",
  timezone,
  selectedBrand,
  onSelectBrand,
  mobileApps,
  nativeWatchState,
  onConnectNativeWatch,
  onSyncNativeWatch,
  onDisconnectNativeWatch,
  onOpenNativeHealthSettings,
  onOpenPrivacyModal,
  busy = false,
  platformOverride,
  isNativeOverride,
  children,
}: WatchConnectPanelProps) {
  const native = isNativeOverride ?? isNativeApp();
  const platform: NativePlatformName = platformOverride ?? getNativePlatform();
  const isConnected = Boolean(nativeWatchState?.connected);
  const isBusy = busy || Boolean(nativeWatchState?.syncing);
  const mockWatchHandler = useMockWatchHandler();

  const isBrandMismatch = native && isBrandPlatformMismatch(selectedBrand, platform);

  const iosAppUrl = mobileApps?.iosAppUrl ? resolveSafeExternalUrl(mobileApps.iosAppUrl) : null;
  const androidAppUrl = mobileApps?.androidAppUrl
    ? resolveSafeExternalUrl(mobileApps.androidAppUrl)
    : null;

  const selectedName = watchBrandName(selectedBrand);

  return (
    <section className="module" aria-label={title}>
      <div className="module-bar">
        <h2 className="module-bar-title">
          <Watch size={16} aria-hidden="true" />
          {title}
        </h2>
        {native && isConnected ? (
          <span className="stamp stamp-turf">
            <CheckCircle2 size={12} aria-hidden="true" />
            CONNECTED
          </span>
        ) : null}
      </div>

      <div
        className="module-body"
        style={{ display: "flex", flexDirection: "column", gap: "12px" }}
      >
        <fieldset className="watch-brand-grid" aria-label="Supported watches">
          {watchBrandsFor(platform).map((brand) => {
            const isSelected = brand.id === selectedBrand;
            const showConnected = isSelected && isConnected && native;
            const soon = isBrandComingSoon(brand.id, platform);
            return (
              <button
                key={brand.id}
                type="button"
                className={`watch-brand-card${isSelected ? " is-selected" : ""}${showConnected ? " is-connected" : ""}${soon ? " is-coming-soon" : ""}`}
                aria-pressed={isSelected}
                disabled={soon}
                onClick={() => onSelectBrand(brand.id)}
              >
                <span className="watch-brand-icon">{renderBrandIcon(brand.id)}</span>
                <span className="watch-brand-name">{brand.name}</span>
                {soon ? <span className="brand-coming-soon">Coming soon</span> : null}
                {isSelected ? (
                  <CheckCircle2 size={16} aria-hidden="true" className="watch-brand-check" />
                ) : null}
              </button>
            );
          })}
        </fieldset>

        <div className="watch-setup-strip">
          {native ? (
            <>
              <div className="watch-setup-copy">
                <p className="small" style={{ margin: 0, color: "var(--ink-secondary)" }}>
                  {watchSetupTip(selectedBrand, platform)}
                </p>
                {nativeWatchState?.lastSyncedAt ? (
                  <p className="watch-brand-sync tabular" style={{ marginTop: "4px" }}>
                    Last synced {formatLocalDateTime(nativeWatchState.lastSyncedAt, timezone)}
                  </p>
                ) : null}
                {nativeWatchState?.availabilityReason ? (
                  <p className="small" style={{ margin: "4px 0 0", color: "var(--broadcast-red)" }}>
                    {nativeWatchState.availabilityReason}
                  </p>
                ) : null}
              </div>

              {!isBrandMismatch ? (
                <div className="watch-setup-actions">
                  {isConnected ? (
                    <>
                      {onSyncNativeWatch ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={isBusy}
                          onClick={() => void onSyncNativeWatch()}
                        >
                          <RefreshCw size={14} aria-hidden="true" />
                          {nativeWatchState?.syncing ? "Syncing..." : "Sync Now"}
                        </button>
                      ) : null}
                      {onDisconnectNativeWatch ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={isBusy}
                          onClick={() => void onDisconnectNativeWatch()}
                        >
                          <Unlink size={14} aria-hidden="true" />
                          Disconnect
                        </button>
                      ) : null}
                    </>
                  ) : onConnectNativeWatch ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={isBusy}
                      onClick={() => void onConnectNativeWatch()}
                    >
                      <Watch size={14} aria-hidden="true" />
                      {nativeWatchState?.syncing ? "Connecting..." : connectButtonLabel(platform)}
                    </button>
                  ) : null}

                  {nativeWatchState?.permissionDenied &&
                  platform === "android" &&
                  onOpenNativeHealthSettings ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={isBusy}
                      onClick={() => void onOpenNativeHealthSettings()}
                    >
                      Open Health Settings
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <div className="watch-web-callout">
              <div className="watch-setup-copy">
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <Smartphone size={15} color="var(--navy)" aria-hidden="true" />
                  <strong style={{ fontSize: "0.88rem" }}>Connect {selectedName} in the app</strong>
                </div>
              </div>
              {iosAppUrl || androidAppUrl ? (
                <div className="watch-setup-actions">
                  {iosAppUrl ? (
                    <a
                      href={iosAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary btn-sm"
                    >
                      Get iOS App
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  ) : null}
                  {androidAppUrl ? (
                    <a
                      href={androidAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-secondary btn-sm"
                    >
                      Get Android App
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
              ) : (
                <p className="small muted" style={{ margin: "6px 0 0" }}>
                  The app is invite-only for now.
                </p>
              )}
              {mockWatchHandler ? (
                <div className="watch-setup-actions" style={{ marginTop: "8px" }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    data-testid="mock-watch-sync"
                    disabled={isBusy}
                    onClick={() => void mockWatchHandler()}
                  >
                    Load sample watch data (testing only)
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </div>
        {children}
      </div>

      <div className="sync-module-footer">
        <span className="small muted">Syncs automatically through the day.</span>
        {onOpenPrivacyModal ? (
          <button
            type="button"
            className="link-inline sync-privacy-link"
            onClick={onOpenPrivacyModal}
          >
            <Shield size={13} aria-hidden="true" />
            Privacy &amp; Data Control
          </button>
        ) : null}
      </div>
    </section>
  );
}
