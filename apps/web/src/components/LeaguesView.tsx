import {
  SCORING_PRESETS,
  type ScoringPresetId,
  type ScoringRuleset,
} from "@fantasy-fitness/scoring-engine";
import {
  Check,
  Copy,
  Lock,
  Settings,
  Shield,
  Sliders,
  Ticket,
  Trash2,
  UserMinus,
  Users,
  Watch,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  buildJoinShareUrl,
  formatCalendarDate,
  formatShortLocalDate,
  getDefaultSeasonStartMonday,
  getTimeZoneOptions,
  getTodayLocalDate,
} from "../lib/mvp-helpers.js";
import { getPublicAppOrigin } from "../lib/native-platform.js";
import type {
  InviteSummary,
  LeagueDetailResponse,
  LeagueRecord,
  MemberPreferencesPatch,
  SyncVerificationStatus,
  UpdateLeagueSettingsPayload,
} from "../lib/types.js";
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

interface LeaguesViewProps {
  leagues: LeagueRecord[];
  activeLeagueId: string;
  detail: LeagueDetailResponse;
  hasActiveLeague?: boolean | undefined;
  syncVerified?: boolean | undefined;
  invites: InviteSummary[];
  freshInviteCode: string | null;
  currentUserId: string;
  isDemoSession: boolean;
  onSelectLeague: (leagueId: string) => void;
  onOpenMatchup?: ((leagueId: string) => void) | undefined;
  onJumpToSettings?: (() => void) | undefined;
  /**
   * Signed-in production sync status. When provided (non-undefined) and the user has zero leagues,
   * the Leagues home shows a compact "Your Sync" strip linking to Settings.
   */
  syncStatus?: SyncVerificationStatus | null | undefined;
  onCreateLeague: (payload: {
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
  }) => Promise<boolean>;
  onJoinByCode: (inviteCode: string) => Promise<boolean>;
  onMintInvite: (maxUses: number, expiresInHours: number) => Promise<void>;
  onRevokeInvite: (inviteId: string) => Promise<void>;
  onPublishRuleset: (
    effectiveFromWeek: number,
    patch: Partial<ScoringRuleset>,
    presetId?: ScoringPresetId | undefined,
  ) => Promise<void>;
  onUpdateMyTeamName: (displayName: string) => Promise<boolean>;
  onUpdateMemberPrefs: (patch: MemberPreferencesPatch) => Promise<boolean>;
  onUpdateLeagueSettings: (payload: UpdateLeagueSettingsPayload) => Promise<boolean>;
  onDropMember: (targetUid: string, reason?: string) => Promise<boolean>;
  onLockSchedule: () => Promise<void>;
  onLeaveLeague: () => Promise<boolean>;
  onDeleteLeague: () => Promise<boolean>;
  onRequireSignIn: () => void;
  busy: boolean;
  readOnlyViewer?: boolean | undefined;
  mobileApps?:
    | {
        iosAppUrl: string | null;
        androidAppUrl: string | null;
      }
    | undefined;
}

