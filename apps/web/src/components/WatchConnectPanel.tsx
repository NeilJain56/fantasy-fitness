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
import { useMockWatchHandler } from "../lib/mock-watch.js";
import { formatLocalDateTime } from "../lib/mvp-helpers.js";
import {
  getNativePlatform,
  isNativeApp,
  type NativePlatformName,
  resolveSafeExternalUrl,
  type WatchBrandId,
} from "../lib/native-platform.js";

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
}

interface WatchBrandMeta {
  id: WatchBrandId;
  name: string;
  hubHint: string;
}

const WATCH_BRANDS: readonly WatchBrandMeta[] = [
  { id: "apple_watch", name: "Apple Watch", hubHint: "via Apple Health (iOS)" },
  { id: "garmin", name: "Garmin", hubHint: "via Garmin Connect" },
  { id: "pixel_watch", name: "Pixel Watch", hubHint: "via Health Connect (Android)" },
  { id: "whoop", name: "WHOOP", hubHint: "via WHOOP app sharing" },
];

function renderBrandIcon(id: WatchBrandId) {
  switch (id) {
    case "apple_watch":
      return <Watch size={16} aria-hidden="true" />;
    case "garmin":
      return <Activity size={16} aria-hidden="true" />;
    case "pixel_watch":
      return <Watch size={16} aria-hidden="true" />;
    case "whoop":
      return <HeartPulse size={16} aria-hidden="true" />;
  }
}

function getSetupInstruction(
  brand: WatchBrandId,
  platform: NativePlatformName,
  isConnected: boolean,
): string {
  const actionLabel = isConnected ? "Sync Now" : "Connect";
  if (brand === "apple_watch") {
    if (platform === "android") {
      return "Apple Watch pairs with iPhone. Sign in to the Fantasy Fitness iOS app to link Apple Health.";
    }
    return isConnected
      ? "Apple Health is linked. We pull your daily totals once a day automatically, or tap Sync Now below."
      : "Tap Connect to authorize Apple Health. We pull your daily totals once a day automatically.";
  }
  if (brand === "pixel_watch") {
    if (platform === "ios") {
      return "Pixel Watch pairs with Android. Sign in to the Fantasy Fitness Android app to link Health Connect.";
    }
    return `Confirm syncing is on in the Pixel Watch companion app → Health Connect, then tap ${actionLabel} below.`;
  }
  if (brand === "garmin") {
    return `Enable Apple Health (or Health Connect) inside Garmin Connect, then tap ${actionLabel} below.`;
  }
  return `Enable Apple Health (or Health Connect) in WHOOP (keep Steps on so daily steps count too), then tap ${actionLabel} below.`;
}

export function WatchConnectPanel({
  title = "Select Your Watch",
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
}: WatchConnectPanelProps) {
  const native = isNativeOverride ?? isNativeApp();
  const platform: NativePlatformName = platformOverride ?? getNativePlatform();
  const isConnected = Boolean(nativeWatchState?.connected);
  const isBusy = busy || Boolean(nativeWatchState?.syncing);
  const mockWatchHandler = useMockWatchHandler();

  const isBrandMismatch =
    native &&
    ((selectedBrand === "apple_watch" && platform === "android") ||
      (selectedBrand === "pixel_watch" && platform === "ios"));

  const iosAppUrl = mobileApps?.iosAppUrl ? resolveSafeExternalUrl(mobileApps.iosAppUrl) : null;
  const androidAppUrl = mobileApps?.androidAppUrl
    ? resolveSafeExternalUrl(mobileApps.androidAppUrl)
    : null;

  const selectedMeta = WATCH_BRANDS.find((b) => b.id === selectedBrand) ?? WATCH_BRANDS[0];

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
        ) : native ? (
          <span className="stamp stamp-dark">
            {platform === "ios" ? "APPLE HEALTH" : "HEALTH CONNECT"}
          </span>
        ) : (
          <span className="stamp stamp-dark">MOBILE APP LINKING</span>
        )}
      </div>

      <div
        className="module-body"
        style={{ display: "flex", flexDirection: "column", gap: "12px" }}
      >
        <fieldset className="watch-brand-grid" aria-label="Supported watches">
          {WATCH_BRANDS.map((brand) => {
            const isSelected = brand.id === selectedBrand;
            const showConnected = isSelected && isConnected && native;
            return (
              <button
                key={brand.id}
                type="button"
                className={`watch-brand-card${isSelected ? " is-selected" : ""}${showConnected ? " is-connected" : ""}`}
                aria-pressed={isSelected}
                onClick={() => onSelectBrand(brand.id)}
              >
                <div className="watch-brand-head">
                  <div className="watch-brand-identity">
                    <span className="watch-brand-icon">{renderBrandIcon(brand.id)}</span>
                    <span className="watch-brand-name">{brand.name}</span>
                  </div>
                  {showConnected ? (
                    <span className="stamp stamp-turf">LINKED</span>
                  ) : isSelected ? (
                    <span className="stamp stamp-navy">SELECTED</span>
                  ) : null}
                </div>
                <p className="watch-brand-hint">{brand.hubHint}</p>
              </button>
            );
          })}
        </fieldset>

        <div className="watch-setup-strip">
          {native ? (
            <>
              <div className="watch-setup-copy">
                <strong style={{ fontSize: "0.88rem" }}>
                  {selectedMeta?.name ?? "Watch"} Setup
                </strong>
                <p className="small" style={{ margin: "2px 0 0", color: "var(--ink-secondary)" }}>
                  {getSetupInstruction(selectedBrand, platform, isConnected)}
                </p>
                {nativeWatchState?.lastSyncedAt ? (
                  <p className="watch-brand-sync tabular" style={{ marginTop: "4px" }}>
                    Last pulled {formatLocalDateTime(nativeWatchState.lastSyncedAt, timezone)}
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
                      {nativeWatchState?.syncing
                        ? "Connecting..."
                        : `Connect ${platform === "ios" ? "Apple Health" : "Health Connect"}`}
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
                  <strong style={{ fontSize: "0.88rem" }}>
                    Link {selectedMeta?.name ?? "your watch"} in the Mobile App
                  </strong>
                </div>
                <p className="small" style={{ margin: "4px 0 0", color: "var(--ink-secondary)" }}>
                  Watch linking runs inside the Fantasy Fitness mobile app via Apple Health (iOS) or
                  Health Connect (Android). Once linked on your phone, your daily totals sync here
                  automatically.
                </p>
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
                  Mobile beta builds are distributed directly to invited league members.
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
      </div>

      <div className="sync-module-footer">
        <span className="small muted">Automatic daily sync · Raw samples stay private.</span>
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
