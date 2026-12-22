import {
  Bell,
  ChevronRight,
  ExternalLink,
  FileText,
  LifeBuoy,
  LogIn,
  LogOut,
  Palette,
  Shield,
  Smartphone,
  Trash2,
  UserCheck,
  UserRound,
  Watch,
} from "lucide-react";
import { type MouseEvent, useEffect, useState } from "react";
import { APP_VERSION } from "../lib/app-version.js";
import { getTimeZoneOptions, resolvePersonalLedgerRows } from "../lib/mvp-helpers.js";
import type { NativeHealthDayTotals, NativeHealthReadReportEntry } from "../lib/native-health.js";
import {
  getNativePlatform,
  isNativeApp,
  type NativePlatformName,
  openExternalUrl,
  type WatchBrandId,
} from "../lib/native-platform.js";
import { THEME_OPTIONS, type ThemePreference } from "../lib/theme.js";
import type {
  BlockedUserRecord,
  NotificationPrefs,
  PersonalSnapshotEntry,
  PersonalWorkoutEntry,
  SyncVerificationStatus,
  UserProfilePatch,
  UserProfileRecord,
} from "../lib/types.js";
import { ModuleDisclosure } from "./Disclosure.js";
import { MobileAppCallout } from "./MobileAppCallout.js";
import { WatchConnectPanel } from "./WatchConnectPanel.js";
import { WatchSyncDetails } from "./WatchSyncDetails.js";

export const DAY_RESET_HOUR_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0, label: "12:00 AM Midnight (Standard)" },
  { value: 1, label: "1:00 AM" },
  { value: 2, label: "2:00 AM" },
  { value: 3, label: "3:00 AM" },
  { value: 4, label: "4:00 AM (Night-Shift Cutoff)" },
  { value: 5, label: "5:00 AM" },
  { value: 6, label: "6:00 AM" },
  { value: 7, label: "7:00 AM" },
  { value: 8, label: "8:00 AM" },
  { value: 9, label: "9:00 AM" },
  { value: 10, label: "10:00 AM" },
  { value: 11, label: "11:00 AM" },
  { value: 12, label: "12:00 PM Noon" },
];

export const SUPPORT_URL = "https://fantasyfitness.club/support";
export const SUPPORT_EMAIL = "support@fantasyfitness.club";

/** Settings sections, top to bottom. Every one is collapsible; the first shown starts open. */
export const SETTINGS_SECTION_TITLES = [
  "Profile",
  "Watch and data",
  "Notifications",
  "Appearance",
  "Help and support",
  "Account",
] as const;

export const NOTIFICATION_OPTIONS: readonly {
  key: keyof NotificationPrefs;
  label: string;
  description: string;
}[] = [
  {
    key: "allyReminder",
    label: "Ally pick reminder",
    description: "Sunday evening if your Ally pick isn't set before Monday's lock",
  },
  {
    key: "weeklyResult",
    label: "Weekly result",
    description: "Monday: your matchup result and score",
  },
  {
    key: "syncProblem",
    label: "Sync problem",
    description: "Your watch hasn't synced in 2+ days",
  },
];

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  allyReminder: true,
  weeklyResult: true,
  syncProblem: true,
};

