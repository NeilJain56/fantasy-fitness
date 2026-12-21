import { SCORING_PRESETS, type ScoringPresetId } from "@fantasy-fitness/scoring-engine";
import { ChevronRight, Settings, Shield, Ticket, Users, Watch } from "lucide-react";
import { useState } from "react";
import { buildLeagueCardStats } from "../lib/league-card.js";
import {
  formatCalendarDate,
  formatShortLocalDate,
  getDefaultSeasonStartMonday,
  getTimeZoneOptions,
} from "../lib/mvp-helpers.js";
import type { LeagueRecord, SyncVerificationStatus } from "../lib/types.js";
import { DisclosureGroup, ModuleDisclosure } from "./Disclosure.js";
import { MobileAppCallout } from "./MobileAppCallout.js";
import { TeamShield } from "./TeamShield.js";

function parseNumberInput(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return fallback;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const SEASON_LENGTH_OPTIONS: readonly { label: string; total: number; regular: number }[] = [
  { label: "6 wks (4+2)", total: 6, regular: 4 },
  { label: "8 wks (6+2)", total: 8, regular: 6 },
  { label: "12 wks (9+3)", total: 12, regular: 9 },
  { label: "16 wks (13+3)", total: 16, regular: 13 },
];

const LEAGUE_CAP_OPTIONS = [12, 16, 24] as const;

const CHECKBOX_ROW_STYLE = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  minHeight: "44px",
  fontSize: "0.85rem",
  cursor: "pointer",
} as const;

export interface CreateLeaguePayload {
  name: string;
  timezone: string;
  seasonStartDate?: string | undefined;
  totalWeeks: number;
  regularSeasonWeeks: number;
  statCorrectionHours: number;
  irPassesPerSeason: number;
  useLeagueMedian: boolean;
  scoringPreset?: ScoringPresetId | undefined;
  maxMembers?: number | undefined;
  consolationBracketName?: string | undefined;
  autoRolloverAllyFlex?: boolean | undefined;
}

export interface LeaguesViewProps {
  leagues: LeagueRecord[];
  syncVerified?: boolean | undefined;
  currentUserId: string;
  isDemoSession: boolean;
  /** Opens the league page for `leagueId` (the only way into a league). */
  onOpenLeague: (leagueId: string) => void;
  onJumpToSettings?: (() => void) | undefined;
  /**
   * Signed-in production sync status. When provided (non-undefined) and the user has zero leagues,
   * the League tab shows a compact "Your Sync" strip linking to Settings.
   */
  syncStatus?: SyncVerificationStatus | null | undefined;
  onCreateLeague: (payload: CreateLeaguePayload) => Promise<boolean>;
  onJoinByCode: (inviteCode: string) => Promise<boolean>;
  onRequireSignIn: () => void;
  busy: boolean;
  readOnlyViewer?: boolean | undefined;
  /** Your rank per leagueId (loaded lazily from standings); missing or null shows "—". */
  leagueRanks?: Readonly<Record<string, number | null>> | undefined;
  /** Clock override for deterministic tests. */
  now?: Date | undefined;
  mobileApps?:
    | {
        iosAppUrl: string | null;
        androidAppUrl: string | null;
      }
    | undefined;
}

/**
 * The Leagues list (see docs/specs/league-page-two-tabs.md): Your Leagues (tap a card to open
 * that league's page), Join a League, and Create a League. League tools live in the league page.
 */