export function LeaguesView({
  leagues,
  activeLeagueId,
  detail,
  hasActiveLeague = true,
  syncVerified = true,
  invites,
  freshInviteCode,
  currentUserId,
  isDemoSession,
  onSelectLeague,
  onOpenMatchup,
  onJumpToSettings,
  syncStatus,
  onCreateLeague,
  onJoinByCode,
  onMintInvite,
  onRevokeInvite,
  onPublishRuleset,
  onUpdateMyTeamName,
  onUpdateMemberPrefs,
  onUpdateLeagueSettings,
  onDropMember,
  onLockSchedule,
  onLeaveLeague,
  onDeleteLeague,
  onRequireSignIn,
  busy,
  readOnlyViewer = false,
  mobileApps,
}: LeaguesViewProps) {
  const isCommissioner = hasActiveLeague && detail.league.commissionerUid === currentUserId;
  const detectedTimeZone =
    typeof Intl !== "undefined"
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
      : "America/Los_Angeles";
  const tzOptions = getTimeZoneOptions(detectedTimeZone);
  const presetList = Object.values(SCORING_PRESETS);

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

  const [inviteMaxUses, setInviteMaxUses] = useState<string>("12");
  const [inviteHours, setInviteHours] = useState<string>("72");
  const [copiedInviteKey, setCopiedInviteKey] = useState<string | null>(null);

  const myStoredTeamName = detail.league.memberProfiles[currentUserId]?.displayName ?? "";
  const myStoredPrefs = detail.league.memberPreferences?.[currentUserId];
  const [editTeamName, setEditTeamName] = useState<string>(myStoredTeamName);
  const [editMyTz, setEditMyTz] = useState<string>(myStoredPrefs?.timeZone ?? "");
  const [editMyResetHour, setEditMyResetHour] = useState<string>(
    myStoredPrefs?.dayResetHour !== undefined ? String(myStoredPrefs.dayResetHour) : "0",
  );
  const [editLgName, setEditLgName] = useState<string>(detail.league.name);
  const [editLgTz, setEditLgTz] = useState<string>(detail.league.timezone);
  const [editLgStart, setEditLgStart] = useState<string>(detail.league.seasonStartDate);
  const [editLgTotal, setEditLgTotal] = useState<string>(String(detail.league.totalWeeks));
  const [editLgReg, setEditLgReg] = useState<string>(String(detail.league.regularSeasonWeeks));
  const [editLgCorr, setEditLgCorr] = useState<string>(String(detail.league.statCorrectionHours));
  const [editLgIr, setEditLgIr] = useState<string>(String(detail.league.irPassesPerSeason));
  const [editLgMedian, setEditLgMedian] = useState<boolean>(detail.league.useLeagueMedian);
  const [editMaxMembers, setEditMaxMembers] = useState<string>(
    String(detail.league.maxMembers ?? 12),
  );
  const [editConsolationName, setEditConsolationName] = useState<string>(
    detail.league.consolationBracketName ?? "Redemption Cup",
  );
  const [editAutoRollover, setEditAutoRollover] = useState<boolean>(
    detail.league.autoRolloverAllyFlex !== false,
  );
  const [confirmDropUid, setConfirmDropUid] = useState<string | null>(null);
  const [dropReason, setDropReason] = useState<string>("");
  const [confirmDangerAction, setConfirmDangerAction] = useState<"leave" | "delete" | null>(null);

  const nextEditableWeek = Math.min(detail.league.totalWeeks, detail.currentWeekNumber + 1);
  const [ruleEffectiveWeek, setRuleEffectiveWeek] = useState<string>(String(nextEditableWeek));
  const [rulePresetId, setRulePresetId] = useState<ScoringPresetId | "">(
    detail.league.scoringPreset ?? "",
  );
  const [stepsPts, setStepsPts] = useState<string>(
    String(detail.rulesets[detail.rulesets.length - 1]?.ruleset.stepsTier1PerThousand ?? 1),
  );
  const [zone2Pts, setZone2Pts] = useState<string>(
    String(detail.rulesets[detail.rulesets.length - 1]?.ruleset.zone2PointsPerMinute ?? 0.15),
  );
  const [sleepSweetPts, setSleepSweetPts] = useState<string>(
    String(detail.rulesets[detail.rulesets.length - 1]?.ruleset.sleepSweetSpotPoints ?? 5),
  );

  useEffect(() => {
    setRuleEffectiveWeek(String(Math.min(detail.league.totalWeeks, detail.currentWeekNumber + 1)));
    setRulePresetId(detail.league.scoringPreset ?? "");
    const latest = detail.rulesets[detail.rulesets.length - 1]?.ruleset;
    setStepsPts(String(latest?.stepsTier1PerThousand ?? 1));
    setZone2Pts(String(latest?.zone2PointsPerMinute ?? 0.15));
    setSleepSweetPts(String(latest?.sleepSweetSpotPoints ?? 5));
  }, [
    detail.league.totalWeeks,
    detail.league.scoringPreset,
    detail.currentWeekNumber,
    detail.rulesets,
  ]);

  useEffect(() => {
    setEditTeamName(myStoredTeamName);
    setEditMyTz(detail.league.memberPreferences?.[currentUserId]?.timeZone ?? "");
    const resetVal = detail.league.memberPreferences?.[currentUserId]?.dayResetHour;
    setEditMyResetHour(resetVal !== undefined ? String(resetVal) : "0");
    setEditLgName(detail.league.name);
    setEditLgTz(detail.league.timezone);
    setEditLgStart(detail.league.seasonStartDate);
    setEditLgTotal(String(detail.league.totalWeeks));
    setEditLgReg(String(detail.league.regularSeasonWeeks));
    setEditLgCorr(String(detail.league.statCorrectionHours));
    setEditLgIr(String(detail.league.irPassesPerSeason));
    setEditLgMedian(detail.league.useLeagueMedian);
    setEditMaxMembers(String(detail.league.maxMembers ?? 12));
    setEditConsolationName(detail.league.consolationBracketName ?? "Redemption Cup");
    setEditAutoRollover(detail.league.autoRolloverAllyFlex !== false);
    setConfirmDropUid(null);
    setDropReason("");
    setConfirmDangerAction(null);
  }, [detail.league, currentUserId, myStoredTeamName]);

  async function copyInvite(key: string, text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setCopiedInviteKey(key);
    setTimeout(() => setCopiedInviteKey((prev) => (prev === key ? null : prev)), 1800);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="module">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <Users size={16} aria-hidden="true" />
            My Leagues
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
        <div className="module-body">
          {leagues.length === 0 ? (
            <div className="alert-banner alert-neutral">
              <span className="small muted">
                {readOnlyViewer
                  ? "You haven't joined a private league yet. Create a league or paste an invite code inside the Fantasy Fitness mobile app."
                  : "You haven't joined a private league yet. Create a new league below or paste an invite code from a commissioner to get started."}
              </span>
            </div>
          ) : (
            <div className="ally-grid">
              {leagues.map((lg) => {
                const isComm = lg.commissionerUid === currentUserId;
                const isSelected = lg.leagueId === activeLeagueId;
                return (
                  <div
                    key={lg.leagueId}
                    className={`ally-card league-hub-card${isSelected ? " is-selected" : ""}`}
                  >
                    <button
                      type="button"
                      className="league-hub-select"
                      aria-pressed={isSelected}
                      onClick={() => onSelectLeague(lg.leagueId)}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          width: "100%",
                          gap: "8px",
                          flexWrap: "wrap",
                        }}
                      >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                          <TeamShield userId={lg.leagueId} displayName={lg.name} size="sm" />
                          <strong style={{ fontSize: "0.94rem" }}>{lg.name}</strong>
                        </span>
                        <span style={{ display: "inline-flex", gap: "4px", flexWrap: "wrap" }}>
                          {!lg.isDemo ? (
                            <span className={isComm ? "stamp stamp-navy" : "stamp stamp-upcoming"}>
                              {isComm ? "COMMISH" : "MANAGER"}
                            </span>
                          ) : null}
                          <span className={lg.isDemo ? "stamp stamp-navy" : "stamp stamp-turf"}>
                            {lg.isDemo ? "DEMO" : "ACTIVE"}
                          </span>
                        </span>
                      </div>
                      <span className="small muted tabular">
                        {lg.memberUids.length}/{lg.maxMembers ?? 12} managers ·{" "}
                        {lg.regularSeasonWeeks} reg + {lg.totalWeeks - lg.regularSeasonWeeks}{" "}
                        playoff wks · Kickoff {formatCalendarDate(lg.seasonStartDate, false)}
                      </span>
                    </button>
                    {onOpenMatchup ? (
                      <div className="league-hub-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onOpenMatchup(lg.leagueId)}
                        >
                          Open Matchup
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {leagues.length === 0 && !isDemoSession && syncStatus !== undefined ? (
        <SyncStrip
          syncStatus={syncStatus}
          settingsLabel={readOnlyViewer ? "Open Account" : "Open Settings"}
          onJumpToSettings={onJumpToSettings}
        />
      ) : null}

      {readOnlyViewer ? (
        <>
          <section className="module" aria-label="Manage leagues in mobile app">
            <div className="module-bar">
              <h3 className="module-bar-title">
                <Shield size={16} aria-hidden="true" />
                Create, Join &amp; Manage Leagues
              </h3>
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

          {hasActiveLeague ? (
            <div className="grid-2">
              <section className="module" aria-label="Scoring ruleset versions">
                <div className="module-bar">
                  <h3 className="module-bar-title">
                    <Sliders size={16} aria-hidden="true" />
                    Scoring Ruleset Versions
                  </h3>
                  <span className="stamp stamp-dark">
                    <Lock size={11} aria-hidden="true" />
                    Past Weeks Immutable
                  </span>
                </div>
                <div
                  className="module-body"
                  style={{ display: "flex", flexDirection: "column", gap: "8px" }}
                >
                  {detail.rulesets.map((rs) => (
                    <div
                      key={rs.rulesetId}
                      style={{
                        padding: "10px 12px",
                        borderRadius: "var(--radius-sm)",
                        background: "var(--bg-zebra)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "8px",
                        }}
                      >
                        <strong>Ruleset v{rs.version}</strong>
                        <span className="stamp stamp-navy tabular">
                          From Week {rs.effectiveFromWeek}
                        </span>
                      </div>
                      <div className="small muted tabular" style={{ marginTop: "4px" }}>
                        Steps {rs.ruleset.stepsTier1PerThousand}/1k · Sleep sweet spot{" "}
                        {rs.ruleset.sleepSweetSpotPoints} pts · Zone 2{" "}
                        {rs.ruleset.zone2PointsPerMinute}/m
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="module" aria-label="League roster">
                <div className="module-bar">
                  <h3 className="module-bar-title">
                    <Users size={16} aria-hidden="true" />
                    League Roster ({detail.league.memberUids.length}/
                    {detail.league.maxMembers ?? 12})
                  </h3>
                </div>
                <div className="module-body">
                  <div className="roster-manage-list">
                    {detail.league.memberUids.map((uid) => {
                      const prof = detail.league.memberProfiles[uid];
                      const memberPrefs = detail.league.memberPreferences?.[uid];
                      const isLeagueComm = uid === detail.league.commissionerUid;
                      return (
                        <div key={uid} className="roster-manage-row">
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "8px",
                              minWidth: 0,
                            }}
                          >
                            <TeamShield
                              userId={uid}
                              displayName={prof?.displayName ?? uid}
                              size="sm"
                            />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 700, fontSize: "0.86rem" }}>
                                {prof?.displayName ?? uid}
                              </div>
                              <div className="small muted tabular">
                                {isLeagueComm ? "Commissioner" : "Manager"}
                                {memberPrefs?.timeZone ? ` · ${memberPrefs.timeZone}` : ""}
                                {memberPrefs?.dayResetHour
                                  ? ` · Reset ${memberPrefs.dayResetHour}:00`
                                  : ""}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="grid-2">
            <section className="module">
              <div className="module-bar">
                <h3 className="module-bar-title">
                  <Ticket size={16} aria-hidden="true" />
                  Join Private League
                </h3>
              </div>
              <div className="module-body">
                {isDemoSession ? (
                  <div className="alert-banner alert-neutral">
                    <span className="small muted">
                      Sign in with Google to redeem a private invite code.
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={onRequireSignIn}
                    >
                      Sign In
                    </button>
                  </div>
                ) : !syncVerified ? (
                  <div className="alert-banner alert-error">
                    <span className="small">
                      Verify your wearable or activity sync before joining a private league.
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
            </section>

            <section className="module">
              <div className="module-bar">
                <h3 className="module-bar-title">
                  <Shield size={16} aria-hidden="true" />
                  Create Private League
                </h3>
              </div>
              <div className="module-body">
                {isDemoSession ? (
                  <div className="alert-banner alert-neutral">
                    <span className="small muted">
                      Sign in with Google to launch a private 16-week league.
                    </span>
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
                        timezone === "__custom"
                          ? customTimezone.trim() || timezone
                          : timezone.trim();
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

                    <div className="grid-2">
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
                      <div className="field-group" style={{ gridColumn: "1 / -1" }}>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "8px",
                            flexWrap: "wrap",
                          }}
                        >
                          <label className="field-label" htmlFor="new-lg-start">
                            Season Start Date (Week 1 Monday)
                          </label>
                          <div style={{ display: "flex", gap: "6px" }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => {
                                const activeTz =
                                  timezone === "__custom"
                                    ? customTimezone.trim() || "UTC"
                                    : timezone;
                                const todayYmd = getTodayLocalDate(activeTz);
                                const dt = new Date(`${todayYmd}T12:00:00.000Z`);
                                const day = dt.getUTCDay();
                                const offset = day === 0 ? -6 : 1 - day;
                                dt.setUTCDate(dt.getUTCDate() + offset);
                                setSeasonStartDate(dt.toISOString().slice(0, 10));
                              }}
                            >
                              This Mon
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => {
                                const activeTz =
                                  timezone === "__custom"
                                    ? customTimezone.trim() || "UTC"
                                    : timezone;
                                setSeasonStartDate(getDefaultSeasonStartMonday(activeTz));
                              }}
                            >
                              Next Mon
                            </button>
                          </div>
                        </div>
                        <input
                          id="new-lg-start"
                          type="date"
                          className="input tabular"
                          value={seasonStartDate}
                          onChange={(e) => setSeasonStartDate(e.target.value)}
                          required
                        />
                        <span className="small muted">
                          Mid-week starts default to next Monday so Week 1 gives every manager a
                          full 7-day slate.
                        </span>
                      </div>

                      <div className="field-group" style={{ gridColumn: "1 / -1" }}>
                        <span className="field-label">Quick Season Length</span>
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
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "6px",
                          }}
                        >
                          <label className="field-label" htmlFor="new-lg-cap">
                            Max Managers (4–24)
                          </label>
                          <div style={{ display: "flex", gap: "4px" }}>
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
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        minHeight: "44px",
                        fontSize: "0.85rem",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={useLeagueMedian}
                        onChange={(e) => setUseLeagueMedian(e.target.checked)}
                      />
                      Enable League Median Ghost for odd member counts
                    </label>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        minHeight: "44px",
                        fontSize: "0.85rem",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={autoRolloverAllyFlex}
                        onChange={(e) => setAutoRolloverAllyFlex(e.target.checked)}
                      />
                      Auto-carry last Ally Flex pick when eligible (recommended)
                    </label>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={busy || leagueName.trim().length < 2}
                    >
                      Create Private League
                    </button>
                  </form>
                )}
              </div>
            </section>
          </div>

          {hasActiveLeague ? (
            <>
              <div className="grid-2">
                <section className="module">
                  <div className="module-bar">
                    <h3 className="module-bar-title">Commissioner Invite Manager</h3>
                    <span className="module-bar-sub tabular">{invites.length} minted</span>
                  </div>
                  <div className="module-body">
                    {isDemoSession ? (
                      <p className="muted small" style={{ margin: 0 }}>
                        Sign in and create a private league to mint revocable member invite links.
                      </p>
                    ) : detail.league.isDemo ? (
                      <p className="muted small" style={{ margin: 0 }}>
                        Demo sandbox leagues do not support private invite links. Create or select a
                        private league above.
                      </p>
                    ) : !isCommissioner ? (
                      <p className="muted small" style={{ margin: 0 }}>
                        Only the league commissioner can mint or revoke invites.
                      </p>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                        <div
                          style={{
                            display: "flex",
                            gap: "8px",
                            flexWrap: "wrap",
                            alignItems: "end",
                          }}
                        >
                          <div className="field-group" style={{ width: "110px" }}>
                            <label className="field-label" htmlFor="inv-uses">
                              Max Uses
                            </label>
                            <input
                              id="inv-uses"
                              type="number"
                              min={1}
                              max={50}
                              className="input tabular"
                              value={inviteMaxUses}
                              onChange={(e) => setInviteMaxUses(e.target.value)}
                            />
                          </div>
                          <div className="field-group" style={{ width: "120px" }}>
                            <label className="field-label" htmlFor="inv-hours">
                              Expires (hrs)
                            </label>
                            <input
                              id="inv-hours"
                              type="number"
                              min={1}
                              max={720}
                              className="input tabular"
                              value={inviteHours}
                              onChange={(e) => setInviteHours(e.target.value)}
                            />
                          </div>
                          <button
                            type="button"
                            className="btn btn-turf"
                            disabled={busy}
                            onClick={() =>
                              void onMintInvite(
                                parseNumberInput(inviteMaxUses, 12),
                                parseNumberInput(inviteHours, 72),
                              )
                            }
                          >
                            Mint Invite Code
                          </button>
                        </div>

                        {freshInviteCode ? (
                          <div className="alert-banner alert-success">
                            <div className="break-token" style={{ flex: "1 1 220px" }}>
                              <strong>New Invite Link (copy once):</strong>
                              {typeof window !== "undefined" ? (
                                <div
                                  className="code-block break-token"
                                  style={{ marginTop: "6px" }}
                                >
                                  {buildJoinShareUrl(getPublicAppOrigin(), freshInviteCode)}
                                </div>
                              ) : null}
                              <div className="small muted" style={{ marginTop: "4px" }}>
                                Raw code: <code>{freshInviteCode}</code>
                              </div>
                            </div>
                            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                              {typeof window !== "undefined" ? (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() =>
                                    void copyInvite(
                                      "link",
                                      buildJoinShareUrl(getPublicAppOrigin(), freshInviteCode),
                                    )
                                  }
                                >
                                  {copiedInviteKey === "link" ? (
                                    <Check size={14} aria-hidden="true" />
                                  ) : (
                                    <Copy size={14} aria-hidden="true" />
                                  )}
                                  {copiedInviteKey === "link" ? "Copied Link" : "Copy Link"}
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => void copyInvite("code", freshInviteCode)}
                              >
                                {copiedInviteKey === "code" ? (
                                  <Check size={14} aria-hidden="true" />
                                ) : (
                                  <Copy size={14} aria-hidden="true" />
                                )}
                                {copiedInviteKey === "code" ? "Copied Code" : "Copy Code"}
                              </button>
                            </div>
                          </div>
                        ) : null}

                        {invites.map((inv) => (
                          <div
                            key={inv.inviteId}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "8px",
                              flexWrap: "wrap",
                              padding: "9px 11px",
                              borderRadius: "var(--radius-sm)",
                              background: "var(--bg-zebra)",
                              border: "1px solid var(--border-subtle)",
                            }}
                          >
                            <div className="small tabular">
                              <strong>Invite {inv.inviteId.slice(0, 10)}</strong> · {inv.usedCount}/
                              {inv.maxUses} used
                            </div>
                            {inv.revokedAt ? (
                              <span className="stamp stamp-upcoming">Revoked</span>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                disabled={busy}
                                onClick={() => void onRevokeInvite(inv.inviteId)}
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
                </section>

                <section className="module">
                  <div className="module-bar">
                    <h3 className="module-bar-title">
                      <Sliders size={16} aria-hidden="true" />
                      Scoring Ruleset Versions
                    </h3>
                    <span className="stamp stamp-dark">
                      <Lock size={11} aria-hidden="true" />
                      Past Weeks Immutable
                    </span>
                  </div>
                  <div className="module-body">
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "8px",
                        marginBottom: "14px",
                      }}
                    >
                      {detail.rulesets.map((rs) => (
                        <div
                          key={rs.rulesetId}
                          style={{
                            padding: "10px 12px",
                            borderRadius: "var(--radius-sm)",
                            background: "var(--bg-zebra)",
                            border: "1px solid var(--border-subtle)",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "8px",
                            }}
                          >
                            <strong>Ruleset v{rs.version}</strong>
                            <span className="stamp stamp-navy tabular">
                              From Week {rs.effectiveFromWeek}
                            </span>
                          </div>
                          <div className="small muted tabular" style={{ marginTop: "4px" }}>
                            Steps {rs.ruleset.stepsTier1PerThousand}/1k · Sleep sweet spot{" "}
                            {rs.ruleset.sleepSweetSpotPoints} pts · Zone 2{" "}
                            {rs.ruleset.zone2PointsPerMinute}
                            /m
                          </div>
                        </div>
                      ))}
                    </div>

                    {isCommissioner && detail.currentWeekNumber < detail.league.totalWeeks ? (
                      <form
                        style={{ display: "flex", flexDirection: "column", gap: "10px" }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          void onPublishRuleset(
                            parseNumberInput(ruleEffectiveWeek, nextEditableWeek),
                            {
                              stepsTier1PerThousand: parseNumberInput(stepsPts, 1),
                              zone2PointsPerMinute: parseNumberInput(zone2Pts, 0.15),
                              sleepSweetSpotPoints: parseNumberInput(sleepSweetPts, 5),
                            },
                            rulePresetId || undefined,
                          );
                        }}
                      >
                        <fieldset className="preset-grid-fieldset">
                          <legend className="field-label" style={{ marginBottom: "6px" }}>
                            Apply Preset Starting Effective Week
                          </legend>
                          <div className="preset-grid">
                            {presetList.map((preset) => (
                              <button
                                key={preset.id}
                                type="button"
                                className="preset-card"
                                aria-pressed={rulePresetId === preset.id}
                                onClick={() => {
                                  setRulePresetId(preset.id);
                                  setStepsPts(String(preset.ruleset.stepsTier1PerThousand));
                                  setZone2Pts(String(preset.ruleset.zone2PointsPerMinute));
                                  setSleepSweetPts(String(preset.ruleset.sleepSweetSpotPoints));
                                }}
                              >
                                <div className="preset-card-title">{preset.name}</div>
                                <div className="preset-card-sub">{preset.subtitle}</div>
                              </button>
                            ))}
                          </div>
                        </fieldset>
                        <div className="grid-2">
                          <div className="field-group">
                            <label className="field-label" htmlFor="rule-eff-week">
                              Effective Future Week (&gt; {detail.currentWeekNumber})
                            </label>
                            <input
                              id="rule-eff-week"
                              type="number"
                              min={detail.currentWeekNumber + 1}
                              max={detail.league.totalWeeks}
                              className="input tabular"
                              value={ruleEffectiveWeek}
                              onChange={(e) => setRuleEffectiveWeek(e.target.value)}
                            />
                          </div>
                          <div className="field-group">
                            <label className="field-label" htmlFor="rule-steps">
                              Steps / 1k Pts
                            </label>
                            <input
                              id="rule-steps"
                              type="number"
                              step="0.25"
                              min="0"
                              className="input tabular"
                              value={stepsPts}
                              onChange={(e) => setStepsPts(e.target.value)}
                            />
                          </div>
                          <div className="field-group">
                            <label className="field-label" htmlFor="rule-zone2">
                              Zone 2 Pts / Min
                            </label>
                            <input
                              id="rule-zone2"
                              type="number"
                              step="0.05"
                              min="0"
                              className="input tabular"
                              value={zone2Pts}
                              onChange={(e) => setZone2Pts(e.target.value)}
                            />
                          </div>
                          <div className="field-group">
                            <label className="field-label" htmlFor="rule-sleep">
                              Sleep Sweet Spot Pts
                            </label>
                            <input
                              id="rule-sleep"
                              type="number"
                              step="0.5"
                              min="0"
                              className="input tabular"
                              value={sleepSweetPts}
                              onChange={(e) => setSleepSweetPts(e.target.value)}
                            />
                          </div>
                        </div>
                        <button type="submit" className="btn btn-secondary" disabled={busy}>
                          Publish Future Ruleset Version
                        </button>
                      </form>
                    ) : null}
                  </div>
                </section>
              </div>

              {!isDemoSession && !detail.league.isDemo ? (
                <section className="module" aria-label="League settings and lifecycle">
                  <div className="module-bar">
                    <h3 className="module-bar-title">
                      <Shield size={16} aria-hidden="true" />
                      Team Identity, Settings &amp; Lifecycle · {detail.league.name}
                    </h3>
                    {detail.league.lockedSchedule?.length ? (
                      <span className="stamp stamp-dark">
                        <Lock size={11} aria-hidden="true" style={{ marginRight: "4px" }} />
                        SCHEDULE LOCKED
                      </span>
                    ) : detail.currentWeekNumber > 0 ? (
                      <span className="stamp stamp-navy">SEASON ACTIVE</span>
                    ) : (
                      <span className="stamp stamp-correcting">PRE-SEASON EDITABLE</span>
                    )}
                  </div>
                  <div
                    className="module-body"
                    style={{ display: "flex", flexDirection: "column", gap: "14px" }}
                  >
                    <div className="lobby-section">
                      <div
                        style={{
                          display: "flex",
                          alignItems: "flex-end",
                          justifyContent: "space-between",
                          gap: "12px",
                          flexWrap: "wrap",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                          <TeamShield
                            userId={currentUserId}
                            displayName={editTeamName || "M"}
                            size="md"
                          />
                          <div className="field-group" style={{ minWidth: "220px" }}>
                            <label className="field-label" htmlFor="edit-team-name">
                              My Team Display Name
                            </label>
                            <input
                              id="edit-team-name"
                              type="text"
                              className="input"
                              maxLength={40}
                              value={editTeamName}
                              onChange={(e) => setEditTeamName(e.target.value)}
                            />
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={
                            busy ||
                            editTeamName.trim().length < 2 ||
                            editTeamName.trim() === myStoredTeamName
                          }
                          onClick={() => void onUpdateMyTeamName(editTeamName.trim())}
                        >
                          Save Team Name
                        </button>
                      </div>
                    </div>

                    {(() => {
                      const prefsLocked =
                        !detail.league.isDemo &&
                        (Boolean(detail.league.lockedSchedule?.length) ||
                          detail.currentWeekNumber > 0);
                      return (
                        <div className="lobby-section">
                          <form
                            style={{ display: "flex", flexDirection: "column", gap: "10px" }}
                            onSubmit={(e) => {
                              e.preventDefault();
                              const parsedHour = Math.max(
                                0,
                                Math.min(12, Math.round(parseNumberInput(editMyResetHour, 0))),
                              );
                              void onUpdateMemberPrefs({
                                timeZone: editMyTz ? editMyTz : null,
                                dayResetHour: parsedHour,
                              });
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
                              <strong style={{ fontSize: "0.86rem" }}>
                                Personal Timezone &amp; Night-Shift Cutoff
                              </strong>
                              {prefsLocked ? (
                                <span className="stamp stamp-dark">LOCKED IN SEASON</span>
                              ) : (
                                <span className="stamp stamp-turf">PRE-SEASON EDITABLE</span>
                              )}
                            </div>
                            <p className="small muted" style={{ margin: 0 }}>
                              Traveling or working night shifts? Set your own home timezone and
                              shift cutoff hour (for example, 4:00 AM groups overnight activity
                              under yesterday) before Week 1 starts.
                            </p>
                            <div className="grid-2">
                              <div className="field-group">
                                <label className="field-label" htmlFor="edit-my-tz">
                                  Personal Timezone
                                </label>
                                <select
                                  id="edit-my-tz"
                                  className="input"
                                  disabled={prefsLocked}
                                  value={editMyTz}
                                  onChange={(e) => setEditMyTz(e.target.value)}
                                >
                                  <option value="">
                                    League Default ({detail.league.timezone})
                                  </option>
                                  {getTimeZoneOptions(editMyTz || detail.league.timezone).map(
                                    (tz) => (
                                      <option key={tz.value} value={tz.value}>
                                        {tz.label}
                                      </option>
                                    ),
                                  )}
                                </select>
                              </div>
                              <div className="field-group">
                                <label className="field-label" htmlFor="edit-my-reset-hour">
                                  Day Reset Hour (Shift Cutoff)
                                </label>
                                <select
                                  id="edit-my-reset-hour"
                                  className="input tabular"
                                  disabled={prefsLocked}
                                  value={editMyResetHour}
                                  onChange={(e) => setEditMyResetHour(e.target.value)}
                                >
                                  <option value="0">12:00 AM Midnight (Standard)</option>
                                  <option value="1">1:00 AM</option>
                                  <option value="2">2:00 AM</option>
                                  <option value="3">3:00 AM</option>
                                  <option value="4">4:00 AM (Night-Shift Cutoff)</option>
                                  <option value="5">5:00 AM</option>
                                  <option value="6">6:00 AM</option>
                                  <option value="7">7:00 AM</option>
                                  <option value="8">8:00 AM</option>
                                  <option value="9">9:00 AM</option>
                                  <option value="10">10:00 AM</option>
                                  <option value="11">11:00 AM</option>
                                  <option value="12">12:00 PM Noon</option>
                                </select>
                              </div>
                            </div>
                            <div>
                              <button
                                type="submit"
                                className="btn btn-secondary btn-sm"
                                disabled={busy || prefsLocked}
                              >
                                Save Personal Schedule
                              </button>
                            </div>
                          </form>
                        </div>
                      );
                    })()}

                    {isCommissioner && !detail.league.isDemo
                      ? (() => {
                          const isLocked =
                            Boolean(detail.league.lockedSchedule?.length) ||
                            detail.currentWeekNumber > 0;
                          return (
                            <div className="lobby-section">
                              <form
                                style={{ display: "flex", flexDirection: "column", gap: "10px" }}
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const parsedMaxMembers = Math.max(
                                    Math.max(4, detail.league.memberUids.length),
                                    Math.min(
                                      24,
                                      Math.round(
                                        parseNumberInput(
                                          editMaxMembers,
                                          detail.league.maxMembers ?? 12,
                                        ),
                                      ),
                                    ),
                                  );
                                  const parsedConsolation = editConsolationName.trim();
                                  const payload: UpdateLeagueSettingsPayload = {
                                    name: editLgName.trim(),
                                    maxMembers: parsedMaxMembers,
                                    ...(parsedConsolation.length >= 2
                                      ? { consolationBracketName: parsedConsolation }
                                      : {}),
                                    autoRolloverAllyFlex: editAutoRollover,
                                  };
                                  if (!isLocked) {
                                    payload.timezone = editLgTz.trim();
                                    payload.seasonStartDate = editLgStart;
                                    payload.totalWeeks = parseNumberInput(
                                      editLgTotal,
                                      detail.league.totalWeeks,
                                    );
                                    payload.regularSeasonWeeks = parseNumberInput(
                                      editLgReg,
                                      detail.league.regularSeasonWeeks,
                                    );
                                    payload.statCorrectionHours = parseNumberInput(
                                      editLgCorr,
                                      detail.league.statCorrectionHours,
                                    );
                                    payload.irPassesPerSeason = parseNumberInput(
                                      editLgIr,
                                      detail.league.irPassesPerSeason,
                                    );
                                    payload.useLeagueMedian = editLgMedian;
                                  }
                                  void onUpdateLeagueSettings(payload);
                                }}
                              >
                                <div className="grid-2">
                                  <div className="field-group">
                                    <label className="field-label" htmlFor="edit-lg-name">
                                      League Name (Editable Anytime)
                                    </label>
                                    <input
                                      id="edit-lg-name"
                                      type="text"
                                      className="input"
                                      minLength={2}
                                      maxLength={64}
                                      value={editLgName}
                                      onChange={(e) => setEditLgName(e.target.value)}
                                      required
                                    />
                                  </div>
                                  <div className="field-group">
                                    <label className="field-label" htmlFor="edit-lg-consolation">
                                      Consolation Bracket Name (Editable)
                                    </label>
                                    <input
                                      id="edit-lg-consolation"
                                      type="text"
                                      className="input"
                                      minLength={2}
                                      maxLength={48}
                                      value={editConsolationName}
                                      onChange={(e) => setEditConsolationName(e.target.value)}
                                    />
                                  </div>
                                  <div className="field-group">
                                    <label className="field-label" htmlFor="edit-lg-cap">
                                      Max Managers (Editable · 4–24)
                                    </label>
                                    <input
                                      id="edit-lg-cap"
                                      type="number"
                                      min={Math.max(4, detail.league.memberUids.length)}
                                      max={24}
                                      className="input tabular"
                                      value={editMaxMembers}
                                      onChange={(e) => setEditMaxMembers(e.target.value)}
                                    />
                                  </div>
                                  <div className="field-group">
                                    <label className="field-label" htmlFor="edit-lg-tz">
                                      League Timezone
                                    </label>
                                    <select
                                      id="edit-lg-tz"
                                      className="input"
                                      disabled={isLocked}
                                      value={editLgTz}
                                      onChange={(e) => setEditLgTz(e.target.value)}
                                    >
                                      {getTimeZoneOptions(editLgTz).map((tz) => (
                                        <option key={tz.value} value={tz.value}>
                                          {tz.label}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div className="field-group">
                                    <label className="field-label" htmlFor="edit-lg-start">
                                      Season Start Date
                                    </label>
                                    <input
                                      id="edit-lg-start"
                                      type="date"
                                      className="input tabular"
                                      disabled={isLocked}
                                      value={editLgStart}
                                      onChange={(e) => setEditLgStart(e.target.value)}
                                    />
                                  </div>
                                  <div className="field-group">
                                    <label className="field-label" htmlFor="edit-lg-total">
                                      Total Weeks
                                    </label>
                                    <input
                                      id="edit-lg-total"
                                      type="number"
                                      min={2}
                                      max={26}
                                      className="input tabular"
                                      disabled={isLocked}
                                      value={editLgTotal}
                                      onChange={(e) => setEditLgTotal(e.target.value)}
                                    />
                                  </div>
                                  <div className="field-group">
                                    <label className="field-label" htmlFor="edit-lg-reg">
                                      Regular Weeks
                                    </label>
                                    <input
                                      id="edit-lg-reg"
                                      type="number"
                                      min={1}
                                      max={26}
                                      className="input tabular"
                                      disabled={isLocked}
                                      value={editLgReg}
                                      onChange={(e) => setEditLgReg(e.target.value)}
                                    />
                                  </div>
                                  <div className="field-group">
                                    <label className="field-label" htmlFor="edit-lg-corr">
                                      Stat Correction (hrs)
                                    </label>
                                    <input
                                      id="edit-lg-corr"
                                      type="number"
                                      min={0}
                                      max={168}
                                      className="input tabular"
                                      disabled={isLocked}
                                      value={editLgCorr}
                                      onChange={(e) => setEditLgCorr(e.target.value)}
                                    />
                                  </div>
                                  <div className="field-group">
                                    <label className="field-label" htmlFor="edit-lg-ir">
                                      IR Passes / Season
                                    </label>
                                    <input
                                      id="edit-lg-ir"
                                      type="number"
                                      min={0}
                                      max={4}
                                      className="input tabular"
                                      disabled={isLocked}
                                      value={editLgIr}
                                      onChange={(e) => setEditLgIr(e.target.value)}
                                    />
                                  </div>
                                </div>
                                <label
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "8px",
                                    minHeight: "44px",
                                    fontSize: "0.85rem",
                                    cursor: isLocked ? "not-allowed" : "pointer",
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    disabled={isLocked}
                                    checked={editLgMedian}
                                    onChange={(e) => setEditLgMedian(e.target.checked)}
                                  />
                                  Enable League Median Ghost for odd member counts
                                </label>
                                <label
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "8px",
                                    minHeight: "44px",
                                    fontSize: "0.85rem",
                                    cursor: "pointer",
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={editAutoRollover}
                                    onChange={(e) => setEditAutoRollover(e.target.checked)}
                                  />
                                  Auto-carry last Ally Flex pick when eligible (Editable Anytime)
                                </label>
                                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                                  <button
                                    type="submit"
                                    className="btn btn-primary btn-sm"
                                    disabled={busy || editLgName.trim().length < 2}
                                  >
                                    Save Settings
                                  </button>
                                  {!detail.league.lockedSchedule?.length ? (
                                    <button
                                      type="button"
                                      className="btn btn-turf btn-sm"
                                      disabled={busy || detail.league.memberUids.length < 2}
                                      onClick={() => void onLockSchedule()}
                                    >
                                      <Lock size={14} aria-hidden="true" />
                                      Lock Season Schedule
                                    </button>
                                  ) : null}
                                </div>
                              </form>
                            </div>
                          );
                        })()
                      : null}

                    <div className="lobby-section">
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "8px",
                          marginBottom: "8px",
                          flexWrap: "wrap",
                        }}
                      >
                        <strong style={{ fontSize: "0.86rem" }}>
                          League Roster ({detail.league.memberUids.length}/
                          {detail.league.maxMembers ?? 12})
                        </strong>
                        {isCommissioner ? (
                          <span className="small muted">
                            Mid-season drops convert future open matchups cleanly to League Median
                          </span>
                        ) : null}
                      </div>
                      <div className="roster-manage-list">
                        {detail.league.memberUids.map((uid) => {
                          const prof = detail.league.memberProfiles[uid];
                          const memberPrefs = detail.league.memberPreferences?.[uid];
                          const isLeagueComm = uid === detail.league.commissionerUid;
                          return (
                            <div key={uid} className="roster-manage-row">
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "8px",
                                  minWidth: 0,
                                }}
                              >
                                <TeamShield
                                  userId={uid}
                                  displayName={prof?.displayName ?? uid}
                                  size="sm"
                                />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 700, fontSize: "0.86rem" }}>
                                    {prof?.displayName ?? uid}
                                  </div>
                                  <div className="small muted tabular">
                                    {isLeagueComm ? "Commissioner" : "Manager"}
                                    {memberPrefs?.timeZone ? ` · ${memberPrefs.timeZone}` : ""}
                                    {memberPrefs?.dayResetHour
                                      ? ` · Reset ${memberPrefs.dayResetHour}:00`
                                      : ""}
                                  </div>
                                </div>
                              </div>
                              {isCommissioner && !isLeagueComm ? (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  disabled={busy}
                                  onClick={() => {
                                    setConfirmDropUid(uid);
                                    setDropReason("");
                                  }}
                                >
                                  <UserMinus size={14} aria-hidden="true" />
                                  Drop
                                </button>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>

                      {confirmDropUid ? (
                        <div
                          className="alert-banner alert-error"
                          style={{ marginTop: "10px", marginBottom: 0 }}
                        >
                          <div style={{ flex: "1 1 240px" }}>
                            <div className="small" style={{ marginBottom: "6px" }}>
                              <strong>
                                Drop{" "}
                                {detail.league.memberProfiles[confirmDropUid]?.displayName ??
                                  confirmDropUid}{" "}
                                from {detail.league.name}?
                              </strong>{" "}
                              Future unfinalized matchups convert to League Median; historical weeks
                              stay intact.
                            </div>
                            <input
                              type="text"
                              className="input"
                              maxLength={80}
                              placeholder="Optional note (e.g. Busy summer)"
                              value={dropReason}
                              onChange={(e) => setDropReason(e.target.value)}
                            />
                          </div>
                          <div style={{ display: "flex", gap: "6px" }}>
                            <button
                              type="button"
                              className="btn btn-red btn-sm"
                              disabled={busy}
                              onClick={() => {
                                const target = confirmDropUid;
                                const reasonText = dropReason.trim();
                                void onDropMember(target, reasonText || undefined).then((ok) => {
                                  if (ok) {
                                    setConfirmDropUid(null);
                                    setDropReason("");
                                  }
                                });
                              }}
                            >
                              Confirm Drop
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => {
                                setConfirmDropUid(null);
                                setDropReason("");
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : null}

                      {Object.values(detail.league.departedMembers ?? {}).length > 0 ? (
                        <div
                          style={{
                            marginTop: "8px",
                            display: "flex",
                            gap: "6px",
                            flexWrap: "wrap",
                          }}
                        >
                          {Object.values(detail.league.departedMembers ?? {}).map((dep) => (
                            <span key={dep.uid} className="stamp stamp-upcoming tabular">
                              {dep.displayName} · Departed Wk {dep.departedFromWeek}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    {(() => {
                      const isMultiActiveReal =
                        detail.league.memberUids.length > 1 &&
                        (Boolean(detail.league.lockedSchedule?.length) ||
                          (detail.currentWeekNumber > 0 && !detail.league.isDemo));
                      const canLeave =
                        (!isCommissioner || detail.league.memberUids.length <= 1) &&
                        !isMultiActiveReal;
                      const canDelete = isCommissioner && !isMultiActiveReal;
                      return (
                        <div className="danger-zone">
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
                              <strong
                                style={{ fontSize: "0.86rem", color: "var(--broadcast-red)" }}
                              >
                                League Departure &amp; Deletion
                              </strong>
                              <div className="small muted">
                                {isMultiActiveReal
                                  ? "Active or schedule-locked multi-member leagues stay preserved to protect season records."
                                  : "Available while pre-season/unlocked, solo, or inside a Demo sandbox."}
                              </div>
                            </div>
                            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                              {!isCommissioner || detail.league.memberUids.length <= 1 ? (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  disabled={busy || !canLeave}
                                  onClick={() => setConfirmDangerAction("leave")}
                                >
                                  Leave League
                                </button>
                              ) : null}
                              {isCommissioner ? (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  disabled={busy || !canDelete}
                                  onClick={() => setConfirmDangerAction("delete")}
                                >
                                  <Trash2 size={14} aria-hidden="true" />
                                  Delete League
                                </button>
                              ) : null}
                            </div>
                          </div>

                          {confirmDangerAction ? (
                            <div
                              className="alert-banner alert-error"
                              style={{ marginTop: "10px", marginBottom: 0 }}
                            >
                              <span className="small">
                                {confirmDangerAction === "delete"
                                  ? `Permanently delete "${detail.league.name}" and all invites?`
                                  : `Leave "${detail.league.name}"? Your weekly history access will be removed.`}
                              </span>
                              <div style={{ display: "flex", gap: "6px" }}>
                                <button
                                  type="button"
                                  className="btn btn-red btn-sm"
                                  disabled={busy}
                                  onClick={() => {
                                    const action =
                                      confirmDangerAction === "delete"
                                        ? onDeleteLeague
                                        : onLeaveLeague;
                                    void action().then(() => setConfirmDangerAction(null));
                                  }}
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => setConfirmDangerAction(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })()}
                  </div>
                </section>
              ) : null}
            </>
          ) : null}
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