/** `mailto:` for "Report a problem": app version and platform only, no personal data. */
export function buildProblemReportHref(appVersion: string, platform: string): string {
  const subject = "Problem report";
  const body = `App version: ${appVersion}\nPlatform: ${platform}\n\nWhat happened?\n`;
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export interface ProfileSaveResult {
  ok: boolean;
  /** Names of leagues where time zone / reset hour were skipped because the season started. */
  lockedLeagueNames: string[];
}

export interface SettingsViewProps {
  displayName: string;
  /** Account-wide profile from `GET /api/me/profile` (null while loading or unavailable). */
  profile?: UserProfileRecord | null | undefined;
  /** Prefill for the team name when the profile has none yet (active league name, then session). */
  defaultTeamName?: string | undefined;
  /** When omitted (signed out), the Profile form is not rendered. */
  onSaveProfile?: ((patch: UserProfilePatch) => Promise<ProfileSaveResult>) | undefined;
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
  lastPullReadReport?: NativeHealthReadReportEntry[] | undefined;
  lastPullDays?: NativeHealthDayTotals[] | undefined;
  onConnectNativeWatch?: (() => Promise<void>) | undefined;
  onDisconnectNativeWatch?: (() => Promise<void>) | undefined;
  onOpenNativeHealthSettings?: (() => Promise<void>) | undefined;
  onOpenPrivacyModal: () => void;
  /**
   * Sync Now in the app (permission check, sync, then status refresh); Refresh on the web viewer,
   * which re-reads the server's sync status.
   */
  onCheckDataPull: () => Promise<void>;
  /** Omitted when signed out: the Account row then offers `onSignIn` instead. */
  onSignOut?: (() => void) | undefined;
  onSignIn?: (() => void) | undefined;
  /** Your stored daily watch totals; the watch card lists the last 7 days. */
  activity?:
    | {
        personalMetrics: PersonalSnapshotEntry[];
        personalWorkouts: PersonalWorkoutEntry[];
      }
    | undefined;
  blockedUsers?: BlockedUserRecord[] | undefined;
  onUnmuteUser?: ((blockedUid: string) => Promise<void>) | undefined;
  onDeleteAccount?: (() => Promise<boolean>) | undefined;
  busy: boolean;
  /** Settings → Appearance (stored per device). */
  themePreference?: ThemePreference | undefined;
  onChangeTheme?: ((pref: ThemePreference) => void) | undefined;
  /**
   * Settings → Notifications: switches in the phone app (and staging preview), a pointer to the
   * phone app on the web viewer, or hidden entirely.
   */
  notificationsVariant?: "app" | "web-viewer" | "hidden" | undefined;
  /** Opens this section on arrival (e.g. from the "Connect your watch" nudge). */
  openSection?: "watch" | undefined;
  /** Saves switches to the account profile; resolves false on failure (the switch reverts). */
  onSaveNotifications?: ((patch: Partial<NotificationPrefs>) => Promise<boolean>) | undefined;
  /** Optional overrides used for deterministic SSR tests. */
  platformOverride?: NativePlatformName | undefined;
  isNativeOverride?: boolean | undefined;
}

function formatWatchSourceLabel(source: SyncVerificationStatus["activeSource"]): string {
  if (source === "apple_healthkit") return "Apple Health (iOS)";
  if (source === "health_connect") return "Health Connect (Android)";
  return "Managed in Mobile App";
}

/**
 * The last 7 days for the watch card: stored totals (what scoring uses) when there are any,
 * otherwise what the last on-device sync read.
 */
function resolveRecentDays(
  activity: SettingsViewProps["activity"],
  timeZone: string,
  lastPullDays: NativeHealthDayTotals[] | undefined,
): NativeHealthDayTotals[] | undefined {
  if (activity && activity.personalMetrics.length > 0) {
    const rows = resolvePersonalLedgerRows({
      snapshots: activity.personalMetrics,
      workouts: activity.personalWorkouts,
      timeZone,
      maxDays: 7,
    });
    if (rows.length > 0) {
      return rows
        .map((row) => ({
          localDate: row.snapshot.localDate,
          steps: row.snapshot.steps ?? 0,
          sleepMinutes: row.snapshot.sleepMinutes ?? 0,
          zone2Minutes: row.snapshot.zone2Minutes ?? 0,
          activeMinutes: row.snapshot.activeMinutes ?? 0,
          workoutCount: row.workoutCount,
        }))
        .sort((a, b) => a.localDate.localeCompare(b.localDate));
    }
  }
  return lastPullDays;
}

export function SettingsView({
  displayName,
  profile = null,
  defaultTeamName,
  onSaveProfile,
  timezone,
  syncStatus,
  selectedBrand,
  onSelectBrand,
  mobileApps,
  nativeWatchState,
  lastPullNoData = false,
  lastPullError = null,
  lastPullReadReport,
  lastPullDays,
  onConnectNativeWatch,
  onDisconnectNativeWatch,
  onOpenNativeHealthSettings,
  onOpenPrivacyModal,
  onCheckDataPull,
  onSignOut,
  onSignIn,
  activity,
  blockedUsers = [],
  onUnmuteUser,
  onDeleteAccount,
  busy,
  themePreference = "classic",
  onChangeTheme,
  notificationsVariant = "app",
  onSaveNotifications,
  openSection,
  platformOverride,
  isNativeOverride,
}: SettingsViewProps) {
  const native = isNativeOverride ?? isNativeApp();
  const platform = platformOverride ?? getNativePlatform();
  const [deleteStepOpen, setDeleteStepOpen] = useState<boolean>(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState<string>("");
  const canDeleteAccount = deleteConfirmText.trim().toUpperCase() === "DELETE ACCOUNT";
  const showProfile = Boolean(onSaveProfile);
  const focusWatch = openSection === "watch";
  const syncDetails = (
    <WatchSyncDetails
      timezone={timezone}
      selectedBrand={selectedBrand}
      syncStatus={syncStatus}
      checking={busy || Boolean(nativeWatchState?.syncing)}
      lastPullNoData={lastPullNoData}
      lastPullError={lastPullError}
      readReport={lastPullReadReport}
      days={resolveRecentDays(activity, timezone, lastPullDays)}
      permissionDenied={Boolean(nativeWatchState?.permissionDenied)}
      onOpenHealthSettings={onOpenNativeHealthSettings}
      onRefresh={native ? undefined : onCheckDataPull}
      idleHint={
        native
          ? nativeWatchState?.connected
            ? "Tap Sync Now to pull your latest stats."
            : undefined
          : "Synced stats from the app appear here."
      }
    />
  );

  return (
    <div className="settings-sections">
      {onSaveProfile ? (
        <ModuleDisclosure
          ariaLabel="Profile"
          title="Profile"
          icon={<UserRound size={16} aria-hidden="true" />}
          sub="Applies to all your leagues"
          defaultOpen={!focusWatch}
        >
          <ProfileSection
            profile={profile}
            defaultTeamName={defaultTeamName ?? displayName}
            browserTimeZone={timezone}
            busy={busy}
            onSaveProfile={onSaveProfile}
          />
        </ModuleDisclosure>
      ) : null}

      <ModuleDisclosure
        ariaLabel="Watch and data"
        title="Watch and data"
        icon={<Watch size={16} aria-hidden="true" />}
        defaultOpen={!showProfile || focusWatch}
      >
        <div className="settings-stack">
          {native ? (
            <WatchConnectPanel
              title="Your watch"
              timezone={timezone}
              selectedBrand={selectedBrand}
              onSelectBrand={onSelectBrand}
              mobileApps={mobileApps}
              nativeWatchState={nativeWatchState}
              onConnectNativeWatch={onConnectNativeWatch}
              onSyncNativeWatch={onCheckDataPull}
              onDisconnectNativeWatch={onDisconnectNativeWatch}
              onOpenNativeHealthSettings={onOpenNativeHealthSettings}
              busy={busy}
              platformOverride={platformOverride}
              isNativeOverride={native}
            >
              {syncDetails}
            </WatchConnectPanel>
          ) : (
            <section className="module" aria-label="Mobile app watch connection">
              <div className="module-bar">
                <h2 className="module-bar-title">
                  <Smartphone size={16} aria-hidden="true" />
                  Your watch
                </h2>
              </div>
              <div className="module-body settings-stack-tight">
                <div className="settings-status-row">
                  <span className="small" style={{ color: "var(--ink-primary)", fontWeight: 600 }}>
                    Active source: {formatWatchSourceLabel(syncStatus?.activeSource ?? null)}
                  </span>
                  {syncStatus?.activeDeviceLabel ? (
                    <span className="stamp stamp-dark">{syncStatus.activeDeviceLabel}</span>
                  ) : null}
                </div>
                <MobileAppCallout
                  compact
                  heading="Connect your watch in the app"
                  body="Apple Watch, Garmin, Pixel Watch, and WHOOP are supported."
                  mobileApps={mobileApps}
                />
                {syncDetails}
              </div>
            </section>
          )}
        </div>
      </ModuleDisclosure>

      {notificationsVariant !== "hidden" ? (
        <ModuleDisclosure
          ariaLabel="Notifications"
          title="Notifications"
          icon={<Bell size={16} aria-hidden="true" />}
        >
          <div className="module-body">
            {notificationsVariant === "web-viewer" ? (
              <div className="settings-stack-tight">
                <p className="small" style={{ margin: 0 }}>
                  Manage notifications in the Fantasy Fitness phone app.
                </p>
                <MobileAppCallout
                  compact
                  heading="Get the Fantasy Fitness Phone App"
                  body="Ally pick reminders, weekly results, and sync alerts are delivered to the phone app."
                  mobileApps={mobileApps}
                />
              </div>
            ) : (
              <NotificationSwitches saved={profile?.notifications} onSave={onSaveNotifications} />
            )}
          </div>
        </ModuleDisclosure>
      ) : null}

      <ModuleDisclosure
        ariaLabel="Appearance"
        title="Appearance"
        icon={<Palette size={16} aria-hidden="true" />}
      >
        <div className="module-body">
          <fieldset className="theme-options">
            <legend className="sr-only">App theme</legend>
            {THEME_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className={`theme-option${themePreference === opt.value ? " is-selected" : ""}`}
              >
                <input
                  type="radio"
                  name="app-theme"
                  value={opt.value}
                  checked={themePreference === opt.value}
                  disabled={!onChangeTheme}
                  onChange={() => onChangeTheme?.(opt.value)}
                />
                <span className={`theme-swatch theme-swatch-${opt.value}`} aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
                <span className="theme-option-text">
                  <span className="theme-option-label">{opt.label}</span>
                  <span className="theme-option-desc">{opt.description}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="small muted" style={{ margin: "10px 0 0" }}>
            Saved on this device.
          </p>
        </div>
      </ModuleDisclosure>

      <ModuleDisclosure
        ariaLabel="Help and support"
        title="Help and support"
        icon={<LifeBuoy size={16} aria-hidden="true" />}
      >
        <ul className="settings-rows">
          <li>
            <ExternalRow href={SUPPORT_URL} native={native} label="How scoring works" />
          </li>
          <li>
            <ExternalRow href={SUPPORT_URL} native={native} label="Help center" />
          </li>
          <li>
            <a className="settings-row" href={`mailto:${SUPPORT_EMAIL}`}>
              <span className="settings-row-label">Contact support</span>
              <span className="settings-row-meta">{SUPPORT_EMAIL}</span>
              <ChevronRight size={16} aria-hidden="true" className="settings-row-icon" />
            </a>
          </li>
          <li>
            <a className="settings-row" href={buildProblemReportHref(APP_VERSION, platform)}>
              <span className="settings-row-label">Report a problem</span>
              <ChevronRight size={16} aria-hidden="true" className="settings-row-icon" />
            </a>
          </li>
          <li>
            <div className="settings-row is-static">
              <span className="settings-row-label">App version</span>
              <span className="settings-row-meta tabular">{APP_VERSION}</span>
            </div>
          </li>
        </ul>
      </ModuleDisclosure>

      <ModuleDisclosure
        ariaLabel="Account settings"
        title="Account"
        icon={<UserCheck size={16} aria-hidden="true" />}
      >
        <div
          className="module-body"
          style={{ display: "flex", flexDirection: "column", gap: "14px" }}
        >
          <div className="settings-account-row">
            <div>
              <strong style={{ fontSize: "0.95rem" }}>{displayName}</strong>
            </div>
            {onSignOut ? (
              <button type="button" className="btn btn-dark btn-sm" onClick={onSignOut}>
                <LogOut size={14} aria-hidden="true" />
                Sign Out
              </button>
            ) : onSignIn ? (
              <button type="button" className="btn btn-red btn-sm" onClick={onSignIn}>
                <LogIn size={14} aria-hidden="true" />
                Sign In
              </button>
            ) : null}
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

          <section className="settings-legal" aria-label="Privacy and legal">
            <strong className="settings-legal-title">
              <FileText size={14} aria-hidden="true" />
              Privacy &amp; legal
            </strong>
            <div className="settings-legal-links">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onOpenPrivacyModal}
              >
                <Shield size={14} aria-hidden="true" />
                Privacy &amp; Data Control
              </button>
              <a
                className="btn btn-secondary btn-sm"
                href="https://fantasyfitness.club/privacy"
                target="_blank"
                rel="noopener noreferrer"
              >
                Privacy Policy
              </a>
              <a
                className="btn btn-secondary btn-sm"
                href="https://fantasyfitness.club/terms"
                target="_blank"
                rel="noopener noreferrer"
              >
                Terms of Service
              </a>
              <a
                className="btn btn-secondary btn-sm"
                href={SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                Support
              </a>
            </div>
          </section>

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
                    borderTop: "1px solid var(--red-border)",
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
        </div>
      </ModuleDisclosure>
    </div>
  );
}

/** A Help row that opens an https page (system browser in the native app). */
function ExternalRow({ href, label, native }: { href: string; label: string; native: boolean }) {
  return (
    <a
      className="settings-row"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        if (!native) return;
        e.preventDefault();
        void openExternalUrl(href).catch(() => undefined);
      }}
    >
      <span className="settings-row-label">{label}</span>
      <ExternalLink size={15} aria-hidden="true" className="settings-row-icon" />
    </a>
  );
}

/** Three switches saved to the account profile right away (optimistic; reverts on failure). */
function NotificationSwitches({
  saved,
  onSave,
}: {
  saved: NotificationPrefs | undefined;
  onSave: ((patch: Partial<NotificationPrefs>) => Promise<boolean>) | undefined;
}) {
  const savedAllyReminder = saved?.allyReminder ?? DEFAULT_NOTIFICATION_PREFS.allyReminder;
  const savedWeeklyResult = saved?.weeklyResult ?? DEFAULT_NOTIFICATION_PREFS.weeklyResult;
  const savedSyncProblem = saved?.syncProblem ?? DEFAULT_NOTIFICATION_PREFS.syncProblem;
  const [prefs, setPrefs] = useState<NotificationPrefs>({
    allyReminder: savedAllyReminder,
    weeklyResult: savedWeeklyResult,
    syncProblem: savedSyncProblem,
  });

  useEffect(() => {
    setPrefs({
      allyReminder: savedAllyReminder,
      weeklyResult: savedWeeklyResult,
      syncProblem: savedSyncProblem,
    });
  }, [savedAllyReminder, savedWeeklyResult, savedSyncProblem]);

  function toggle(key: keyof NotificationPrefs, value: boolean) {
    if (!onSave) return;
    setPrefs((prev) => ({ ...prev, [key]: value }));
    void onSave({ [key]: value }).then((ok) => {
      if (!ok) setPrefs((prev) => ({ ...prev, [key]: !value }));
    });
  }

  return (
    <div className="settings-stack-tight">
      <ul className="settings-switch-list">
        {NOTIFICATION_OPTIONS.map((opt) => {
          const id = `notify-${opt.key}`;
          return (
            <li key={opt.key}>
              <label className="settings-switch-row" htmlFor={id}>
                <span className="settings-switch-text">
                  <span className="settings-switch-label">{opt.label}</span>
                  <span className="settings-switch-desc">{opt.description}</span>
                </span>
                <input
                  id={id}
                  type="checkbox"
                  role="switch"
                  className="switch-input"
                  checked={prefs[opt.key]}
                  aria-checked={prefs[opt.key]}
                  disabled={!onSave}
                  onChange={(e) => toggle(opt.key, e.target.checked)}
                />
              </label>
            </li>
          );
        })}
      </ul>
      <p className="small muted" style={{ margin: 0 }}>
        Notifications are delivered to the Fantasy Fitness phone app.
      </p>
    </div>
  );
}

/**
 * Builds the minimal `PATCH /api/me/profile` body from the Settings Profile form: only fields that
 * differ from the saved profile are sent, so a name-only change never touches time zones.
 * `timeZone: ""` means "Use league default" (sent as `null`).
 */
export function buildProfilePatch(
  profile: UserProfileRecord | null,
  form: { teamName: string; timeZone: string; resetHour: string },
): { patch: UserProfilePatch; nameValid: boolean; dirty: boolean } {
  const trimmedName = form.teamName.trim().replace(/\s+/g, " ");
  const nameValid = trimmedName.length >= 2 && trimmedName.length <= 40;
  const patch: UserProfilePatch = {};
  if (trimmedName !== (profile?.teamName ?? "")) patch.teamName = trimmedName;
  const tz = form.timeZone.trim() || null;
  if (tz !== (profile?.timeZone ?? null)) patch.timeZone = tz;
  const hour = Math.max(0, Math.min(12, Math.round(Number(form.resetHour) || 0)));
  if (hour !== (profile?.dayResetHour ?? 0)) patch.dayResetHour = hour;
  return { patch, nameValid, dirty: Object.keys(patch).length > 0 };
}

function ProfileSection({
  profile,
  defaultTeamName,
  browserTimeZone,
  busy,
  onSaveProfile,
}: {
  profile: UserProfileRecord | null;
  defaultTeamName: string;
  browserTimeZone: string;
  busy: boolean;
  onSaveProfile: (patch: UserProfilePatch) => Promise<ProfileSaveResult>;
}) {
  const initialTeamName = profile?.teamName ?? defaultTeamName;
  const savedTimeZone = profile?.timeZone ?? null;
  const savedResetHour = profile?.dayResetHour ?? 0;
  const [teamName, setTeamName] = useState<string>(initialTeamName);
  const [timeZone, setTimeZone] = useState<string>(savedTimeZone ?? "");
  const [resetHour, setResetHour] = useState<string>(String(savedResetHour));
  const [lockedNote, setLockedNote] = useState<string[]>([]);

  useEffect(() => {
    setTeamName(initialTeamName);
    setTimeZone(savedTimeZone ?? "");
    setResetHour(String(savedResetHour));
  }, [initialTeamName, savedTimeZone, savedResetHour]);

  const { patch, nameValid, dirty } = buildProfilePatch(profile, { teamName, timeZone, resetHour });

  return (
    <form
      className="module-body"
      style={{ display: "flex", flexDirection: "column", gap: "12px" }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!nameValid || !dirty) return;
        setLockedNote([]);
        void onSaveProfile(patch).then((res) => {
          if (res.ok) setLockedNote(res.lockedLeagueNames);
        });
      }}
    >
      <div className="field-group">
        <label className="field-label" htmlFor="profile-team-name">
          Team Name
        </label>
        <input
          id="profile-team-name"
          type="text"
          className="input"
          minLength={2}
          maxLength={40}
          value={teamName}
          onChange={(e) => setTeamName(e.target.value)}
          required
        />
      </div>
      <div className="grid-2 form-grid">
        <div className="field-group">
          <label className="field-label" htmlFor="profile-time-zone">
            Time Zone
          </label>
          <select
            id="profile-time-zone"
            className="input"
            value={timeZone}
            onChange={(e) => setTimeZone(e.target.value)}
          >
            <option value="">Use league default</option>
            {getTimeZoneOptions(timeZone || browserTimeZone).map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="profile-reset-hour">
            Day Reset Hour
          </label>
          <select
            id="profile-reset-hour"
            className="input tabular"
            value={resetHour}
            onChange={(e) => setResetHour(e.target.value)}
          >
            {DAY_RESET_HOUR_OPTIONS.map((opt) => (
              <option key={opt.value} value={String(opt.value)}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Work nights? Try a 4:00 AM reset.
      </p>
      {lockedNote.length > 0 ? (
        <div className="alert-banner alert-neutral" role="status" style={{ marginBottom: 0 }}>
          <span className="small">
            Time zone changes apply from next season in: {lockedNote.join(", ")}
          </span>
        </div>
      ) : null}
      <div>
        <button type="submit" className="btn btn-primary" disabled={busy || !nameValid || !dirty}>
          Save Profile
        </button>
      </div>
    </form>
  );
}
