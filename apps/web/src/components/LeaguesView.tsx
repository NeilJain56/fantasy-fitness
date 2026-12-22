import { ChevronRight, Shield, Ticket, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { previewLeagueInvite } from "../lib/api.js";
import { buildLeagueCardStats } from "../lib/league-card.js";
import {
  formatCalendarDate,
  getDefaultSeasonStartMonday,
  getTimeZoneOptions,
  isCompleteInviteInput,
} from "../lib/mvp-helpers.js";
import type { InvitePreviewResponse, LeagueRecord } from "../lib/types.js";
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

export type SeasonLengthId = "long" | "short";

/** The two season lengths; every league uses the same All-Around scoring. */
const SEASON_LENGTH_OPTIONS: readonly { id: SeasonLengthId; label: string; detail: string }[] = [
  { id: "long", label: "Long", detail: "16 weeks: 13 regular + 3 playoff" },
  { id: "short", label: "Short", detail: "8 weeks: 6 regular + 2 playoff" },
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
  seasonLength: SeasonLengthId;
  statCorrectionHours: number;
  irPassesPerSeason: number;
  useLeagueMedian: boolean;
  maxMembers?: number | undefined;
  consolationBracketName?: string | undefined;
}

export interface LeaguesViewProps {
  leagues: LeagueRecord[];
  currentUserId: string;
  /** Opens the league page for `leagueId` (the only way into a league). */
  onOpenLeague: (leagueId: string) => void;
  onCreateLeague: (payload: CreateLeaguePayload) => Promise<boolean>;
  onJoinByCode: (inviteCode: string) => Promise<boolean>;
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
  currentUserId,
  onOpenLeague,
  onCreateLeague,
  onJoinByCode,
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
  const hasLeagues = leagues.length > 0;

  // Join / create
  const [joinCode, setJoinCode] = useState<string>("");
  const [joinPreview, setJoinPreview] = useState<InvitePreviewResponse | null>(null);
  const [leagueName, setLeagueName] = useState<string>("");
  const [timezone, setTimezone] = useState<string>(detectedTimeZone);
  const [customTimezone, setCustomTimezone] = useState<string>("");
  const [seasonStartDate, setSeasonStartDate] = useState<string>(() =>
    getDefaultSeasonStartMonday(detectedTimeZone),
  );
  const [maxMembers, setMaxMembers] = useState<string>("12");
  const [consolationBracketName, setConsolationBracketName] = useState<string>("Redemption Cup");
  const [seasonLength, setSeasonLength] = useState<SeasonLengthId>("long");
  const [statCorrectionHours, setStatCorrectionHours] = useState<string>("36");
  const [irPassesPerSeason, setIrPassesPerSeason] = useState<string>("1");
  const [useLeagueMedian, setUseLeagueMedian] = useState<boolean>(true);

  // Look the league up as soon as a whole code or link is in the box, so people see what they're
  // joining before they tap Join.
  useEffect(() => {
    setJoinPreview(null);
    if (!isCompleteInviteInput(joinCode)) return;
    let active = true;
    const timer = setTimeout(() => {
      void previewLeagueInvite(joinCode.trim())
        .then((preview) => {
          if (active) setJoinPreview(preview);
        })
        .catch(() => undefined);
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [joinCode]);

  return (
    <div className="leagues-home">
      {/* 1 · Your leagues */}
      <section className="module" aria-label="Your leagues">
        <div className="module-bar">
          <h2 className="module-bar-title">
            <Users size={16} aria-hidden="true" />
            Your Leagues
          </h2>
          <span className="module-bar-sub tabular">
            {leagues.length} {leagues.length === 1 ? "league" : "leagues"}
          </span>
        </div>
        <div className={hasLeagues ? "module-body league-cards-body" : "module-body"}>
          {!hasLeagues ? (
            <p className="empty-state small muted">
              {readOnlyViewer
                ? "No leagues yet. Join or create one in the mobile app."
                : "No leagues yet. Join or create one below."}
            </p>
          ) : (
            <ul className="league-card-list">
              {leagues.map((lg) => {
                const isComm = lg.commissionerUid === currentUserId;
                const role = isComm ? "COMMISSIONER" : "MANAGER";
                const stats = buildLeagueCardStats(lg, leagueRanks?.[lg.leagueId], now);
                const statsLabel = stats
                  .map((st) => `${st.label} ${st.value}${st.sub ? ` ${st.sub}` : ""}`)
                  .join(", ");
                return (
                  <li key={lg.leagueId}>
                    <button
                      type="button"
                      className={`league-card${isComm ? " is-commissioner" : ""}`}
                      aria-label={`Open ${lg.name}. ${role.toLowerCase()}. ${statsLabel}`}
                      onClick={() => onOpenLeague(lg.leagueId)}
                    >
                      <span className="league-card-head">
                        <TeamShield userId={lg.leagueId} displayName={lg.name} size="sm" />
                        <span className="league-card-title">
                          <span className="league-card-name">{lg.name}</span>
                          <span
                            className={
                              isComm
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

      {/* 2 + 3 · Join and Create */}
      {readOnlyViewer ? (
        <section className="module" aria-label="Join or create a league in the mobile app">
          <div className="module-bar">
            <h2 className="module-bar-title">
              <Ticket size={16} aria-hidden="true" />
              Join or Create a League
            </h2>
          </div>
          <div className="module-body">
            <MobileAppCallout
              heading="Create or join in the app"
              body="Your leagues show up here automatically."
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
            defaultOpen={false}
          >
            <div className="module-body">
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
                    Invite code or link
                  </label>
                  <input
                    id="join-invite-code"
                    type="text"
                    className="input"
                    placeholder="K7QX-2MXP"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    required
                  />
                </div>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy || joinPreview?.valid === false}
                >
                  Join league
                </button>
                {joinPreview ? (
                  <p
                    className={`small join-preview${joinPreview.valid ? "" : " is-invalid"}`}
                    role="status"
                  >
                    {joinPreview.valid ? (
                      <>
                        <strong>{joinPreview.leagueName}</strong>
                        {joinPreview.commissionerName
                          ? ` · ${joinPreview.commissionerName} is commissioner`
                          : ""}
                        {` · ${joinPreview.memberCount ?? 1} of ${joinPreview.maxMembers ?? 12} managers`}
                        {joinPreview.seasonStartDate
                          ? ` · Starts ${formatCalendarDate(joinPreview.seasonStartDate)}`
                          : ""}
                      </>
                    ) : (
                      (joinPreview.message ?? "That invite doesn't work.")
                    )}
                  </p>
                ) : null}
              </form>
            </div>
          </ModuleDisclosure>

          <ModuleDisclosure
            ariaLabel="Create a league"
            title="Create a League"
            icon={<Shield size={16} aria-hidden="true" />}
            defaultOpen={false}
          >
            <div className="module-body">
              <form
                style={{ display: "flex", flexDirection: "column", gap: "12px" }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const disclosure = e.currentTarget.closest("details");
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
                    seasonLength,
                    statCorrectionHours: parseNumberInput(statCorrectionHours, 36),
                    irPassesPerSeason: parseNumberInput(irPassesPerSeason, 1),
                    useLeagueMedian,
                    maxMembers: parsedCap,
                    ...(parsedConsolation.length >= 2
                      ? { consolationBracketName: parsedConsolation }
                      : {}),
                  }).then((ok) => {
                    if (!ok) return;
                    setLeagueName("");
                    // Fold the form away so the new league card is what you see next.
                    if (disclosure) disclosure.open = false;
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
                <div className="field-group">
                  <span className="field-label">Season Length</span>
                  <div className="quick-preset-row">
                    {SEASON_LENGTH_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`btn btn-sm ${seasonLength === opt.id ? "btn-navy" : "btn-secondary"}`}
                        aria-pressed={seasonLength === opt.id}
                        onClick={() => setSeasonLength(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <span className="small muted">
                    {SEASON_LENGTH_OPTIONS.find((opt) => opt.id === seasonLength)?.detail}. Every
                    league uses the same All-Around scoring.
                  </span>
                </div>

                <DisclosureGroup inset title="Advanced options">
                  <div className="grid-2 form-grid">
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
                </DisclosureGroup>

                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy || leagueName.trim().length < 2}
                >
                  Create League
                </button>
              </form>
            </div>
          </ModuleDisclosure>
        </>
      )}
    </div>
  );
}
