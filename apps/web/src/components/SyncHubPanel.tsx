import {
  type ParsedHealthImportBatch,
  type ParsedHealthImportResult,
  parseHealthImportText,
} from "@fantasy-fitness/connectors/import-parser";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  KeyRound,
  Link2,
  PlusCircle,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Watch,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  formatCalendarDate,
  formatLocalDateTime,
  getTodayLocalDate,
  hoursMinutesToSleepMinutes,
  sleepMinutesToHoursMinutes,
} from "../lib/mvp-helpers.js";
import {
  getNativePlatform,
  getPublicAppOrigin,
  isNativeApp,
  openExternalUrl,
  resolveSafeExternalUrl,
} from "../lib/native-platform.js";
import type { IngestTokenSummary, OAuthConnectionSummary, OAuthProvider } from "../lib/types.js";
import { formatSleepDuration } from "./TeamShield.js";

interface StudioPresetTile {
  id: string;
  label: string;
  summary: string;
  steps: number;
  sleepMinutes: number;
  zone2Minutes: number;
  activeMinutes: number;
  workoutMinutes: number;
}

const STUDIO_CHECKIN_TILES: readonly StudioPresetTile[] = [
  {
    id: "strength",
    label: "Strength / Lifting",
    summary: "45m workout · 45m active · 2,500 steps",
    steps: 2500,
    sleepMinutes: 450,
    zone2Minutes: 10,
    activeMinutes: 45,
    workoutMinutes: 45,
  },
  {
    id: "yoga",
    label: "Yoga / Mobility",
    summary: "45m workout · 35m active · 15m Z2",
    steps: 2000,
    sleepMinutes: 465,
    zone2Minutes: 15,
    activeMinutes: 35,
    workoutMinutes: 45,
  },
  {
    id: "cycling",
    label: "Spin / Cycling",
    summary: "45m workout · 45m active · 30m Z2",
    steps: 3500,
    sleepMinutes: 440,
    zone2Minutes: 30,
    activeMinutes: 45,
    workoutMinutes: 45,
  },
  {
    id: "hiit",
    label: "HIIT / Bootcamp",
    summary: "40m workout · 40m active · 20m Z2",
    steps: 4500,
    sleepMinutes: 440,
    zone2Minutes: 20,
    activeMinutes: 40,
    workoutMinutes: 40,
  },
  {
    id: "run",
    label: "Run / Walk (5K)",
    summary: "35m workout · 25m Z2 · 6,500 steps",
    steps: 6500,
    sleepMinutes: 450,
    zone2Minutes: 25,
    activeMinutes: 35,
    workoutMinutes: 35,
  },
  {
    id: "recovery",
    label: "Steps & Sleep Day",
    summary: "8,500 steps · 7h 30m sleep · 25m active",
    steps: 8500,
    sleepMinutes: 450,
    zone2Minutes: 15,
    activeMinutes: 25,
    workoutMinutes: 0,
  },
];

export interface LoadedCheckInDay {
  seq: number;
  localDate: string;
  steps: number;
  sleepMinutes: number;
  zone2Minutes: number;
  activeMinutes: number;
  workoutMinutes: number;
  vo2Max?: number | undefined;
  restingHr?: number | undefined;
}

export interface SyncHubPanelProps {
  timezone: string;
  activeSyncTimeZone: string;
  dayResetHour?: number | undefined;
  selectedWeek: number;
  isDemoSession: boolean;
  isDemoLeague: boolean;
  isSignedInAccount: boolean;
  inZeroLeagueLaunchpad?: boolean | undefined;
  title?: string | undefined;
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
  onSimulateWatchSync?: ((weekNumber: number) => Promise<void>) | undefined;
  onMintSyncToken: (label: string) => Promise<void>;
  onRevokeSyncToken: (tokenId: string) => Promise<void>;
  onTestSyncToken: (syncToken: string) => Promise<{
    ok: boolean;
    label?: string | undefined;
    checkedAt?: string | undefined;
    error?: string | undefined;
  }>;
  onImportHealthBatches: (batches: ParsedHealthImportBatch[]) => Promise<boolean>;
  onRequireSignIn: () => void;
  loadedDay?: LoadedCheckInDay | null | undefined;
  busy: boolean;
}

