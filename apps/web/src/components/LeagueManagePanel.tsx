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
} from "lucide-react";
import { useEffect, useState } from "react";
import { buildJoinShareUrl, getTimeZoneOptions } from "../lib/mvp-helpers.js";
import { getPublicAppOrigin } from "../lib/native-platform.js";
import type {
  InviteSummary,
  LeagueDetailResponse,
  LeagueRulesetRecord,
  UpdateLeagueSettingsPayload,
} from "../lib/types.js";
import { DisclosureGroup, ModuleDisclosure } from "./Disclosure.js";
import { TeamShield } from "./TeamShield.js";

function parseNumberInput(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return fallback;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const CHECKBOX_ROW_STYLE = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  minHeight: "44px",
  fontSize: "0.85rem",
  cursor: "pointer",
} as const;

function RulesetHistory({ rulesets }: { rulesets: LeagueRulesetRecord[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      {rulesets.map((rs) => (
        <div key={rs.rulesetId} className="inset-row">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "8px",
            }}
          >
            <strong>Ruleset v{rs.version}</strong>
            <span className="stamp stamp-navy tabular">From Week {rs.effectiveFromWeek}</span>
          </div>
          <div className="small muted tabular" style={{ marginTop: "4px" }}>
            Steps {rs.ruleset.stepsTier1PerThousand}/1k · Sleep sweet spot{" "}
            {rs.ruleset.sleepSweetSpotPoints} pts · Zone 2 {rs.ruleset.zone2PointsPerMinute}/m
          </div>
        </div>
      ))}
    </div>
  );
}

export interface LeagueManagePanelProps {
  detail: LeagueDetailResponse;
  invites: InviteSummary[];
  freshInviteCode: string | null;
  currentUserId: string;
  isDemoSession: boolean;
  /**
   * `manage`: the commissioner's Manage sub-tab (always-open module).
   * `details`: a collapsed read-only "League Info" module (roster, scoring rules, Leave League).
   */
  variant: "manage" | "details";
  onMintInvite: (maxUses: number, expiresInHours: number) => Promise<void>;
  onRevokeInvite: (inviteId: string) => Promise<void>;
  onPublishRuleset: (
    effectiveFromWeek: number,
    patch: Partial<ScoringRuleset>,
    presetId?: ScoringPresetId | undefined,
  ) => Promise<void>;
  onUpdateLeagueSettings: (payload: UpdateLeagueSettingsPayload) => Promise<boolean>;
  onDropMember: (targetUid: string, reason?: string) => Promise<boolean>;
  onLockSchedule: () => Promise<void>;
  onLeaveLeague: () => Promise<boolean>;
  onDeleteLeague: () => Promise<boolean>;
  busy: boolean;
  readOnlyViewer?: boolean | undefined;
}

/**
 * League tools for one league, shown inside the league page (see
 * docs/specs/league-page-two-tabs.md): commissioner Invites, League settings (incl. Lock Season
 * Schedule), Scoring rules, League Roster (Drop), and Delete league; managers get the read-only
 * roster, scoring rules, and Leave League.
 */
