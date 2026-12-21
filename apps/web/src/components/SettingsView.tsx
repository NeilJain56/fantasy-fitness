import {
  FileText,
  LogIn,
  LogOut,
  Shield,
  Smartphone,
  Trash2,
  UserCheck,
  UserRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { getTimeZoneOptions } from "../lib/mvp-helpers.js";
import { isNativeApp, type NativePlatformName, type WatchBrandId } from "../lib/native-platform.js";
import type {
  BlockedUserRecord,
  SyncVerificationStatus,
  UserProfilePatch,
  UserProfileRecord,
} from "../lib/types.js";
import { DataPullCheckCard } from "./DataPullCheckCard.js";
import { MobileAppCallout } from "./MobileAppCallout.js";
import {
  PersonalActivityLedger,
  type PersonalActivityLedgerProps,
} from "./PersonalActivityLedger.js";
import { WatchConnectPanel } from "./WatchConnectPanel.js";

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
  /** When omitted (demo / signed-out), the Profile form is not rendered. */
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
  onConnectNativeWatch?: (() => Promise<void>) | undefined;
  onSyncNativeWatch?: (() => Promise<void>) | undefined;
  onDisconnectNativeWatch?: (() => Promise<void>) | undefined;
  onOpenNativeHealthSettings?: (() => Promise<void>) | undefined;
  onOpenPrivacyModal: () => void;
  onCheckDataPull: () => Promise<void>;
  /** Omitted when signed out (demo host): the Account row then offers `onSignIn` instead. */
  onSignOut?: (() => void) | undefined;
  onSignIn?: (() => void) | undefined;
  /**
   * Your own daily watch stats (steps, sleep, Zone 2, active, workouts), shown under the watch
   * connection. Moved here from the old Ally tab.
   */
  activity?: PersonalActivityLedgerProps | undefined;
  /** Demo host on web: show the interactive watch picker even outside the native shell. */
  showInlineSyncHub?: boolean | undefined;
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
  onConnectNativeWatch,
  onSyncNativeWatch,
  onDisconnectNativeWatch,
  onOpenNativeHealthSettings,
  onOpenPrivacyModal,
  onCheckDataPull,
  onSignOut,
  onSignIn,
  activity,
  showInlineSyncHub = false,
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
      {onSaveProfile ? (
        <ProfileSection
          profile={profile}
          defaultTeamName={defaultTeamName ?? displayName}
          browserTimeZone={timezone}
          busy={busy}
          onSaveProfile={onSaveProfile}
        />
      ) : null}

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

      {native || showInlineSyncHub ? (
        <WatchConnectPanel
          title={native ? "Manage Watch Connection" : "Select Your Watch"}
          timezone={timezone}
          selectedBrand={selectedBrand}
          onSelectBrand={onSelectBrand}
          mobileApps={mobileApps}
          nativeWatchState={nativeWatchState}
          onConnectNativeWatch={onConnectNativeWatch}
          onSyncNativeWatch={onSyncNativeWatch}
          onDisconnectNativeWatch={onDisconnectNativeWatch}
          onOpenNativeHealthSettings={onOpenNativeHealthSettings}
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
          </div>
        </section>
      )}

      {activity ? <PersonalActivityLedger {...activity} /> : null}

      <section className="module" aria-label="Account settings">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <UserCheck size={16} aria-hidden="true" />
            Account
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
                href="https://fantasyfitness.club/support"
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
        </div>
      </section>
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
    <section className="module" aria-label="Profile">
      <div className="module-bar">
        <h2 className="module-bar-title">
          <UserRound size={16} aria-hidden="true" />
          Profile
        </h2>
        <span className="module-bar-sub">Applies to all your leagues</span>
      </div>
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
          Working nights? A 4:00 AM reset counts overnight activity toward the previous day. Time
          zone and reset hour only change in leagues whose season hasn&apos;t started.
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
    </section>
  );
}