export function SyncHubPanel({
  timezone,
  activeSyncTimeZone,
  dayResetHour = 0,
  selectedWeek,
  isDemoSession,
  isDemoLeague,
  isSignedInAccount,
  inZeroLeagueLaunchpad = false,
  title = "Connect Your Gear · Sync Your Way",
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
  onSimulateWatchSync = async () => undefined,
  onMintSyncToken,
  onRevokeSyncToken,
  onTestSyncToken,
  onImportHealthBatches,
  onRequireSignIn,
  loadedDay,
  busy,
}: SyncHubPanelProps) {
  const todayLocal = getTodayLocalDate(activeSyncTimeZone, new Date(), dayResetHour);
  const yesterdayLocal = getTodayLocalDate(
    activeSyncTimeZone,
    new Date(Date.now() - 86_400_000),
    dayResetHour,
  );
  const [localDate, setLocalDate] = useState<string>(todayLocal);
  const [steps, setSteps] = useState<string>("9500");
  const [sleepMinutes, setSleepMinutes] = useState<string>("450");
  const [zone2Minutes, setZone2Minutes] = useState<string>("35");
  const [activeMinutes, setActiveMinutes] = useState<string>("48");
  const [workoutMinutes, setWorkoutMinutes] = useState<string>("35");
  const [vo2Max, setVo2Max] = useState<string>("");
  const [restingHr, setRestingHr] = useState<string>("");

  const [gearDoor, setGearDoor] = useState<"oauth" | "apple-import" | "studio">("oauth");
  const [loggedTileId, setLoggedTileId] = useState<string | null>(null);
  const [tokenLabel, setTokenLabel] = useState<string>("Apple Watch Auto-Sync");
  const [testTokenInput, setTestTokenInput] = useState<string>(freshTokenSecret ?? "");
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    label?: string | undefined;
    checkedAt?: string | undefined;
    error?: string | undefined;
  } | null>(null);
  const [importResult, setImportResult] = useState<ParsedHealthImportResult | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activeTokenCount = tokens.filter((t) => !t.revokedAt).length;
  const oauthConnectedCount = oauthConnections.length;

  useEffect(() => {
    setLocalDate(getTodayLocalDate(activeSyncTimeZone, new Date(), dayResetHour));
  }, [activeSyncTimeZone, dayResetHour]);

  useEffect(() => {
    if (!loadedDay) return;
    setGearDoor("studio");
    setLocalDate(loadedDay.localDate);
    setSteps(String(loadedDay.steps));
    setSleepMinutes(String(loadedDay.sleepMinutes));
    setZone2Minutes(String(loadedDay.zone2Minutes));
    setActiveMinutes(String(loadedDay.activeMinutes));
    setWorkoutMinutes(String(loadedDay.workoutMinutes));
    setVo2Max(loadedDay.vo2Max !== undefined ? String(loadedDay.vo2Max) : "");
    setRestingHr(loadedDay.restingHr !== undefined ? String(loadedDay.restingHr) : "");
    setTimeout(() => {
      const target =
        typeof document !== "undefined" ? document.getElementById("manual-date") : null;
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      target?.focus();
    }, 50);
  }, [loadedDay]);

  useEffect(() => {
    if (freshTokenSecret && !isDemoSession) {
      setTestTokenInput(freshTokenSecret);
      setTestResult(null);
      return;
    }
    setTestTokenInput("");
    setTestResult(null);
  }, [freshTokenSecret, isDemoSession]);

  useEffect(() => {
    if (isDemoSession) {
      setImportResult(null);
      setImportFileName(null);
      setImportError(null);
    }
  }, [isDemoSession]);

  useEffect(() => {
    if (activeTokenCount === 0) {
      setTestResult(null);
      if (!freshTokenSecret) {
        setTestTokenInput("");
      }
    }
  }, [activeTokenCount, freshTokenSecret]);

  const parsedSleepParts = sleepMinutesToHoursMinutes(Number(sleepMinutes) || 0);

  const originBase = getPublicAppOrigin();
  const haeWebhookUrl = `${originBase}/api/ingest/health-auto-export`;
  const shortcutWebhookUrl = `${originBase}/api/ingest/metrics`;

  const shortcutPayloadExample = JSON.stringify(
    {
      source: "apple_shortcut",
      localDate: todayLocal,
      steps: 10450,
      sleepMinutes: 465,
      zone2Minutes: 38,
      activeMinutes: 52,
      workouts: [
        {
          externalId: `hk-run-${todayLocal}`,
          type: "Outdoor Run",
          startedAt: `${todayLocal}T07:15:00-05:00`,
          durationSec: 2100,
          zone2Minutes: 38,
        },
      ],
    },
    null,
    2,
  );

  async function handleCopy(label: string, text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setCopiedKey(label);
    setTimeout(() => setCopiedKey((prev) => (prev === label ? null : prev)), 1800);
  }

  function renderOAuthProviderCard(provider: OAuthProvider, label: string, subtitle: string) {
    const conn = oauthConnections.find((c) => c.provider === provider);
    const enabled = oauthAvailable[provider];
    return (
      <div key={provider} className="gear-provider-row">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <strong style={{ fontSize: "0.94rem" }}>{label}</strong>
            {conn ? (
              <span className="stamp stamp-turf">CONNECTED</span>
            ) : !enabled && isSignedInAccount ? (
              <span className="stamp stamp-upcoming">Admin setup pending</span>
            ) : (
              <span className="stamp stamp-navy">1-CLICK SYNC</span>
            )}
          </div>
          <div className="small muted" style={{ marginTop: "3px" }}>
            {conn
              ? conn.lastSyncedAt
                ? `Last synced ${formatLocalDateTime(conn.lastSyncedAt, timezone)}`
                : `Connected ${formatLocalDateTime(conn.connectedAt, timezone)}`
              : subtitle}
          </div>
        </div>

        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {!isSignedInAccount ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={onRequireSignIn}>
              Sign In to Connect
            </button>
          ) : conn ? (
            <>
              <button
                type="button"
                className="btn btn-turf btn-sm"
                disabled={busy}
                onClick={() => void onSyncOAuthProvider(provider)}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Sync Now
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={busy}
                onClick={() => void onDisconnectOAuthProvider(provider)}
              >
                Disconnect
              </button>
            </>
          ) : enabled ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => void onStartOAuthConnect(provider)}
            >
              <Link2 size={14} aria-hidden="true" />
              Connect {label}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setGearDoor("apple-import")}
            >
              Use File Import
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <section className="module" aria-label="Connect your gear sync hub">
      <div className="module-bar">
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <h2 className="module-bar-title">
            <Watch size={16} aria-hidden="true" />
            {title}
          </h2>
          {nativeWatchState?.connected || oauthConnectedCount > 0 ? (
            <span className="stamp stamp-turf">GEAR CONNECTED</span>
          ) : testResult?.ok || tokens.some((t) => !t.revokedAt && Boolean(t.lastUsedAt)) ? (
            <span className="stamp stamp-turf">SYNC VERIFIED</span>
          ) : activeTokenCount > 0 ? (
            <span className="stamp stamp-navy">AUTO-SYNC READY</span>
          ) : (
            <span className="stamp stamp-correcting">CHOOSE A DOOR</span>
          )}
        </div>
        {(isDemoSession || isDemoLeague) && !inZeroLeagueLaunchpad ? (
          <button
            type="button"
            className="btn btn-turf btn-sm"
            disabled={busy}
            onClick={() => void onSimulateWatchSync(selectedWeek)}
          >
            <Sparkles size={14} aria-hidden="true" />
            Simulate Watch Sync
          </button>
        ) : null}
      </div>
      <div className="module-subbar">
        <span>
          Pick the option that fits your watch or workout style — verified watch sync outranks
          manual fills automatically.
        </span>
        <button type="button" className="link-inline" onClick={onOpenPrivacyModal}>
          <Shield size={13} aria-hidden="true" />
          How your health data stays private
        </button>
      </div>

      <div
        className="module-body"
        style={{ display: "flex", flexDirection: "column", gap: "14px" }}
      >
        {(() => {
          const nativeMode = isNativeApp();
          const platform = getNativePlatform();
          const isConnected = Boolean(nativeWatchState?.connected);
          const isSyncing = Boolean(nativeWatchState?.syncing);
          const isDenied = Boolean(nativeWatchState?.permissionDenied);
          const syncTz = activeSyncTimeZone;
          const lastSyncLabel = nativeWatchState?.lastSyncedAt
            ? `Last synced ${formatLocalDateTime(nativeWatchState.lastSyncedAt, syncTz)}`
            : isConnected
              ? "Connected · waiting for first sync"
              : null;
          const iosStoreUrl = mobileApps?.iosAppUrl ?? null;
          const androidStoreUrl = mobileApps?.androidAppUrl ?? null;
          const prefersAndroid =
            typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
          const garminAppUrl = prefersAndroid
            ? (androidStoreUrl ?? iosStoreUrl)
            : (iosStoreUrl ?? androidStoreUrl);
          const iosRecoveryCopy =
            "Access turned off. Open Settings → Health → Data Access → Fantasy Fitness and allow Steps, Sleep, and Workouts.";
          const androidRecoveryCopy =
            "Access turned off. Open Health Connect → App permissions → Fantasy Fitness and allow Steps, Sleep, and Exercise.";

          const renderStoreLink = (url: string, label: string) => {
            const safeUrl = resolveSafeExternalUrl(url);
            if (!safeUrl) return null;
            return (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm"
                onClick={(e) => {
                  if (nativeMode) {
                    e.preventDefault();
                    void openExternalUrl(safeUrl).catch(() => undefined);
                  }
                }}
              >
                {label}
              </a>
            );
          };

          type BrandCard = {
            id: "apple-watch" | "garmin" | "pixel-watch";
            name: string;
            hint: string;
            stampClass: string;
            stampLabel: string;
            connected: boolean;
            lastSyncedLabel: string | null;
            permissionDenied: boolean;
            recoveryCopy: string | null;
            actions: ReturnType<typeof renderStoreLink> | null;
            nativeSupportsDirect: boolean;
            secondaryAction?: { label: string; onClick: () => void } | undefined;
          };

          const brands: BrandCard[] = [
            {
              id: "apple-watch",
              name: "Apple Watch",
              hint: nativeMode
                ? platform === "ios"
                  ? "Reads steps, sleep, and workouts directly from Apple Health."
                  : "Requires iPhone. Use Strava or file import on Android."
                : iosStoreUrl
                  ? "Best on the iOS app for automatic daily Apple Health sync."
                  : "Automatic daily sync with Apple Shortcuts or a health export file.",
              stampClass:
                nativeMode && platform === "ios" && isConnected
                  ? "stamp stamp-turf"
                  : nativeMode && platform === "android"
                    ? "stamp stamp-upcoming"
                    : "stamp stamp-navy",
              stampLabel:
                nativeMode && platform === "ios"
                  ? isConnected
                    ? "CONNECTED"
                    : "1-TAP SETUP"
                  : nativeMode && platform === "android"
                    ? "IPHONE ONLY"
                    : iosStoreUrl
                      ? "IOS APP"
                      : "FILE / SHORTCUT",
              connected: nativeMode && platform === "ios" && isConnected,
              lastSyncedLabel: nativeMode && platform === "ios" ? lastSyncLabel : null,
              permissionDenied: nativeMode && platform === "ios" && isDenied,
              recoveryCopy: platform === "ios" ? iosRecoveryCopy : null,
              actions:
                !nativeMode && iosStoreUrl ? renderStoreLink(iosStoreUrl, "Open in iOS App") : null,
              nativeSupportsDirect: nativeMode && platform === "ios",
              secondaryAction:
                !nativeMode || platform !== "ios"
                  ? {
                      label:
                        nativeMode && platform === "android"
                          ? "Use Strava / Import"
                          : iosStoreUrl
                            ? "Use Shortcut / Import"
                            : "Set Up Apple Watch",
                      onClick: () => setGearDoor("apple-import"),
                    }
                  : undefined,
            },
            {
              id: "garmin",
              name: "Garmin",
              hint: nativeMode
                ? platform === "ios"
                  ? "Via Apple Health — turn on Garmin Connect sharing once."
                  : "Via Health Connect — turn on Garmin Connect sharing once."
                : garminAppUrl
                  ? "Syncs automatically through Apple Health or Health Connect in the mobile app."
                  : "Upload a Garmin activity export or link Strava for automatic sync.",
              stampClass: nativeMode && isConnected ? "stamp stamp-turf" : "stamp stamp-navy",
              stampLabel: nativeMode
                ? isConnected
                  ? "CONNECTED"
                  : "1-TAP SETUP"
                : garminAppUrl
                  ? "MOBILE APP"
                  : "EASY IMPORT",
              connected: nativeMode && isConnected,
              lastSyncedLabel: nativeMode ? lastSyncLabel : null,
              permissionDenied: nativeMode && isDenied,
              recoveryCopy: platform === "ios" ? iosRecoveryCopy : androidRecoveryCopy,
              actions:
                !nativeMode && garminAppUrl
                  ? renderStoreLink(
                      garminAppUrl,
                      prefersAndroid && androidStoreUrl
                        ? "Open in Android App"
                        : iosStoreUrl
                          ? "Open in iOS App"
                          : "Open in Android App",
                    )
                  : null,
              nativeSupportsDirect: nativeMode,
              secondaryAction: !nativeMode
                ? {
                    label: oauthAvailable.strava ? "Connect via Strava" : "Upload Garmin File",
                    onClick: () => setGearDoor(oauthAvailable.strava ? "oauth" : "apple-import"),
                  }
                : undefined,
            },
            {
              id: "pixel-watch",
              name: "Pixel Watch",
              hint: nativeMode
                ? platform === "android"
                  ? "Reads steps, sleep, and workouts directly from Health Connect."
                  : "On iPhone, connect your Fitbit account for automatic Pixel Watch sync."
                : androidStoreUrl
                  ? "Best on the Android app for automatic daily Health Connect sync."
                  : "Connect your Fitbit account or upload an activity file.",
              stampClass:
                nativeMode && platform === "android" && isConnected
                  ? "stamp stamp-turf"
                  : "stamp stamp-navy",
              stampLabel:
                nativeMode && platform === "android"
                  ? isConnected
                    ? "CONNECTED"
                    : "1-TAP SETUP"
                  : androidStoreUrl
                    ? "ANDROID APP"
                    : oauthAvailable.fitbit
                      ? "FITBIT SYNC"
                      : "VIA FITBIT",
              connected: nativeMode && platform === "android" && isConnected,
              lastSyncedLabel: nativeMode && platform === "android" ? lastSyncLabel : null,
              permissionDenied: nativeMode && platform === "android" && isDenied,
              recoveryCopy: platform === "android" ? androidRecoveryCopy : null,
              actions:
                !nativeMode && androidStoreUrl
                  ? renderStoreLink(androidStoreUrl, "Open in Android App")
                  : null,
              nativeSupportsDirect: nativeMode && platform === "android",
              secondaryAction:
                !nativeMode || platform !== "android"
                  ? {
                      label: oauthAvailable.fitbit ? "Connect via Fitbit" : "Open Sync Options",
                      onClick: () => setGearDoor("oauth"),
                    }
                  : undefined,
            },
          ];

          return (
            <>
              <fieldset className="watch-brand-grid">
                <legend className="sr-only">Connect your watch</legend>
                {brands.map((brand) => (
                  <div
                    key={brand.id}
                    className={`watch-brand-card${brand.connected ? " is-connected" : ""}`}
                  >
                    <div className="watch-brand-head">
                      <div className="watch-brand-identity">
                        <span className="watch-brand-icon" aria-hidden="true">
                          <Watch size={18} />
                        </span>
                        <h3 className="watch-brand-name">{brand.name}</h3>
                      </div>
                      <span className={brand.stampClass}>{brand.stampLabel}</span>
                    </div>
                    <p className="watch-brand-hint">{brand.hint}</p>
                    {brand.lastSyncedLabel ? (
                      <p className="watch-brand-sync tabular">{brand.lastSyncedLabel}</p>
                    ) : null}
                    {brand.permissionDenied && brand.recoveryCopy ? (
                      <div className="watch-permission-tip" role="alert">
                        <span>{brand.recoveryCopy}</span>
                        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                          {platform === "android" && onOpenNativeHealthSettings ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => void onOpenNativeHealthSettings()}
                            >
                              Open Settings
                            </button>
                          ) : null}
                          {onConnectNativeWatch ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy || isSyncing}
                              onClick={() => void onConnectNativeWatch()}
                            >
                              Retry
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                    <div className="watch-brand-actions">
                      {brand.nativeSupportsDirect ? (
                        brand.connected ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-turf btn-sm"
                              disabled={busy || isSyncing}
                              onClick={() => void onSyncNativeWatch?.()}
                            >
                              <RefreshCw size={13} aria-hidden="true" />
                              {isSyncing ? "Syncing..." : "Sync Now"}
                            </button>
                            {onDisconnectNativeWatch ? (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                disabled={busy || isSyncing}
                                onClick={() => void onDisconnectNativeWatch()}
                              >
                                Disconnect
                              </button>
                            ) : null}
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busy || isSyncing}
                            onClick={() => void onConnectNativeWatch?.()}
                          >
                            {isSyncing ? "Connecting..." : `Connect ${brand.name}`}
                          </button>
                        )
                      ) : (
                        <>
                          {brand.actions}
                          {brand.secondaryAction ? (
                            <button
                              type="button"
                              className={`btn ${brand.actions ? "btn-secondary" : "btn-primary"} btn-sm`}
                              onClick={brand.secondaryAction.onClick}
                            >
                              {brand.secondaryAction.label}
                            </button>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </fieldset>
              <div className="sync-divider-label">More sync options</div>
            </>
          );
        })()}

        <div className="watch-tabs" role="tablist" aria-label="Choose how to sync activity">
          <button
            type="button"
            role="tab"
            aria-selected={gearDoor === "oauth"}
            className="watch-tab"
            onClick={() => setGearDoor("oauth")}
          >
            <span className="watch-tab-head">
              <span>1. 1-Click Cloud Sync</span>
              <span className="stamp stamp-turf">EASIEST</span>
            </span>
            <span className="watch-tab-sub">Strava &amp; Fitbit · automatic daily sync</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={gearDoor === "apple-import"}
            className="watch-tab"
            onClick={() => setGearDoor("apple-import")}
          >
            <span className="watch-tab-head">
              <span>2. Apple Watch &amp; File Import</span>
            </span>
            <span className="watch-tab-sub">
              iPhone Shortcut + Garmin, Whoop, Fitbit &amp; Strava CSV
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={gearDoor === "studio"}
            className="watch-tab"
            onClick={() => setGearDoor("studio")}
          >
            <span className="watch-tab-head">
              <span>3. 1-Tap Studio Check-In</span>
            </span>
            <span className="watch-tab-sub">
              No wearable? Log a workout tile or fill today&apos;s metrics
            </span>
          </button>
        </div>

        {gearDoor === "oauth" ? (
          <div className="grid-2">
            {renderOAuthProviderCard(
              "strava",
              "Strava",
              "Connect runs, rides, workouts, active minutes, and Zone 2.",
            )}
            {renderOAuthProviderCard(
              "fitbit",
              "Fitbit",
              "Connect daily steps, sleep duration, heart zones, and VO2.",
            )}
          </div>
        ) : null}

        {gearDoor === "apple-import" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div className="gear-provider-row">
              <div style={{ minWidth: 0 }}>
                <div
                  style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}
                >
                  <strong style={{ fontSize: "0.94rem" }}>Apple Watch Shortcut</strong>
                  <span className="stamp stamp-navy">FREE iOS</span>
                </div>
                <p className="small muted" style={{ margin: "3px 0 0" }}>
                  {appleShortcutUrl && resolveSafeExternalUrl(appleShortcutUrl)
                    ? "Install once on iPhone and pair it with your Personal Sync Code in Advanced Setup below."
                    : "Automatic iCloud Shortcut installer is not published on this server yet — drop any Apple Health, Garmin, Whoop, Fitbit, or Strava CSV export below."}
                </p>
              </div>
              {(() => {
                const safeAppleShortcutUrl = appleShortcutUrl
                  ? resolveSafeExternalUrl(appleShortcutUrl)
                  : null;
                return safeAppleShortcutUrl ? (
                  <a
                    href={safeAppleShortcutUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-primary btn-sm"
                    onClick={(e) => {
                      if (isNativeApp()) {
                        e.preventDefault();
                        void openExternalUrl(safeAppleShortcutUrl).catch(() => undefined);
                      }
                    }}
                  >
                    <Download size={14} aria-hidden="true" />
                    Install Shortcut
                  </a>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setGearDoor("studio")}
                  >
                    Use 1-Tap Check-In
                  </button>
                );
              })()}
            </div>

            <div className="dropzone">
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <FileSpreadsheet size={18} color="#0052A5" aria-hidden="true" />
                <strong>Upload Garmin, Whoop, Fitbit, Strava, or Apple Health File</strong>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                Supports CSV and health export files processed right in your browser. Only empty
                fields are filled if you already have synced watch data.
              </p>
              <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
                <label htmlFor="health-import-file" className="sr-only">
                  Upload fitness export CSV or JSON file
                </label>
                <input
                  id="health-import-file"
                  type="file"
                  accept=".csv,.json,text/csv,application/json"
                  className="input"
                  style={{ width: "auto", maxWidth: "100%" }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 5_000_000) {
                      setImportResult(null);
                      setImportFileName(file.name);
                      setImportError(
                        "Selected export exceeds the 5 MB browser import limit. Upload a daily summary export rather than a full raw health archive.",
                      );
                      return;
                    }
                    void file
                      .text()
                      .then((text) => {
                        try {
                          const parsed = parseHealthImportText(text, {
                            fileName: file.name,
                            defaultTimeZone: activeSyncTimeZone,
                          });
                          setImportResult(parsed);
                          setImportFileName(file.name);
                          setImportError(null);
                        } catch (err) {
                          setImportResult(null);
                          setImportFileName(file.name);
                          setImportError(
                            err instanceof Error ? err.message : "Could not parse health file.",
                          );
                        }
                      })
                      .catch((err: unknown) => {
                        setImportResult(null);
                        setImportFileName(file.name);
                        setImportError(
                          err instanceof Error ? err.message : "Could not read selected file.",
                        );
                      });
                  }}
                />
              </div>
            </div>

            {importError ? (
              <div className="alert-banner alert-error" role="alert">
                <span>
                  <strong>{importFileName ?? "Import"}:</strong> {importError}
                </span>
              </div>
            ) : null}

            {importResult ? (
              <div
                style={{
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "var(--radius-sm)",
                  padding: "12px",
                  background: "var(--bg-surface)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "8px",
                    flexWrap: "wrap",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      flexWrap: "wrap",
                    }}
                  >
                    <span className="stamp stamp-navy">{importResult.format}</span>
                    <strong className="tabular">
                      {importResult.days.length} day(s) · {importResult.workouts.length} workout(s)
                    </strong>
                  </div>
                  {isDemoSession ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={onRequireSignIn}
                    >
                      Sign In to Import
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy || importResult.batches.length === 0}
                      onClick={() => {
                        void onImportHealthBatches(importResult.batches).then((ok) => {
                          if (ok) {
                            setImportResult(null);
                            setImportFileName(null);
                          }
                        });
                      }}
                    >
                      Import {importResult.days.length} Days
                    </button>
                  )}
                </div>

                {importResult.warnings.length > 0 ? (
                  <div
                    className="alert-banner alert-neutral"
                    style={{ borderLeft: "4px solid var(--flag-gold)" }}
                  >
                    <span className="small">
                      {importResult.warnings.length} row(s) skipped:{" "}
                      {importResult.warnings.slice(0, 3).join(" · ")}
                    </span>
                  </div>
                ) : null}

                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th className="num">Steps</th>
                        <th className="num">Sleep</th>
                        <th className="num">Zone 2</th>
                        <th className="num">Active</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importResult.days.slice(0, 7).map((d) => (
                        <tr key={d.localDate}>
                          <td className="tabular">{formatCalendarDate(d.localDate)}</td>
                          <td className="num tabular">{d.steps.toLocaleString()}</td>
                          <td className="num tabular">{formatSleepDuration(d.sleepMinutes)}</td>
                          <td className="num tabular">{d.zone2Minutes}m</td>
                          <td className="num tabular">{d.activeMinutes}m</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {gearDoor === "studio" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "8px",
                  flexWrap: "wrap",
                  marginBottom: "8px",
                }}
              >
                <div>
                  <strong style={{ fontSize: "0.92rem" }}>1-Tap Studio &amp; Class Check-In</strong>
                  <div className="small muted">
                    Log a workout for {formatCalendarDate(localDate)} without overwriting verified
                    watch metrics.
                  </div>
                </div>
                <div
                  style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}
                >
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setLocalDate(todayLocal)}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setLocalDate(yesterdayLocal)}
                  >
                    Yesterday
                  </button>
                </div>
              </div>

              <div className="studio-tile-grid">
                {STUDIO_CHECKIN_TILES.map((tile) => {
                  const isLogged = loggedTileId === tile.id;
                  return (
                    <button
                      key={tile.id}
                      type="button"
                      className="studio-tile"
                      disabled={busy}
                      onClick={() => {
                        setSteps(String(tile.steps));
                        setSleepMinutes(String(tile.sleepMinutes));
                        setZone2Minutes(String(tile.zone2Minutes));
                        setActiveMinutes(String(tile.activeMinutes));
                        setWorkoutMinutes(String(tile.workoutMinutes));
                        void onSubmitManualMetrics({
                          localDate,
                          steps: tile.steps,
                          sleepMinutes: tile.sleepMinutes,
                          zone2Minutes: tile.zone2Minutes,
                          activeMinutes: tile.activeMinutes,
                          workoutMinutes: tile.workoutMinutes,
                          ...(tile.workoutMinutes <= 0
                            ? { clearManualWorkoutDates: [localDate] }
                            : {}),
                        }).then((ok) => {
                          if (ok) {
                            setLoggedTileId(tile.id);
                            setTimeout(
                              () => setLoggedTileId((prev) => (prev === tile.id ? null : prev)),
                              2400,
                            );
                          }
                        });
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "6px",
                          width: "100%",
                        }}
                      >
                        <span style={{ fontWeight: 800, fontSize: "0.86rem" }}>{tile.label}</span>
                        {isLogged ? (
                          <span className="stamp stamp-turf">LOGGED</span>
                        ) : (
                          <Zap size={14} color="#0052A5" aria-hidden="true" />
                        )}
                      </div>
                      <span className="small muted">{tile.summary}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="manual-fallback-block">
              <h3 className="privacy-section-title" style={{ marginBottom: "8px" }}>
                <PlusCircle size={14} aria-hidden="true" />
                Manual Day Entry &amp; Sleep Adjustments
              </h3>
              <form
                style={{ display: "flex", flexDirection: "column", gap: "12px" }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsedWorkoutMin = Math.max(0, Number(workoutMinutes) || 0);
                  const parsedVo2 = vo2Max.trim() !== "" ? Number(vo2Max) : undefined;
                  const parsedRhr = restingHr.trim() !== "" ? Number(restingHr) : undefined;
                  void onSubmitManualMetrics({
                    localDate,
                    steps: Number(steps) || 0,
                    sleepMinutes: Number(sleepMinutes) || 0,
                    zone2Minutes: Number(zone2Minutes) || 0,
                    activeMinutes: Number(activeMinutes) || 0,
                    workoutMinutes: parsedWorkoutMin,
                    ...(parsedVo2 !== undefined && Number.isFinite(parsedVo2)
                      ? { vo2Max: parsedVo2 }
                      : {}),
                    ...(parsedRhr !== undefined && Number.isFinite(parsedRhr)
                      ? { restingHr: parsedRhr }
                      : {}),
                    ...(parsedWorkoutMin <= 0 ? { clearManualWorkoutDates: [localDate] } : {}),
                  });
                }}
              >
                <div className="grid-2">
                  <div className="field-group" style={{ gridColumn: "1 / -1" }}>
                    <label className="field-label" htmlFor="manual-date">
                      Calendar Date ({activeSyncTimeZone}
                      {dayResetHour > 0 && !inZeroLeagueLaunchpad
                        ? ` · shift ${String(dayResetHour).padStart(2, "0")}:00`
                        : ""}
                      )
                    </label>
                    <input
                      id="manual-date"
                      type="date"
                      className="input tabular"
                      value={localDate}
                      onChange={(e) => setLocalDate(e.target.value)}
                      required
                    />
                  </div>

                  <div className="field-group" style={{ gridColumn: "1 / -1" }}>
                    <div className="sleep-trio">
                      <div className="field-group">
                        <label className="field-label" htmlFor="manual-sleep-hours">
                          Sleep (hrs)
                        </label>
                        <input
                          id="manual-sleep-hours"
                          type="number"
                          min={0}
                          max={24}
                          className="input tabular"
                          value={parsedSleepParts.hours}
                          onChange={(e) => {
                            const nextHrs = Number(e.target.value);
                            setSleepMinutes(
                              String(hoursMinutesToSleepMinutes(nextHrs, parsedSleepParts.minutes)),
                            );
                          }}
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="manual-sleep-mins">
                          Sleep (min)
                        </label>
                        <input
                          id="manual-sleep-mins"
                          type="number"
                          min={0}
                          max={59}
                          className="input tabular"
                          value={parsedSleepParts.minutes}
                          onChange={(e) => {
                            const nextMins = Number(e.target.value);
                            setSleepMinutes(
                              String(hoursMinutesToSleepMinutes(parsedSleepParts.hours, nextMins)),
                            );
                          }}
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="manual-sleep">
                          Total Sleep (min)
                        </label>
                        <input
                          id="manual-sleep"
                          type="number"
                          min={0}
                          max={1440}
                          className="input tabular"
                          value={sleepMinutes}
                          onChange={(e) => setSleepMinutes(e.target.value)}
                          required
                        />
                      </div>
                    </div>
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="manual-steps">
                      Steps
                    </label>
                    <input
                      id="manual-steps"
                      type="number"
                      min={0}
                      max={100000}
                      className="input tabular"
                      value={steps}
                      onChange={(e) => setSteps(e.target.value)}
                      required
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="manual-zone2">
                      Zone 2 Aerobic (min)
                    </label>
                    <input
                      id="manual-zone2"
                      type="number"
                      min={0}
                      max={720}
                      className="input tabular"
                      value={zone2Minutes}
                      onChange={(e) => setZone2Minutes(e.target.value)}
                      required
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="manual-active">
                      Active Minutes
                    </label>
                    <input
                      id="manual-active"
                      type="number"
                      min={0}
                      max={720}
                      className="input tabular"
                      value={activeMinutes}
                      onChange={(e) => setActiveMinutes(e.target.value)}
                      required
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="manual-workout">
                      Workout Duration (min)
                    </label>
                    <input
                      id="manual-workout"
                      type="number"
                      min={0}
                      max={720}
                      className="input tabular"
                      value={workoutMinutes}
                      onChange={(e) => setWorkoutMinutes(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="manual-vo2">
                      VO2 Max (optional)
                    </label>
                    <input
                      id="manual-vo2"
                      type="number"
                      step="0.1"
                      min={10}
                      max={100}
                      className="input tabular"
                      value={vo2Max}
                      onChange={(e) => setVo2Max(e.target.value)}
                      placeholder="e.g. 46.5"
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="manual-rhr">
                      Resting HR (bpm, optional)
                    </label>
                    <input
                      id="manual-rhr"
                      type="number"
                      min={25}
                      max={220}
                      className="input tabular"
                      value={restingHr}
                      onChange={(e) => setRestingHr(e.target.value)}
                      placeholder="e.g. 54"
                    />
                  </div>
                </div>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Save Day Entry
                </button>
              </form>
            </div>
          </div>
        ) : null}

        <details className="advanced-sync-details">
          <summary className="advanced-sync-summary">
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <KeyRound size={15} aria-hidden="true" />
              <span>Advanced &amp; Automation Setup (Personal Sync Codes)</span>
            </span>
            <span className="small muted tabular">
              {activeTokenCount > 0 ? `${activeTokenCount} active` : "Optional"}
            </span>
          </summary>

          <div className="advanced-sync-body">
            <div
              style={{
                padding: "12px",
                borderRadius: "var(--radius-sm)",
                background: "var(--bg-zebra)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <strong style={{ fontSize: "0.88rem" }}>Personal Sync Token (Shown Once)</strong>
              {isDemoSession ? (
                <div className="alert-banner alert-neutral" style={{ marginTop: "8px" }}>
                  <span className="small muted">
                    Sign in with Google to mint a personal watch sync token.
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={onRequireSignIn}
                  >
                    Sign In
                  </button>
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                    marginTop: "8px",
                  }}
                >
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    <input
                      type="text"
                      className="input"
                      style={{ flex: "1 1 180px" }}
                      aria-label="Sync token label"
                      value={tokenLabel}
                      onChange={(e) => setTokenLabel(e.target.value)}
                      placeholder="Apple Watch Auto-Sync"
                    />
                    <button
                      type="button"
                      className="btn btn-turf btn-sm"
                      disabled={busy || tokenLabel.trim().length < 2}
                      onClick={() => void onMintSyncToken(tokenLabel.trim())}
                    >
                      Mint Sync Token
                    </button>
                  </div>

                  {freshTokenSecret ? (
                    <div className="alert-banner alert-success">
                      <div style={{ minWidth: 0, flex: "1 1 220px" }}>
                        <strong>Copy your sync token now (shown once):</strong>
                        <div className="code-block break-token" style={{ marginTop: "6px" }}>
                          {freshTokenSecret}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleCopy("secret", freshTokenSecret)}
                      >
                        {copiedKey === "secret" ? "Copied" : "Copy Token"}
                      </button>
                    </div>
                  ) : null}

                  {tokens.map((t) => (
                    <div
                      key={t.tokenId}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                        padding: "8px 10px",
                        borderRadius: "var(--radius-sm)",
                        background: "var(--bg-surface)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: "0.84rem" }}>{t.label}</div>
                        <div className="small muted tabular">
                          Created {formatLocalDateTime(t.createdAt, timezone)} ·{" "}
                          {t.lastUsedAt
                            ? `Used ${formatLocalDateTime(t.lastUsedAt, timezone)}`
                            : "Never used"}
                        </div>
                      </div>
                      {t.revokedAt ? (
                        <span className="stamp stamp-upcoming">Revoked</span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={busy}
                          onClick={() => void onRevokeSyncToken(t.tokenId)}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "8px",
                  flexWrap: "wrap",
                }}
              >
                <span className="field-label">Health Auto Export REST Endpoint</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleCopy("hae-url", haeWebhookUrl)}
                >
                  {copiedKey === "hae-url" ? <Check size={14} /> : <Copy size={14} />}
                  {copiedKey === "hae-url" ? "Copied URL" : "Copy URL"}
                </button>
              </div>
              <pre className="code-block break-token">{haeWebhookUrl}</pre>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "8px",
                  flexWrap: "wrap",
                }}
              >
                <span className="field-label">Authorization Header</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    void handleCopy(
                      "hae-header",
                      `Bearer ${!isDemoSession && freshTokenSecret ? freshTokenSecret : "<paste_ff_sync_token>"}`,
                    )
                  }
                >
                  {copiedKey === "hae-header" ? <Check size={14} /> : <Copy size={14} />}
                  {copiedKey === "hae-header" ? "Copied" : "Copy Header"}
                </button>
              </div>
              <pre className="code-block break-token">
                Authorization: Bearer{" "}
                {!isDemoSession && freshTokenSecret ? freshTokenSecret : "<paste_ff_sync_token>"}
              </pre>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "8px",
                  flexWrap: "wrap",
                }}
              >
                <span className="field-label">Apple Shortcuts Endpoint &amp; JSON Template</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleCopy("sc-json", shortcutPayloadExample)}
                >
                  {copiedKey === "sc-json" ? <Check size={14} /> : <Copy size={14} />}
                  {copiedKey === "sc-json" ? "Copied JSON" : "Copy JSON"}
                </button>
              </div>
              <pre className="code-block break-token">{shortcutWebhookUrl}</pre>
              <pre className="code-block">{shortcutPayloadExample}</pre>
            </div>

            <div
              style={{
                paddingTop: "10px",
                borderTop: "1px solid var(--border-subtle)",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "end",
                gap: "8px",
              }}
            >
              <div className="field-group" style={{ flex: "1 1 240px" }}>
                <label className="field-label" htmlFor="test-sync-token">
                  Verify Your Token (Zero Writes)
                </label>
                <input
                  id="test-sync-token"
                  type="password"
                  autoComplete="off"
                  className="input"
                  value={testTokenInput}
                  onChange={(e) => setTestTokenInput(e.target.value)}
                  placeholder="Paste ff_sync_... token to verify connection"
                />
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy || !testTokenInput.trim()}
                onClick={() => {
                  void onTestSyncToken(testTokenInput.trim()).then((res) => setTestResult(res));
                }}
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                Test Sync Connection
              </button>
              {testResult ? (
                <span className={testResult.ok ? "stamp stamp-turf" : "stamp stamp-live"}>
                  {testResult.ok
                    ? `CONNECTED · ${testResult.label ?? "Active Token"}`
                    : (testResult.error ?? "FAILED")}
                </span>
              ) : null}
            </div>
          </div>
        </details>
      </div>
      <div className="sync-module-footer">
        <span className="small muted">
          Raw watch data stays private and can be deleted anytime.
        </span>
        <a
          href={isNativeApp() ? "https://fantasyfitness.club/privacy" : "/privacy"}
          className="link-inline sync-privacy-link"
          onClick={(e) => {
            if (isNativeApp()) {
              e.preventDefault();
              void openExternalUrl("https://fantasyfitness.club/privacy").catch(() => undefined);
            }
          }}
        >
          <Shield size={13} aria-hidden="true" />
          Privacy Policy
        </a>
      </div>
    </section>
  );
}