export function LeagueManagePanel({
  detail,
  invites,
  freshInviteCode,
  currentUserId,
  isDemoSession,
  variant,
  onMintInvite,
  onRevokeInvite,
  onPublishRuleset,
  onUpdateLeagueSettings,
  onDropMember,
  onLockSchedule,
  onLeaveLeague,
  onDeleteLeague,
  busy,
  readOnlyViewer = false,
}: LeagueManagePanelProps) {
  const league = detail.league;
  const isCommissioner = league.commissionerUid === currentUserId;
  const isRealLeague = !isDemoSession && !league.isDemo && !readOnlyViewer;
  const canManage = isRealLeague && isCommissioner;
  const presetList = Object.values(SCORING_PRESETS);

  // Commissioner tools (active league)
  const [inviteMaxUses, setInviteMaxUses] = useState<string>("12");
  const [inviteHours, setInviteHours] = useState<string>("72");
  const [copiedInviteKey, setCopiedInviteKey] = useState<string | null>(null);
  const [editLgName, setEditLgName] = useState<string>(league.name);
  const [editLgTz, setEditLgTz] = useState<string>(league.timezone);
  const [editLgStart, setEditLgStart] = useState<string>(league.seasonStartDate);
  const [editLgTotal, setEditLgTotal] = useState<string>(String(league.totalWeeks));
  const [editLgReg, setEditLgReg] = useState<string>(String(league.regularSeasonWeeks));
  const [editLgCorr, setEditLgCorr] = useState<string>(String(league.statCorrectionHours));
  const [editLgIr, setEditLgIr] = useState<string>(String(league.irPassesPerSeason));
  const [editLgMedian, setEditLgMedian] = useState<boolean>(league.useLeagueMedian);
  const [editMaxMembers, setEditMaxMembers] = useState<string>(String(league.maxMembers ?? 12));
  const [editConsolationName, setEditConsolationName] = useState<string>(
    league.consolationBracketName ?? "Redemption Cup",
  );
  const [editAutoRollover, setEditAutoRollover] = useState<boolean>(
    league.autoRolloverAllyFlex !== false,
  );
  const [confirmDropUid, setConfirmDropUid] = useState<string | null>(null);
  const [dropReason, setDropReason] = useState<string>("");
  const [confirmDangerAction, setConfirmDangerAction] = useState<"leave" | "delete" | null>(null);

  const nextEditableWeek = Math.min(league.totalWeeks, detail.currentWeekNumber + 1);
  const latestRuleset = detail.rulesets[detail.rulesets.length - 1];
  const [ruleEffectiveWeek, setRuleEffectiveWeek] = useState<string>(String(nextEditableWeek));
  const [rulePresetId, setRulePresetId] = useState<ScoringPresetId | "">(
    league.scoringPreset ?? "",
  );
  const [stepsPts, setStepsPts] = useState<string>(
    String(latestRuleset?.ruleset.stepsTier1PerThousand ?? 1),
  );
  const [zone2Pts, setZone2Pts] = useState<string>(
    String(latestRuleset?.ruleset.zone2PointsPerMinute ?? 0.15),
  );
  const [sleepSweetPts, setSleepSweetPts] = useState<string>(
    String(latestRuleset?.ruleset.sleepSweetSpotPoints ?? 5),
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
  }, [detail.league]);

  async function copyInvite(key: string, text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setCopiedInviteKey(key);
    setTimeout(() => setCopiedInviteKey((prev) => (prev === key ? null : prev)), 1800);
  }

  const scheduleLocked = Boolean(league.lockedSchedule?.length);
  const seasonLocked = scheduleLocked || detail.currentWeekNumber > 0;
  const activeInviteCount = invites.filter((inv) => !inv.revokedAt).length;
  const isMultiActiveReal =
    league.memberUids.length > 1 &&
    (scheduleLocked || (detail.currentWeekNumber > 0 && !league.isDemo));
  const showLeave = !isCommissioner || league.memberUids.length <= 1;
  const canLeave = showLeave && !isMultiActiveReal;
  const canDelete = isCommissioner && !isMultiActiveReal;

  const rosterList = (
    <>
      <div className="roster-manage-list">
        {league.memberUids.map((uid) => {
          const prof = league.memberProfiles[uid];
          const memberPrefs = league.memberPreferences?.[uid];
          const isLeagueComm = uid === league.commissionerUid;
          return (
            <div key={uid} className="roster-manage-row">
              <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                <TeamShield userId={uid} displayName={prof?.displayName ?? uid} size="sm" />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: "0.86rem" }}>
                    {prof?.displayName ?? uid}
                    {uid === currentUserId ? " (You)" : ""}
                  </div>
                  <div className="small muted tabular">
                    {isLeagueComm ? "Commissioner" : "Manager"}
                    {memberPrefs?.timeZone ? ` · ${memberPrefs.timeZone}` : ""}
                    {memberPrefs?.dayResetHour ? ` · Reset ${memberPrefs.dayResetHour}:00` : ""}
                  </div>
                </div>
              </div>
              {canManage && !isLeagueComm ? (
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

      {canManage && confirmDropUid ? (
        <div className="alert-banner alert-error" style={{ marginBottom: 0 }}>
          <div style={{ flex: "1 1 240px" }}>
            <div className="small" style={{ marginBottom: "6px" }}>
              <strong>
                Drop {league.memberProfiles[confirmDropUid]?.displayName ?? confirmDropUid} from{" "}
                {league.name}?
              </strong>{" "}
              Future unfinalized matchups convert to League Median; historical weeks stay intact.
            </div>
            <input
              type="text"
              className="input"
              maxLength={80}
              aria-label="Optional drop note"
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

      {Object.values(league.departedMembers ?? {}).length > 0 ? (
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {Object.values(league.departedMembers ?? {}).map((dep) => (
            <span key={dep.uid} className="stamp stamp-upcoming tabular">
              {dep.displayName} · Departed Wk {dep.departedFromWeek}
            </span>
          ))}
        </div>
      ) : null}
    </>
  );

  const dangerGroup = isRealLeague ? (
    <DisclosureGroup
      tone="danger"
      icon={<Trash2 size={15} aria-hidden="true" />}
      title={isCommissioner ? "Delete league" : "Leave league"}
    >
      <p className="small muted" style={{ margin: 0 }}>
        {isMultiActiveReal
          ? "Active or schedule-locked multi-member leagues stay preserved to protect season records."
          : "Available while pre-season, unlocked, or solo."}
      </p>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {showLeave ? (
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
      {confirmDangerAction ? (
        <div className="alert-banner alert-error" style={{ marginBottom: 0 }}>
          <span className="small">
            {confirmDangerAction === "delete"
              ? `Permanently delete "${league.name}" and all invites?`
              : `Leave "${league.name}"? Your weekly history access will be removed.`}
          </span>
          <div style={{ display: "flex", gap: "6px" }}>
            <button
              type="button"
              className="btn btn-red btn-sm"
              disabled={busy}
              onClick={() => {
                const action = confirmDangerAction === "delete" ? onDeleteLeague : onLeaveLeague;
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
    </DisclosureGroup>
  ) : null;

  const stack = (
    <div className="disclosure-stack">
      {canManage ? (
        <DisclosureGroup
          icon={<Ticket size={15} aria-hidden="true" />}
          title="Invites"
          meta={<span className="tabular">{activeInviteCount} active</span>}
        >
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "end" }}>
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
            <div className="alert-banner alert-success" style={{ marginBottom: 0 }}>
              <div className="break-token" style={{ flex: "1 1 220px" }}>
                <strong>New Invite Link (copy once):</strong>
                {typeof window !== "undefined" ? (
                  <div className="code-block break-token" style={{ marginTop: "6px" }}>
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
              className="inset-row"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "8px",
                flexWrap: "wrap",
              }}
            >
              <div className="small tabular">
                <strong>Invite {inv.inviteId.slice(0, 10)}</strong> · {inv.usedCount}/{inv.maxUses}{" "}
                used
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
        </DisclosureGroup>
      ) : null}

      {canManage ? (
        <DisclosureGroup
          icon={<Settings size={15} aria-hidden="true" />}
          title="League settings"
          meta={
            scheduleLocked ? (
              <span className="stamp stamp-dark">SCHEDULE LOCKED</span>
            ) : detail.currentWeekNumber > 0 ? (
              <span className="stamp stamp-navy">SEASON ACTIVE</span>
            ) : (
              <span className="stamp stamp-correcting">PRE-SEASON</span>
            )
          }
        >
          <form
            style={{ display: "flex", flexDirection: "column", gap: "10px" }}
            onSubmit={(e) => {
              e.preventDefault();
              const parsedMaxMembers = Math.max(
                Math.max(4, league.memberUids.length),
                Math.min(24, Math.round(parseNumberInput(editMaxMembers, league.maxMembers ?? 12))),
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
              if (!seasonLocked) {
                payload.timezone = editLgTz.trim();
                payload.seasonStartDate = editLgStart;
                payload.totalWeeks = parseNumberInput(editLgTotal, league.totalWeeks);
                payload.regularSeasonWeeks = parseNumberInput(editLgReg, league.regularSeasonWeeks);
                payload.statCorrectionHours = parseNumberInput(
                  editLgCorr,
                  league.statCorrectionHours,
                );
                payload.irPassesPerSeason = parseNumberInput(editLgIr, league.irPassesPerSeason);
                payload.useLeagueMedian = editLgMedian;
              }
              void onUpdateLeagueSettings(payload);
            }}
          >
            {seasonLocked ? (
              <p className="small muted" style={{ margin: 0 }}>
                Season structure is locked. Name, manager cap, consolation name, and Ally Flex
                carry-over stay editable.
              </p>
            ) : null}
            <div className="grid-2 form-grid">
              <div className="field-group">
                <label className="field-label" htmlFor="edit-lg-name">
                  League Name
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
                  Consolation Bracket Name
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
                  Max Managers (4–24)
                </label>
                <input
                  id="edit-lg-cap"
                  type="number"
                  min={Math.max(4, league.memberUids.length)}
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
                  disabled={seasonLocked}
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
                  disabled={seasonLocked}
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
                  disabled={seasonLocked}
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
                  disabled={seasonLocked}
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
                  disabled={seasonLocked}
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
                  disabled={seasonLocked}
                  value={editLgIr}
                  onChange={(e) => setEditLgIr(e.target.value)}
                />
              </div>
            </div>
            <label
              style={{
                ...CHECKBOX_ROW_STYLE,
                cursor: seasonLocked ? "not-allowed" : "pointer",
              }}
            >
              <input
                type="checkbox"
                disabled={seasonLocked}
                checked={editLgMedian}
                onChange={(e) => setEditLgMedian(e.target.checked)}
              />
              League Median Ghost for odd member counts
            </label>
            <label style={CHECKBOX_ROW_STYLE}>
              <input
                type="checkbox"
                checked={editAutoRollover}
                onChange={(e) => setEditAutoRollover(e.target.checked)}
              />
              Auto-carry last Ally Flex pick when eligible
            </label>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={busy || editLgName.trim().length < 2}
              >
                Save Settings
              </button>
              {!scheduleLocked ? (
                <button
                  type="button"
                  className="btn btn-turf btn-sm"
                  disabled={busy || league.memberUids.length < 2}
                  onClick={() => void onLockSchedule()}
                >
                  <Lock size={14} aria-hidden="true" />
                  Lock Season Schedule
                </button>
              ) : null}
            </div>
          </form>
        </DisclosureGroup>
      ) : null}

      <DisclosureGroup
        icon={<Sliders size={15} aria-hidden="true" />}
        title="Scoring rules"
        meta={latestRuleset ? <span className="tabular">v{latestRuleset.version}</span> : undefined}
      >
        <RulesetHistory rulesets={detail.rulesets} />
        <p className="small muted" style={{ margin: 0 }}>
          <Lock size={11} aria-hidden="true" /> Past weeks are immutable; new versions apply from a
          future week.
        </p>
        {canManage && detail.currentWeekNumber < league.totalWeeks ? (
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
                Apply Preset From Effective Week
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
            <div className="grid-2 form-grid">
              <div className="field-group">
                <label className="field-label" htmlFor="rule-eff-week">
                  Effective Week (&gt; {detail.currentWeekNumber})
                </label>
                <input
                  id="rule-eff-week"
                  type="number"
                  min={detail.currentWeekNumber + 1}
                  max={league.totalWeeks}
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
            <div>
              <button type="submit" className="btn btn-secondary btn-sm" disabled={busy}>
                Publish Future Ruleset
              </button>
            </div>
          </form>
        ) : null}
      </DisclosureGroup>

      <DisclosureGroup
        icon={<Users size={15} aria-hidden="true" />}
        title="League Roster"
        meta={
          <span className="tabular">
            {league.memberUids.length}/{league.maxMembers ?? 12}
          </span>
        }
      >
        {canManage ? (
          <p className="small muted" style={{ margin: 0 }}>
            Mid-season drops convert future open matchups to League Median.
          </p>
        ) : null}
        {rosterList}
      </DisclosureGroup>

      {dangerGroup}
    </div>
  );

  if (variant === "manage" && canManage) {
    return (
      <section className="module" aria-label="Manage league">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <Shield size={16} aria-hidden="true" />
            Manage League
          </h2>
          <span className="module-bar-sub">{league.name}</span>
        </div>
        {stack}
      </section>
    );
  }
  return (
    <ModuleDisclosure
      ariaLabel="League info"
      title="League Info"
      icon={<Shield size={16} aria-hidden="true" />}
      sub={league.name}
    >
      {stack}
    </ModuleDisclosure>
  );
}