export function LeaguesView({
  leagues,
  syncVerified = true,
  currentUserId,
  isDemoSession,
  onOpenLeague,
  onJumpToSettings,
  syncStatus,
  onCreateLeague,
  onJoinByCode,
  onRequireSignIn,
  busy,
  readOnlyViewer = false,
  leagueRanks,
  now,
  mobileApps,
}: LeaguesViewProps) {
  const detectedTimeZone =
    typeof Intl !== "undefined"
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
      : "America/Los_Angeles";
  const tzOptions = getTimeZoneOptions(detectedTimeZone);
  const presetList = Object.values(SCORING_PRESETS);
  const hasLeagues = leagues.length > 0;

  // Join / create
  const [joinCode, setJoinCode] = useState<string>("");
  const [leagueName, setLeagueName] = useState<string>("");
  const [timezone, setTimezone] = useState<string>(detectedTimeZone);
  const [customTimezone, setCustomTimezone] = useState<string>("");
  const [seasonStartDate, setSeasonStartDate] = useState<string>(() =>
    getDefaultSeasonStartMonday(detectedTimeZone),
  );
  const [scoringPreset, setScoringPreset] = useState<ScoringPresetId>("balanced");
  const [maxMembers, setMaxMembers] = useState<string>("12");
  const [consolationBracketName, setConsolationBracketName] = useState<string>("Redemption Cup");
  const [autoRolloverAllyFlex, setAutoRolloverAllyFlex] = useState<boolean>(true);
  const [totalWeeks, setTotalWeeks] = useState<string>("16");
  const [regularSeasonWeeks, setRegularSeasonWeeks] = useState<string>("13");
  const [statCorrectionHours, setStatCorrectionHours] = useState<string>("36");
  const [irPassesPerSeason, setIrPassesPerSeason] = useState<string>("1");
  const [useLeagueMedian, setUseLeagueMedian] = useState<boolean>(true);

  return (
    <div className="leagues-home">
      {/* 1 · Your leagues */}
      <section className="module" aria-label="Your leagues">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <Users size={16} aria-hidden="true" />
            Your Leagues
          </h2>
          {isDemoSession ? (
            <button type="button" className="btn btn-red btn-sm" onClick={onRequireSignIn}>
              Sign In to Create / Join
            </button>
          ) : (
            <span className="module-bar-sub tabular">
              {leagues.length} {leagues.length === 1 ? "league" : "leagues"}
            </span>
          )}
        </div>
        <div className={hasLeagues ? "module-body league-cards-body" : "module-body"}>
          {!hasLeagues ? (
            <div className="alert-banner alert-neutral" style={{ marginBottom: 0 }}>
              <span className="small muted">
                {readOnlyViewer
                  ? "You haven't joined a league yet. Create a league or paste an invite code inside the Fantasy Fitness mobile app."
                  : "You haven't joined a league yet. Join with an invite code or create your own below."}
              </span>
            </div>
          ) : (
            <ul className="league-card-list">
              {leagues.map((lg) => {
                const isComm = lg.commissionerUid === currentUserId;
                const role = lg.isDemo ? "DEMO" : isComm ? "COMMISSIONER" : "MANAGER";
                const stats = buildLeagueCardStats(lg, leagueRanks?.[lg.leagueId], now);
                const statsLabel = stats
                  .map((st) => `${st.label} ${st.value}${st.sub ? ` ${st.sub}` : ""}`)
                  .join(", ");
                return (
                  <li key={lg.leagueId}>
                    <button
                      type="button"
                      className={`league-card${isComm && !lg.isDemo ? " is-commissioner" : ""}`}
                      aria-label={`Open ${lg.name}. ${role.toLowerCase()}. ${statsLabel}`}
                      onClick={() => onOpenLeague(lg.leagueId)}
                    >
                      <span className="league-card-head">
                        <TeamShield userId={lg.leagueId} displayName={lg.name} size="sm" />
                        <span className="league-card-title">
                          <span className="league-card-name">{lg.name}</span>
                          <span
                            className={
                              lg.isDemo || isComm
                                ? "stamp stamp-navy league-card-role"
                                : "stamp stamp-upcoming league-card-role"
                            }
                          >
                            {role}
                          </span>
                        </span>
                        <ChevronRight
                          size={18}
                          aria-hidden="true"
                          className="league-card-chevron"
                        />
                      </span>
                      <span className="league-card-stats">
                        {stats.map((st) => (
                          <span key={st.label} className="league-card-stat">
                            <span className="league-card-stat-label">{st.label}</span>
                            <span className="league-card-stat-value tabular">{st.value}</span>
                            {st.sub ? (
                              <span className="league-card-stat-sub tabular">{st.sub}</span>
                            ) : null}
                          </span>
                        ))}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {!hasLeagues && !isDemoSession && syncStatus !== undefined ? (
        <SyncStrip
          syncStatus={syncStatus}
          settingsLabel={readOnlyViewer ? "Open Account" : "Open Settings"}
          onJumpToSettings={onJumpToSettings}
        />
      ) : null}

      {/* 2 + 3 · Join and Create */}
      {readOnlyViewer ? (
        <section className="module" aria-label="Join or create a league in the mobile app">
          <div className="module-bar">
            <h2 className="module-bar-title">
              <Ticket size={16} aria-hidden="true" />
              Join or Create a League
            </h2>
            <span className="stamp stamp-navy">WEB VIEWER</span>
          </div>
          <div className="module-body">
            <MobileAppCallout
              heading="Create or Join Leagues in the Mobile App"
              body="Start a private league, redeem an invite code, or manage commissioner settings in the Fantasy Fitness iOS or Android app. Your leagues appear here automatically for web viewing."
              mobileApps={mobileApps}
            />
          </div>
        </section>
      ) : (
        <>
          <ModuleDisclosure
            ariaLabel="Join a league"
            title="Join a League"
            icon={<Ticket size={16} aria-hidden="true" />}
            defaultOpen={!hasLeagues && !isDemoSession}
          >
            <div className="module-body">
              {isDemoSession ? (
                <div className="alert-banner alert-neutral" style={{ marginBottom: 0 }}>
                  <span className="small muted">Sign in to redeem a private invite code.</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onRequireSignIn}
                  >
                    Sign In
                  </button>
                </div>
              ) : !syncVerified ? (
                <div className="alert-banner alert-error" style={{ marginBottom: 0 }}>
                  <span className="small">
                    Verify your wearable or activity sync before joining a league.
                  </span>
                  {onJumpToSettings ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={onJumpToSettings}
                    >
                      Verify Sync in Settings
                    </button>
                  ) : null}
                </div>
              ) : (
                <form
                  style={{ display: "flex", gap: "8px", alignItems: "end", flexWrap: "wrap" }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = joinCode.trim();
                    if (trimmed) {
                      void onJoinByCode(trimmed).then((ok) => {
                        if (ok) setJoinCode("");
                      });
                    }
                  }}
                >
                  <div className="field-group" style={{ flex: "1 1 200px" }}>
                    <label className="field-label" htmlFor="join-invite-code">
                      Invite Code
                    </label>
                    <input
                      id="join-invite-code"
                      type="text"
                      className="input"
                      placeholder="Paste commissioner invite code"
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value)}
                      required
                    />
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    Join
                  </button>
                </form>
              )}
            </div>
          </ModuleDisclosure>

          <ModuleDisclosure
            ariaLabel="Create a league"
            title="Create a League"
            icon={<Shield size={16} aria-hidden="true" />}
            defaultOpen={!hasLeagues && !isDemoSession}
          >
            <div className="module-body">
              {isDemoSession ? (
                <div className="alert-banner alert-neutral" style={{ marginBottom: 0 }}>
                  <span className="small muted">Sign in to start your own private league.</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onRequireSignIn}
                  >
                    Sign In
                  </button>
                </div>
              ) : (
                <form
                  style={{ display: "flex", flexDirection: "column", gap: "12px" }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const effectiveTz =
                      timezone === "__custom" ? customTimezone.trim() || timezone : timezone.trim();
                    if (!effectiveTz) return;
                    const parsedCap = Math.max(
                      4,
                      Math.min(24, Math.round(parseNumberInput(maxMembers, 12))),
                    );
                    const parsedConsolation = consolationBracketName.trim();
                    void onCreateLeague({
                      name: leagueName.trim(),
                      timezone: effectiveTz,
                      seasonStartDate: seasonStartDate || undefined,
                      totalWeeks: parseNumberInput(totalWeeks, 16),
                      regularSeasonWeeks: parseNumberInput(regularSeasonWeeks, 13),
                      statCorrectionHours: parseNumberInput(statCorrectionHours, 36),
                      irPassesPerSeason: parseNumberInput(irPassesPerSeason, 1),
                      useLeagueMedian,
                      scoringPreset,
                      maxMembers: parsedCap,
                      ...(parsedConsolation.length >= 2
                        ? { consolationBracketName: parsedConsolation }
                        : {}),
                      autoRolloverAllyFlex,
                    }).then((ok) => {
                      if (ok) setLeagueName("");
                    });
                  }}
                >
                  <div className="field-group">
                    <label className="field-label" htmlFor="new-lg-name">
                      League Name
                    </label>
                    <input
                      id="new-lg-name"
                      type="text"
                      className="input"
                      value={leagueName}
                      onChange={(e) => setLeagueName(e.target.value)}
                      placeholder="Bay Area Pacers"
                      minLength={2}
                      maxLength={64}
                      required
                    />
                  </div>
                  <div className="grid-2 form-grid">
                    <div className="field-group">
                      <label className="field-label" htmlFor="new-lg-start">
                        Season Start (Week 1 Monday)
                      </label>
                      <input
                        id="new-lg-start"
                        type="date"
                        className="input tabular"
                        value={seasonStartDate}
                        onChange={(e) => setSeasonStartDate(e.target.value)}
                        required
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="new-lg-tz">
                        League Timezone
                      </label>
                      <select
                        id="new-lg-tz"
                        className="input"
                        value={timezone}
                        onChange={(e) => {
                          const nextTz = e.target.value;
                          setTimezone(nextTz);
                          if (nextTz !== "__custom") {
                            setSeasonStartDate(getDefaultSeasonStartMonday(nextTz));
                          }
                        }}
                      >
                        {tzOptions.map((tz) => (
                          <option key={tz.value} value={tz.value}>
                            {tz.label}
                          </option>
                        ))}
                        <option value="__custom">Other (Custom IANA)…</option>
                      </select>
                    </div>
                    {timezone === "__custom" ? (
                      <div className="field-group" style={{ gridColumn: "1 / -1" }}>
                        <label className="field-label" htmlFor="new-lg-tz-custom">
                          Custom IANA Timezone
                        </label>
                        <input
                          id="new-lg-tz-custom"
                          type="text"
                          className="input"
                          value={customTimezone}
                          onChange={(e) => setCustomTimezone(e.target.value)}
                          placeholder="e.g. Europe/Berlin"
                          required
                        />
                      </div>
                    ) : null}
                  </div>
                  <span className="small muted">
                    Defaults: 16 weeks (13 + 3 playoff), Balanced scoring, 12 managers.
                  </span>

                  <DisclosureGroup inset title="Advanced options">
                    <fieldset className="preset-grid-fieldset">
                      <legend className="field-label" style={{ marginBottom: "6px" }}>
                        Scoring Preset
                      </legend>
                      <div className="preset-grid">
                        {presetList.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            className="preset-card"
                            aria-pressed={scoringPreset === preset.id}
                            onClick={() => setScoringPreset(preset.id)}
                          >
                            <div className="preset-card-title">{preset.name}</div>
                            <div className="preset-card-sub">{preset.subtitle}</div>
                          </button>
                        ))}
                      </div>
                    </fieldset>

                    <div className="field-group">
                      <span className="field-label">Season Length</span>
                      <div className="quick-preset-row">
                        {SEASON_LENGTH_OPTIONS.map((opt) => (
                          <button
                            key={opt.total}
                            type="button"
                            className={`btn btn-sm ${
                              parseNumberInput(totalWeeks, 16) === opt.total &&
                              parseNumberInput(regularSeasonWeeks, 13) === opt.regular
                                ? "btn-navy"
                                : "btn-secondary"
                            }`}
                            onClick={() => {
                              setTotalWeeks(String(opt.total));
                              setRegularSeasonWeeks(String(opt.regular));
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid-2 form-grid">
                      <div className="field-group">
                        <label className="field-label" htmlFor="new-lg-total">
                          Total Weeks (2–26)
                        </label>
                        <input
                          id="new-lg-total"
                          type="number"
                          min={2}
                          max={26}
                          className="input tabular"
                          value={totalWeeks}
                          onChange={(e) => setTotalWeeks(e.target.value)}
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="new-lg-reg">
                          Regular Weeks
                        </label>
                        <input
                          id="new-lg-reg"
                          type="number"
                          min={1}
                          max={26}
                          className="input tabular"
                          value={regularSeasonWeeks}
                          onChange={(e) => setRegularSeasonWeeks(e.target.value)}
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="new-lg-cap">
                          Max Managers (4–24)
                        </label>
                        <div className="quick-preset-row">
                          {LEAGUE_CAP_OPTIONS.map((cap) => (
                            <button
                              key={cap}
                              type="button"
                              className={`btn btn-sm ${
                                parseNumberInput(maxMembers, 12) === cap
                                  ? "btn-navy"
                                  : "btn-secondary"
                              }`}
                              onClick={() => setMaxMembers(String(cap))}
                            >
                              {cap}
                            </button>
                          ))}
                        </div>
                        <input
                          id="new-lg-cap"
                          type="number"
                          min={4}
                          max={24}
                          className="input tabular"
                          value={maxMembers}
                          onChange={(e) => setMaxMembers(e.target.value)}
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="new-lg-consolation">
                          Consolation Bracket Name
                        </label>
                        <input
                          id="new-lg-consolation"
                          type="text"
                          className="input"
                          minLength={2}
                          maxLength={48}
                          value={consolationBracketName}
                          onChange={(e) => setConsolationBracketName(e.target.value)}
                          placeholder="Redemption Cup"
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="new-lg-corr">
                          Stat Correction (hrs)
                        </label>
                        <input
                          id="new-lg-corr"
                          type="number"
                          min={0}
                          max={168}
                          className="input tabular"
                          value={statCorrectionHours}
                          onChange={(e) => setStatCorrectionHours(e.target.value)}
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="new-lg-ir">
                          IR Passes / Season
                        </label>
                        <input
                          id="new-lg-ir"
                          type="number"
                          min={0}
                          max={4}
                          className="input tabular"
                          value={irPassesPerSeason}
                          onChange={(e) => setIrPassesPerSeason(e.target.value)}
                        />
                      </div>
                    </div>
                    <label style={CHECKBOX_ROW_STYLE}>
                      <input
                        type="checkbox"
                        checked={useLeagueMedian}
                        onChange={(e) => setUseLeagueMedian(e.target.checked)}
                      />
                      League Median Ghost for odd member counts
                    </label>
                    <label style={CHECKBOX_ROW_STYLE}>
                      <input
                        type="checkbox"
                        checked={autoRolloverAllyFlex}
                        onChange={(e) => setAutoRolloverAllyFlex(e.target.checked)}
                      />
                      Auto-carry last Ally Flex pick when eligible
                    </label>
                  </DisclosureGroup>

                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={busy || leagueName.trim().length < 2}
                  >
                    Create League
                  </button>
                </form>
              )}
            </div>
          </ModuleDisclosure>
        </>
      )}
    </div>
  );
}

function SyncStrip({
  syncStatus,
  settingsLabel,
  onJumpToSettings,
}: {
  syncStatus: SyncVerificationStatus | null;
  settingsLabel: string;
  onJumpToSettings?: (() => void) | undefined;
}) {
  const verified = Boolean(syncStatus?.verified);
  const lastSyncIso = syncStatus?.lastDeviceSyncAt ?? null;
  const lastSyncLabel = lastSyncIso
    ? `Last sync ${formatShortLocalDate(lastSyncIso)}`
    : syncStatus?.latestSnapshotDate
      ? `Latest data ${formatCalendarDate(syncStatus.latestSnapshotDate, false)}`
      : "No sync yet";
  return (
    <section
      className={`sync-strip${verified ? " is-verified" : " is-unverified"}`}
      aria-label="Your sync status"
    >
      <span className="sync-strip-label">
        <Watch size={15} aria-hidden="true" />
        Your Sync
      </span>
      <span className={verified ? "stamp stamp-turf" : "stamp stamp-correcting"}>
        {verified ? "VERIFIED" : "NOT VERIFIED"}
      </span>
      <span className="sync-strip-meta small tabular">{lastSyncLabel}</span>
      {onJumpToSettings ? (
        <button
          type="button"
          className="btn btn-secondary btn-sm sync-strip-action"
          onClick={onJumpToSettings}
        >
          <Settings size={14} aria-hidden="true" />
          {settingsLabel}
        </button>
      ) : null}
    </section>
  );
}
