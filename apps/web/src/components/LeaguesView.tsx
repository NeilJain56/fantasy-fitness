import type { ScoringRuleset } from "@fantasy-fitness/scoring-engine";
import { Check, Copy, Lock, Shield, Sliders, Ticket, Trash2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import type { InviteSummary, LeagueDetailResponse, LeagueRecord } from "../lib/types.js";

function parseNumberInput(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return fallback;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : fallback;
}

interface LeaguesViewProps {
  leagues: LeagueRecord[];
  activeLeagueId: string;
  detail: LeagueDetailResponse;
  invites: InviteSummary[];
  freshInviteCode: string | null;
  currentUserId: string;
  isDemoSession: boolean;
  onSelectLeague: (leagueId: string) => void;
  onCreateLeague: (payload: {
    name: string;
    timezone: string;
    totalWeeks: number;
    regularSeasonWeeks: number;
    statCorrectionHours: number;
    irPassesPerSeason: number;
    useLeagueMedian: boolean;
  }) => Promise<boolean>;
  onJoinByCode: (inviteCode: string) => Promise<boolean>;
  onMintInvite: (maxUses: number, expiresInHours: number) => Promise<void>;
  onRevokeInvite: (inviteId: string) => Promise<void>;
  onPublishRuleset: (effectiveFromWeek: number, patch: Partial<ScoringRuleset>) => Promise<void>;
  onRequireSignIn: () => void;
  busy: boolean;
}

export function LeaguesView({
  leagues,
  activeLeagueId,
  detail,
  invites,
  freshInviteCode,
  currentUserId,
  isDemoSession,
  onSelectLeague,
  onCreateLeague,
  onJoinByCode,
  onMintInvite,
  onRevokeInvite,
  onPublishRuleset,
  onRequireSignIn,
  busy,
}: LeaguesViewProps) {
  const isCommissioner = detail.league.commissionerUid === currentUserId;

  const [joinCode, setJoinCode] = useState<string>("");
  const [leagueName, setLeagueName] = useState<string>("");
  const [timezone, setTimezone] = useState<string>("America/New_York");
  const [totalWeeks, setTotalWeeks] = useState<string>("16");
  const [regularSeasonWeeks, setRegularSeasonWeeks] = useState<string>("13");
  const [statCorrectionHours, setStatCorrectionHours] = useState<string>("36");
  const [irPassesPerSeason, setIrPassesPerSeason] = useState<string>("1");
  const [useLeagueMedian, setUseLeagueMedian] = useState<boolean>(true);

  const [inviteMaxUses, setInviteMaxUses] = useState<string>("12");
  const [inviteHours, setInviteHours] = useState<string>("72");
  const [copiedInvite, setCopiedInvite] = useState<boolean>(false);

  const nextEditableWeek = Math.min(detail.league.totalWeeks, detail.currentWeekNumber + 1);
  const [ruleEffectiveWeek, setRuleEffectiveWeek] = useState<string>(String(nextEditableWeek));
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
    const latest = detail.rulesets[detail.rulesets.length - 1]?.ruleset;
    setStepsPts(String(latest?.stepsTier1PerThousand ?? 1));
    setZone2Pts(String(latest?.zone2PointsPerMinute ?? 0.15));
    setSleepSweetPts(String(latest?.sleepSweetSpotPoints ?? 5));
  }, [detail.league.totalWeeks, detail.currentWeekNumber, detail.rulesets]);

  async function copyInvite(code: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(code).catch(() => undefined);
    }
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 1800);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      <section className="card-elevated">
        <div className="section-header">
          <h2 className="section-title">
            <Users size={18} aria-hidden="true" />
            Your Private Leagues
          </h2>
          {isDemoSession ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={onRequireSignIn}>
              Sign In to Create / Join Private Leagues
            </button>
          ) : null}
        </div>
        <div className="ally-grid">
          {leagues.map((lg) => (
            <button
              key={lg.leagueId}
              type="button"
              className="ally-card"
              aria-pressed={lg.leagueId === activeLeagueId}
              onClick={() => onSelectLeague(lg.leagueId)}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  width: "100%",
                  gap: "8px",
                }}
              >
                <strong style={{ fontSize: "0.94rem" }}>{lg.name}</strong>
                <span className={lg.isDemo ? "badge badge-sky" : "badge badge-final"}>
                  {lg.isDemo ? "DEMO" : "PRIVATE"}
                </span>
              </div>
              <span className="small muted">
                {lg.memberUids.length}/12 managers · {lg.regularSeasonWeeks} reg +{" "}
                {lg.totalWeeks - lg.regularSeasonWeeks} playoff wks
              </span>
            </button>
          ))}
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="section-header">
            <h3 className="section-title">
              <Ticket size={17} aria-hidden="true" />
              Join Private League
            </h3>
          </div>
          {isDemoSession ? (
            <div
              className="alert-banner"
              style={{ background: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}
            >
              <span className="small muted">
                Sign in with Google to redeem a private invite code.
              </span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRequireSignIn}>
                Sign In
              </button>
            </div>
          ) : (
            <form
              style={{ display: "flex", gap: "8px", alignItems: "end" }}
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
              <div className="field-group" style={{ flex: 1 }}>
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
        </section>

        <section className="card">
          <div className="section-header">
            <h3 className="section-title">
              <Shield size={17} aria-hidden="true" />
              Create Private League
            </h3>
          </div>
          {isDemoSession ? (
            <div
              className="alert-banner"
              style={{ background: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}
            >
              <span className="small muted">
                Sign in with Google to launch a private 16-week league.
              </span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRequireSignIn}>
                Sign In
              </button>
            </div>
          ) : (
            <form
              style={{ display: "flex", flexDirection: "column", gap: "10px" }}
              onSubmit={(e) => {
                e.preventDefault();
                void onCreateLeague({
                  name: leagueName.trim(),
                  timezone: timezone.trim(),
                  totalWeeks: parseNumberInput(totalWeeks, 16),
                  regularSeasonWeeks: parseNumberInput(regularSeasonWeeks, 13),
                  statCorrectionHours: parseNumberInput(statCorrectionHours, 36),
                  irPassesPerSeason: parseNumberInput(irPassesPerSeason, 1),
                  useLeagueMedian,
                }).then((ok) => {
                  if (ok) setLeagueName("");
                });
              }}
            >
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
                    Timezone (IANA)
                  </label>
                  <input
                    id="new-lg-tz"
                    type="text"
                    className="input"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    required
                  />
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
                style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem" }}
              >
                <input
                  type="checkbox"
                  checked={useLeagueMedian}
                  onChange={(e) => setUseLeagueMedian(e.target.checked)}
                />
                Enable League Median Ghost for odd member counts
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
        </section>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="section-header">
            <h3 className="section-title">Commissioner Invite Manager</h3>
            <span className="small muted">{invites.length} minted</span>
          </div>
          {isDemoSession || !isCommissioner ? (
            <p className="muted small">
              {isDemoSession
                ? "Sign in and create a private league to mint revocable member invite links."
                : "Only the league commissioner can mint or revoke invites."}
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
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
                  className="btn btn-emerald"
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
                  <div>
                    <strong>New Invite Code (copy once):</strong> <code>{freshInviteCode}</code>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void copyInvite(freshInviteCode)}
                  >
                    {copiedInvite ? (
                      <Check size={14} aria-hidden="true" />
                    ) : (
                      <Copy size={14} aria-hidden="true" />
                    )}
                    {copiedInvite ? "Copied" : "Copy"}
                  </button>
                </div>
              ) : null}

              {invites.map((inv) => (
                <div
                  key={inv.inviteId}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "8px 10px",
                    borderRadius: "10px",
                    background: "var(--bg-subtle)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <div className="small">
                    <strong>Invite {inv.inviteId.slice(0, 10)}</strong> · {inv.usedCount}/
                    {inv.maxUses} used
                  </div>
                  {inv.revokedAt ? (
                    <span className="badge badge-upcoming">Revoked</span>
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
        </section>

        <section className="card">
          <div className="section-header">
            <h3 className="section-title">
              <Sliders size={17} aria-hidden="true" />
              Scoring Ruleset Versions
            </h3>
            <span className="badge badge-upcoming">
              <Lock size={12} aria-hidden="true" />
              Past Weeks Immutable
            </span>
          </div>
          <div
            style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "14px" }}
          >
            {detail.rulesets.map((rs) => (
              <div
                key={rs.rulesetId}
                style={{
                  padding: "10px",
                  borderRadius: "10px",
                  background: "var(--bg-subtle)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <strong>Ruleset v{rs.version}</strong>
                  <span className="badge badge-sky">From Week {rs.effectiveFromWeek}</span>
                </div>
                <div className="small muted tabular" style={{ marginTop: "4px" }}>
                  Steps {rs.ruleset.stepsTier1PerThousand}/1k · Sleep sweet spot{" "}
                  {rs.ruleset.sleepSweetSpotPoints} pts · Zone 2 {rs.ruleset.zone2PointsPerMinute}/m
                </div>
              </div>
            ))}
          </div>

          {isCommissioner && detail.currentWeekNumber < detail.league.totalWeeks ? (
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
        </section>
      </div>
    </div>
  );
}
