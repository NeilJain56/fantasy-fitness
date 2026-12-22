import type { ScoringPresetId, ScoringRuleset } from "@fantasy-fitness/scoring-engine";
import {
  Check,
  Copy,
  Link,
  Lock,
  Settings,
  Share2,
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
import { copyText, shareLink } from "../lib/share.js";
import type {
  LeagueDetailResponse,
  LeagueRulesetRecord,
  ShareInvite,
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
  /** The league's shared invite (commissioner, before the schedule locks); null while loading. */
  shareInvite: ShareInvite | null;
  currentUserId: string;
  /**
   * `manage`: the commissioner's Manage sub-tab (always-open module).
   * `details`: a collapsed read-only "League Info" module (roster, scoring rules, Leave League).
   */
  variant: "manage" | "details";
  onResetInvite: () => Promise<void>;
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
/** Which of the two season lengths a league uses, or null for an older custom length. */
function seasonLengthOf(totalWeeks: number, regularSeasonWeeks: number): "long" | "short" | null {
  if (totalWeeks === 16 && regularSeasonWeeks === 13) return "long";
  if (totalWeeks === 8 && regularSeasonWeeks === 6) return "short";
  return null;
}

export function LeagueManagePanel({
  detail,
  shareInvite,
  currentUserId,
  variant,
  onResetInvite,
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
  const isRealLeague = !readOnlyViewer;
  const canManage = isRealLeague && isCommissioner;

  // Commissioner tools (active league)
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  const [confirmResetInvite, setConfirmResetInvite] = useState(false);
  const [editLgName, setEditLgName] = useState<string>(league.name);
  const [editLgTz, setEditLgTz] = useState<string>(league.timezone);
  const [editLgStart, setEditLgStart] = useState<string>(league.seasonStartDate);
  const [editLgLength, setEditLgLength] = useState<"long" | "short" | null>(
    seasonLengthOf(league.totalWeeks, league.regularSeasonWeeks),
  );
  const [editLgCorr, setEditLgCorr] = useState<string>(String(league.statCorrectionHours));
  const [editLgIr, setEditLgIr] = useState<string>(String(league.irPassesPerSeason));
  const [editLgMedian, setEditLgMedian] = useState<boolean>(league.useLeagueMedian);
  const [editMaxMembers, setEditMaxMembers] = useState<string>(String(league.maxMembers ?? 12));
  const [editConsolationName, setEditConsolationName] = useState<string>(
    league.consolationBracketName ?? "Redemption Cup",
  );
  const [confirmDropUid, setConfirmDropUid] = useState<string | null>(null);
  const [dropReason, setDropReason] = useState<string>("");
  const [confirmDangerAction, setConfirmDangerAction] = useState<"leave" | "delete" | null>(null);

  const nextEditableWeek = Math.min(league.totalWeeks, detail.currentWeekNumber + 1);
  const latestRuleset = detail.rulesets[detail.rulesets.length - 1];
  const [ruleEffectiveWeek, setRuleEffectiveWeek] = useState<string>(String(nextEditableWeek));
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
    const latest = detail.rulesets[detail.rulesets.length - 1]?.ruleset;
    setStepsPts(String(latest?.stepsTier1PerThousand ?? 1));
    setZone2Pts(String(latest?.zone2PointsPerMinute ?? 0.15));
    setSleepSweetPts(String(latest?.sleepSweetSpotPoints ?? 5));
  }, [detail.league.totalWeeks, detail.currentWeekNumber, detail.rulesets]);

  useEffect(() => {
    setEditLgName(detail.league.name);
    setEditLgTz(detail.league.timezone);
    setEditLgStart(detail.league.seasonStartDate);
    setEditLgLength(seasonLengthOf(detail.league.totalWeeks, detail.league.regularSeasonWeeks));
    setEditLgCorr(String(detail.league.statCorrectionHours));
    setEditLgIr(String(detail.league.irPassesPerSeason));
    setEditLgMedian(detail.league.useLeagueMedian);
    setEditMaxMembers(String(detail.league.maxMembers ?? 12));
    setEditConsolationName(detail.league.consolationBracketName ?? "Redemption Cup");
    setConfirmDropUid(null);
    setDropReason("");
    setConfirmDangerAction(null);
  }, [detail.league]);

  function flashInviteNotice(message: string) {
    setInviteNotice(message);
    setTimeout(() => setInviteNotice((prev) => (prev === message ? null : prev)), 2000);
  }

  const inviteUrl = shareInvite
    ? buildJoinShareUrl(getPublicAppOrigin(), shareInvite.inviteCode)
    : "";

  async function handleShareInvite() {
    if (!shareInvite) return;
    const outcome = await shareLink({
      title: `Join ${league.name}`,
      text: `Join my Fantasy Fitness league "${league.name}". Invite code: ${shareInvite.inviteCode}`,
      url: inviteUrl,
    });
    if (outcome === "copied") flashInviteNotice("Link copied");
    if (outcome === "failed") flashInviteNotice("Couldn't share. Copy the link instead.");
  }

  async function handleCopyInvite(kind: "link" | "code") {
    if (!shareInvite) return;
    const ok = await copyText(kind === "link" ? inviteUrl : shareInvite.inviteCode);
    flashInviteNotice(ok ? (kind === "link" ? "Link copied" : "Code copied") : "Couldn't copy");
  }

  const scheduleLocked = Boolean(league.lockedSchedule?.length);
  const seasonLocked = scheduleLocked || detail.currentWeekNumber > 0;
  const isMultiActiveReal =
    league.memberUids.length > 1 && (scheduleLocked || detail.currentWeekNumber > 0);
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
      {canManage && !scheduleLocked ? (
        <DisclosureGroup
          icon={<Ticket size={15} aria-hidden="true" />}
          title="Invite friends"
          defaultOpen
          meta={
            shareInvite ? (
              <span className="tabular">
                {shareInvite.memberCount} of {shareInvite.maxMembers} joined
              </span>
            ) : null
          }
        >
          <p className="small muted" style={{ margin: 0 }}>
            One link for everyone. It works until the league is full or Week 1 locks.
          </p>
          {shareInvite ? (
            <>
              <div className="invite-code-box">
                <span className="small muted">Invite code</span>
                <span className="invite-code tabular">{shareInvite.inviteCode}</span>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: "100%" }}
                onClick={() => void handleShareInvite()}
              >
                <Share2 size={15} aria-hidden="true" />
                Share invite link
              </button>
              <div className="invite-copy-row">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleCopyInvite("link")}
                >
                  <Link size={14} aria-hidden="true" />
                  Copy link
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleCopyInvite("code")}
                >
                  <Copy size={14} aria-hidden="true" />
                  Copy code
                </button>
              </div>
              <div className="invite-footer">
                <span className="small muted" role="status">
                  {inviteNotice ? (
                    <>
                      <Check size={13} aria-hidden="true" /> {inviteNotice}
                    </>
                  ) : shareInvite.memberCount >= shareInvite.maxMembers ? (
                    "League is full"
                  ) : null}
                </span>
                {confirmResetInvite ? (
                  <span style={{ display: "flex", gap: "6px" }}>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={busy}
                      onClick={() => {
                        setConfirmResetInvite(false);
                        void onResetInvite();
                      }}
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setConfirmResetInvite(false)}
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="link-inline invite-reset"
                    onClick={() => setConfirmResetInvite(true)}
                  >
                    Reset link
                  </button>
                )}
              </div>
              {confirmResetInvite ? (
                <p className="small muted" style={{ margin: 0 }}>
                  The current link and code stop working. People already in the league stay in.
                </p>
              ) : null}
            </>
          ) : (
            <p className="small muted" style={{ margin: 0 }}>
              Loading invite…
            </p>
          )}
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
              };
              if (!seasonLocked) {
                payload.timezone = editLgTz.trim();
                payload.seasonStartDate = editLgStart;
                if (editLgLength) payload.seasonLength = editLgLength;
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
                <span className="field-label">Season Length</span>
                <div className="quick-preset-row">
                  {(["long", "short"] as const).map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={`btn btn-sm ${editLgLength === id ? "btn-navy" : "btn-secondary"}`}
                      aria-pressed={editLgLength === id}
                      disabled={seasonLocked}
                      onClick={() => setEditLgLength(id)}
                    >
                      {id === "long" ? "Long (13 + 3)" : "Short (6 + 2)"}
                    </button>
                  ))}
                </div>
                {editLgLength === null ? (
                  <span className="small muted tabular">
                    Custom: {league.regularSeasonWeeks} regular +{" "}
                    {league.totalWeeks - league.regularSeasonWeeks} playoff weeks
                  </span>
                ) : null}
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
              void onPublishRuleset(parseNumberInput(ruleEffectiveWeek, nextEditableWeek), {
                stepsTier1PerThousand: parseNumberInput(stepsPts, 1),
                zone2PointsPerMinute: parseNumberInput(zone2Pts, 0.15),
                sleepSweetSpotPoints: parseNumberInput(sleepSweetPts, 5),
              });
            }}
          >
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
