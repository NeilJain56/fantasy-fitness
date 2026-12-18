import {
  DEFAULT_SCORING_RULESET,
  roundPoints,
  SCORING_PRESETS,
  type ScoringPresetId,
} from "@fantasy-fitness/scoring-engine";
import { AlertTriangle, ChevronDown, Info, Lock, Menu, ShieldCheck, Watch, X } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { PRESET_DISPLAY_SUBTITLES, ScoringCalculator } from "./components/ScoringCalculator.js";
import { LeagueEmblem, TeamShield } from "./components/TeamShield.js";
import {
  buildInviteRedeemUrl,
  buildLiveDemoUrl,
  buildPrivacyUrl,
  buildStartLeagueUrl,
  computeInteractiveWeekPreview,
  isInAppWebView,
  resolveAppBaseUrl,
  resolveDemoBaseUrl,
} from "./lib/marketing-helpers.js";

export interface AppProps {
  appBaseUrl?: string | undefined;
  demoBaseUrl?: string | undefined;
}

const NAV_LINKS = [
  { href: "#how-it-works", label: "How It Works" },
  { href: "#score-your-week", label: "Score Your Week" },
  { href: "#ally-flex", label: "Ally Flex" },
  { href: "#scoring-rules", label: "Scoring Rules" },
  { href: "#watches-privacy", label: "Watches & Privacy" },
  { href: "#faq", label: "FAQ" },
] as const;

const PRESET_ORDER: readonly ScoringPresetId[] = ["balanced", "strength", "endurance", "casual"];

const SAMPLE_YOU_INPUT = {
  presetId: "balanced" as const,
  avgDailySteps: 8500,
  avgSleepHours: 7.25,
  weeklyZone2Minutes: 100,
  avgDailyActiveMinutes: 35,
  workoutsPerWeek: 4,
  activeDaysPerWeek: 6,
  cardioImproved: true,
  allyFlexCategory: "zone2Minutes" as const,
  allyFlexTargetPoints: 24,
};

const SAMPLE_OPP_INPUT = {
  presetId: "balanced" as const,
  avgDailySteps: 10000,
  avgSleepHours: 6.5,
  weeklyZone2Minutes: 120,
  avgDailyActiveMinutes: 36,
  workoutsPerWeek: 4,
  activeDaysPerWeek: 6,
  cardioImproved: false,
  allyFlexCategory: "steps" as const,
  allyFlexTargetPoints: 47.5,
};

const WEEKLY_BEATS = [
  {
    num: "01",
    day: "Mon Kickoff",
    body: "Matchups open Monday at 12:00 AM league time. Lock your Ally Flex pick before kickoff.",
  },
  {
    num: "02",
    day: "Mon–Sun Sync",
    body: "Sync via watch shortcuts, file exports, direct links, or 10-second check-ins throughout the week.",
  },
  {
    num: "03",
    day: "Sun 11:59 PM Lock",
    body: "Manual entries and IR Recovery Passes close Sunday night so nobody drops late numbers after watching an opponent finish.",
  },
  {
    num: "04",
    day: "Mon–Tue Stat Corrections",
    body: "Delayed watch syncs still land during the Tuesday correction window (default 36h) before standings and winners go final.",
  },
] as const;

const ALLY_FLEX_RULES = [
  {
    target: "Teammate (non-opponent)",
    status: "ALLOWED",
    tone: "turf",
    rule: "Mirror 1 of their STEP, SLP, Z2, or ACT scores. Never subtracts points from them.",
  },
  {
    target: "Your own team",
    status: "BLOCKED",
    tone: "red",
    rule: "You cannot double-count your own weekly stats.",
  },
  {
    target: "Current week's opponent",
    status: "BLOCKED",
    tone: "red",
    rule: "Never cancels out your head-to-head matchup.",
  },
] as const;

const SUPPORTED_GEAR = [
  {
    name: "Apple Watch",
    stamp: "SHORTCUT / EXPORT",
    stampTone: "navy",
    detail:
      "Free 1-tap iPhone Shortcut, Health Auto Export (paid third-party app), or file import. Automatic Apple Health sync arrives in the iOS beta.",
  },
  {
    name: "Garmin",
    stamp: "CSV / BRIDGE",
    stampTone: "navy",
    detail:
      "Upload Garmin Connect exports today (activities and daily wellness). Direct Garmin Connect bridge into Apple Health / Health Connect arrives in the mobile beta apps.",
  },
  {
    name: "Pixel Watch",
    stamp: "FITBIT / EXPORT",
    stampTone: "navy",
    detail:
      "Pixel Watch runs through Fitbit. Use Fitbit sync or file import today, or automatic Health Connect sync in the Android beta app.",
  },
  {
    name: "Strava",
    stamp: "LINK OR CSV",
    stampTone: "turf",
    detail: "Import Strava exports anytime; direct account link when configured.",
  },
  {
    name: "Fitbit",
    stamp: "LINK OR CSV",
    stampTone: "turf",
    detail: "Import Fitbit exports anytime; direct account link when configured.",
  },
  {
    name: "Studio Check-In",
    stamp: "MANUAL",
    stampTone: "gold",
    detail:
      "10-second log for classes, walks, or watch-free days. Labeled Manual and locked Sunday night.",
  },
] as const;

const FAQ_ITEMS = [
  {
    question: "Do I need a smartwatch to play?",
    answer:
      "No watch is required. Play with 10-second check-ins or CSV exports today; Apple Watch Shortcuts, Garmin wellness exports, and Fitbit/Strava links make syncing faster, and direct iOS and Android beta apps are in testing.",
    defaultOpen: true,
  },
  {
    question: "How is it fair if one friend runs marathons and another lifts weights?",
    answer:
      "Every category has daily and weekly caps so big mileage alone cannot run away with a matchup. Sleep pays full points at 7+ hours, workouts award flat session bonuses, and leagues can choose All-Around, Strength & Gym (4-day streak target, two-a-days allowed), Endurance & Cardio (higher Zone 2 ceiling), or Casual / Phone & Studio.",
    defaultOpen: false,
  },
  {
    question: "How does Ally Flex work, and can I pick the same friend every week?",
    answer:
      "Each week before Monday 12:00 AM league time, pick one teammate you are not playing and mirror one of their STEP, SLP, Z2, or ACT scores. Multiple friends can pick the same teammate, and mirroring never subtracts points from them. You cannot pick yourself or your current opponent.",
    defaultOpen: false,
  },
  {
    question: "What stops someone from typing in fake numbers?",
    answer:
      "Synced watch data automatically replaces manual numbers for the same day and metric. Every matchup stamps each side Watch, Hybrid, or Manual so everyone sees how points arrived, and manual entries close Sunday at 11:59 PM.",
    defaultOpen: false,
  },
  {
    question: "Can my friends see my sleep hours, heart rate, or GPS routes?",
    answer:
      "No. Teammates and opponents see only category scores, Ally Flex pick labels, streak day counts, sync labels, and IR Recovery Pass status. Raw steps, sleep logs, heart rate, and routes stay private.",
    defaultOpen: false,
  },
  {
    question: "Is there an iPhone or Android app yet?",
    answer:
      "Native iOS and Android companion apps are in beta. No App Store download is needed; everything runs in your browser today.",
    defaultOpen: false,
  },
  {
    question: "How much does it cost, and how do I sign in?",
    answer:
      "Free during beta with no ads or credit card prompts. Private leagues use Google Sign-In, or try the live demo without logging in.",
    defaultOpen: false,
  },
  {
    question:
      "What happens if I get sick, travel, work night shifts, or live in another time zone?",
    answer:
      "Activate an IR Recovery Pass before Sunday 11:59 PM to receive 70% of your trailing 4-week average (Week 1 uses the league median). Each player uses their own timezone, and shift workers can set a custom day-reset hour so overnight shifts stay on one scoring day.",
    defaultOpen: false,
  },
] as const;

function formatPts(value: number): string {
  return value.toFixed(1);
}

function buildDefaultRulesRows() {
  const r = DEFAULT_SCORING_RULESET;
  const stepTier1Max = (r.stepsTier1Cap / 1000) * r.stepsTier1PerThousand;
  const stepTier2Max = ((r.stepsTier2Cap - r.stepsTier1Cap) / 1000) * r.stepsTier2PerThousand;
  const stepWeeklyMax = roundPoints((stepTier1Max + stepTier2Max) * 7);
  const sleepWeeklyMax = roundPoints(r.sleepSweetSpotPoints * 7);
  const zone2WeeklyMax = roundPoints(r.zone2WeeklyCapMinutes * r.zone2PointsPerMinute);
  const activeMinWeeklyMax = roundPoints(r.activeDailyCapMinutes * r.activePointsPerMinute * 7);
  const workoutWeeklyMax = roundPoints(r.workoutBonusDailyCap * r.workoutBonusPoints * 7);
  const activeCombinedMax = roundPoints(activeMinWeeklyMax + workoutWeeklyMax);
  const streakWeeklyMax = roundPoints(r.consistencyWeeklyBonus);
  const cardioWeeklyMax = roundPoints(r.cardioTrendWeeklyBonus);
  const ownTotalMax = roundPoints(
    stepWeeklyMax +
      sleepWeeklyMax +
      zone2WeeklyMax +
      activeMinWeeklyMax +
      workoutWeeklyMax +
      streakWeeklyMax +
      cardioWeeklyMax,
  );

  const sleepModHrs = Math.round(r.sleepModerateMinMinutes / 60);
  const sleepSweetHrs = Math.round(r.sleepSweetSpotMinMinutes / 60);

  return {
    ownTotalMax,
    activeMinWeeklyMax,
    workoutWeeklyMax,
    activeCombinedMax,
    rows: [
      {
        slot: "STEP",
        name: "Daily Steps",
        rule: `${r.stepsTier1PerThousand.toFixed(1)} pt / 1k up to ${(r.stepsTier1Cap / 1000).toFixed(0)}k, then ${r.stepsTier2PerThousand.toFixed(1)} pt / 1k (${(r.stepsTier1Cap / 1000).toFixed(0)}k–${(r.stepsTier2Cap / 1000).toFixed(0)}k)`,
        maxPts: formatPts(stepWeeklyMax),
      },
      {
        slot: "SLP",
        name: "Sleep Recovery",
        rule: `<${sleepModHrs}h = 0 pts, ${sleepModHrs}h–<${sleepSweetHrs}h = ${r.sleepModeratePoints} pts, ${sleepSweetHrs}h+ = full ${formatPts(r.sleepSweetSpotPoints)} pts/day`,
        maxPts: formatPts(sleepWeeklyMax),
      },
      {
        slot: "Z2",
        name: "Zone 2 Aerobic",
        rule: `${r.zone2PointsPerMinute} pt / min (capped at ${r.zone2WeeklyCapMinutes} min/wk)`,
        maxPts: formatPts(zone2WeeklyMax),
      },
      {
        slot: "ACT",
        name: "Active Minutes",
        rule: `${r.activePointsPerMinute} pt / min (capped at ${r.activeDailyCapMinutes} min/day)`,
        maxPts: formatPts(activeMinWeeklyMax),
      },
      {
        slot: "ACT",
        name: "Workout Bonus",
        rule: `+${r.workoutBonusPoints} pts / workout (${r.workoutBonusMinMinutes}+ min, max ${r.workoutBonusDailyCap}/day)`,
        maxPts: formatPts(workoutWeeklyMax),
      },
      {
        slot: "STRK",
        name: "Consistency Streak",
        rule: `≥ ${r.consistencyMinSteps.toLocaleString("en-US")} steps OR ≥ ${r.consistencyMinActiveMinutes} active min on ${r.consistencyDaysThreshold}+ days/wk`,
        maxPts: formatPts(streakWeeklyMax),
      },
      {
        slot: "CRDO",
        name: "Cardio Trend",
        rule: "Improves or holds resting heart rate or VO2 Max vs 28-day personal baseline",
        maxPts: formatPts(cardioWeeklyMax),
      },
    ],
  };
}

export function App({ appBaseUrl, demoBaseUrl }: AppProps) {
  const resolvedBase = appBaseUrl ?? resolveAppBaseUrl();
  const resolvedDemoBase = demoBaseUrl ?? resolveDemoBaseUrl();
  const startLeagueUrl = buildStartLeagueUrl(resolvedBase);
  const liveDemoUrl = buildLiveDemoUrl(resolvedDemoBase);
  const privacyUrl = buildPrivacyUrl(resolvedBase);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showWebViewWarning, setShowWebViewWarning] = useState(false);
  const [inviteInput, setInviteInput] = useState("");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [showFlexInfo, setShowFlexInfo] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setShowWebViewWarning(isInAppWebView(navigator.userAgent));
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileMenuOpen]);

  const sampleYou = useMemo(() => computeInteractiveWeekPreview(SAMPLE_YOU_INPUT), []);
  const sampleOpp = useMemo(() => computeInteractiveWeekPreview(SAMPLE_OPP_INPUT), []);
  const defaultRules = useMemo(() => buildDefaultRulesRows(), []);

  const totalCombined = sampleYou.totalPoints + sampleOpp.totalPoints;
  const youShareWidth =
    totalCombined > 0 ? Math.round((sampleYou.totalPoints / totalCombined) * 200) : 100;
  const oppShareWidth = 200 - youShareWidth;
  const youSharePct =
    totalCombined > 0 ? Math.round((sampleYou.totalPoints / totalCombined) * 100) : 50;
  const oppSharePct = 100 - youSharePct;
  const pointDiff = roundPoints(sampleYou.totalPoints - sampleOpp.totalPoints);

  const sampleRows = [
    {
      slot: "STEP",
      youSub: `${SAMPLE_YOU_INPUT.avgDailySteps.toLocaleString("en-US")} steps × ${SAMPLE_YOU_INPUT.activeDaysPerWeek}d`,
      youPts: sampleYou.stepPoints,
      oppPts: sampleOpp.stepPoints,
      oppSub: "Private",
      isFlex: false,
    },
    {
      slot: "SLP",
      youSub: `${Math.floor(SAMPLE_YOU_INPUT.avgSleepHours)}h ${String(Math.round((SAMPLE_YOU_INPUT.avgSleepHours % 1) * 60)).padStart(2, "0")}m avg`,
      youPts: sampleYou.sleepPoints,
      oppPts: sampleOpp.sleepPoints,
      oppSub: "Private",
      isFlex: false,
    },
    {
      slot: "Z2",
      youSub: `${SAMPLE_YOU_INPUT.weeklyZone2Minutes} min/wk`,
      youPts: sampleYou.zone2Points,
      oppPts: sampleOpp.zone2Points,
      oppSub: "Private",
      isFlex: false,
    },
    {
      slot: "ACT",
      youSub: `${SAMPLE_YOU_INPUT.avgDailyActiveMinutes}m × ${SAMPLE_YOU_INPUT.activeDaysPerWeek}d · ${SAMPLE_YOU_INPUT.workoutsPerWeek} workouts`,
      youPts: sampleYou.activePoints,
      oppPts: sampleOpp.activePoints,
      oppSub: "Private",
      isFlex: false,
    },
    {
      slot: "STRK",
      youSub: `${sampleYou.consistencyStreakDays}-day streak`,
      youPts: sampleYou.consistencyPoints,
      oppPts: sampleOpp.consistencyPoints,
      oppSub: `${sampleOpp.consistencyStreakDays}-day streak`,
      isFlex: false,
    },
    {
      slot: "CRDO",
      youSub: "Baseline up",
      youPts: sampleYou.cardioTrendPoints,
      oppPts: sampleOpp.cardioTrendPoints,
      oppSub: "Unchanged",
      isFlex: false,
    },
    {
      slot: "FLEX",
      youSub: "Pick: Sam (Zone 2)",
      youPts: sampleYou.allyFlexPoints,
      oppPts: sampleOpp.allyFlexPoints,
      oppSub: "Pick: Devon (Steps)",
      isFlex: true,
    },
  ] as const;

  function handleInviteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targetUrl = buildInviteRedeemUrl(resolvedBase, inviteInput);
    if (!targetUrl) {
      setInviteError(
        "Enter a valid invite code or paste the invite message from your commissioner.",
      );
      return;
    }
    setInviteError(null);
    window.location.assign(targetUrl);
  }

  return (
    <div id="top" className="site-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand-link" href="#top" aria-label="Fantasy Fitness home">
            <LeagueEmblem />
            <span className="brand-wordmark">Fantasy Fitness</span>
          </a>

          <nav className="desktop-nav" aria-label="Primary navigation">
            {NAV_LINKS.map((link) => (
              <a key={link.href} className="nav-link" href={link.href}>
                {link.label}
              </a>
            ))}
          </nav>

          <div className="topbar-actions">
            <a className="btn btn-navy btn-topbar" href={startLeagueUrl}>
              Start a League
            </a>
            <button
              ref={menuButtonRef}
              type="button"
              className="menu-toggle"
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              onClick={() => setMobileMenuOpen((prev) => !prev)}
            >
              {mobileMenuOpen ? (
                <X size={20} aria-hidden="true" />
              ) : (
                <Menu size={20} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen ? (
          <nav id="mobile-nav-drawer" className="mobile-drawer" aria-label="Mobile navigation">
            <div className="mobile-drawer-links">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  className="mobile-drawer-link"
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                >
                  {link.label}
                </a>
              ))}
            </div>
            <div className="mobile-drawer-ctas">
              <a
                className="btn btn-navy btn-block"
                href={startLeagueUrl}
                onClick={() => setMobileMenuOpen(false)}
              >
                Start a League
              </a>
              <a
                className="btn btn-dark-outline btn-block"
                href={liveDemoUrl}
                onClick={() => setMobileMenuOpen(false)}
              >
                Try Live Demo
              </a>
            </div>
          </nav>
        ) : null}
      </header>

      {showWebViewWarning ? (
        <div className="webview-banner" role="status">
          <div className="webview-banner-inner">
            <AlertTriangle size={16} aria-hidden="true" className="webview-icon" />
            <span>
              Opened inside an in-app browser? Use the menu to open in Safari or Chrome for reliable
              Google Sign-In.
            </span>
            <button
              type="button"
              className="webview-dismiss"
              onClick={() => setShowWebViewWarning(false)}
              aria-label="Dismiss browser notice"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <section className="ticker-bar" aria-label="League format highlights">
        <div className="ticker-wrap">
          <div className="ticker-track">
            <span className="ticker-item">MON–SUN MATCHUPS</span>
            <span className="ticker-sep" aria-hidden="true">
              ·
            </span>
            <span className="ticker-item">4–24 PLAYERS</span>
            <span className="ticker-sep" aria-hidden="true">
              ·
            </span>
            <span className="ticker-item">6 / 8 / 12 / 16-WK SEASONS</span>
            <span className="ticker-sep" aria-hidden="true">
              ·
            </span>
            <span className="ticker-item">4 SCORING PRESETS</span>
            <span className="ticker-sep" aria-hidden="true">
              ·
            </span>
            <span className="ticker-item">PLAYOFFS + REDEMPTION CUP</span>
            <span className="ticker-sep" aria-hidden="true">
              ·
            </span>
            <span className="ticker-item">PLAY IN BROWSER</span>
            <span className="ticker-sep" aria-hidden="true">
              ·
            </span>
            <span className="ticker-item">IOS &amp; ANDROID BETA</span>
          </div>
        </div>
      </section>

      <main id="main-content" className="page-main">
        {/* Hero 2-Column Broadcast Pre-Game Desk */}
        <section className="hero-section" aria-labelledby="hero-heading">
          <div className="hero-grid">
            <div className="hero-editorial">
              <p className="hero-kicker">Private Weekly Fitness Leagues</p>
              <h1 id="hero-heading" className="hero-headline">
                Fantasy football for your workouts.
              </h1>
              <p className="hero-lede">
                Start a private league with friends, connect your watch or phone, and play
                Monday–Sunday matchups scored across walking, lifting, cardio, and sleep.
              </p>

              <div className="hero-cta-row">
                <a className="btn btn-navy" href={startLeagueUrl}>
                  Start a League
                </a>
                <a className="btn btn-secondary" href={liveDemoUrl}>
                  Try Live Demo
                </a>
              </div>

              <p className="hero-meta">
                Free during beta. Private leagues use Google Sign-In, or open the live demo without
                logging in.
              </p>

              <form
                id="invite-code-box"
                className="invite-form"
                onSubmit={handleInviteSubmit}
                noValidate
                aria-labelledby="invite-form-label"
              >
                <label id="invite-form-label" htmlFor="invite-code-input" className="invite-label">
                  Have an invite link or code?
                </label>
                <div className="invite-row">
                  <input
                    id="invite-code-input"
                    name="inviteCode"
                    type="text"
                    inputMode="text"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Paste your invite code or link"
                    value={inviteInput}
                    aria-invalid={inviteError ? true : undefined}
                    aria-describedby={inviteError ? "invite-helper invite-error" : "invite-helper"}
                    className="invite-input"
                    onChange={(e) => {
                      setInviteInput(e.target.value);
                      if (inviteError) {
                        setInviteError(null);
                      }
                    }}
                  />
                  <button type="submit" className="btn btn-charcoal invite-submit">
                    Join League
                  </button>
                </div>
                {inviteError ? (
                  <p id="invite-error" className="invite-error" role="alert">
                    {inviteError}
                  </p>
                ) : null}
                <p id="invite-helper" className="invite-helper">
                  Paste just the code or the whole text message from your commissioner.
                </p>
              </form>
            </div>

            <div className="hero-scoreboard">
              <div className="module">
                <div className="module-bar">
                  <h2 className="module-bar-title">Week 3 Matchup</h2>
                  <div className="module-bar-stamps">
                    <span className="stamp stamp-gold-dark">SAMPLE</span>
                    <span className="stamp stamp-dark">LIVE</span>
                  </div>
                </div>

                <div className="matchup-banner">
                  <div className="h2h-team h2h-team-left">
                    <TeamShield
                      userId="sample-you"
                      displayName="Your Team"
                      size="md"
                      initialsOverride="YT"
                      bgOverride="#0052A5"
                      trimOverride="#93C5FD"
                    />
                    <div className="h2h-team-info">
                      <span className="h2h-name">YOUR TEAM</span>
                      <div className="h2h-meta-row">
                        <span className="h2h-record tabular">#2 · 2-0</span>
                        <span className="stamp stamp-micro stamp-turf">WATCH</span>
                      </div>
                    </div>
                  </div>

                  <div className="h2h-scores">
                    <span className="h2h-score h2h-score-you tabular">
                      {formatPts(sampleYou.totalPoints)}
                    </span>
                    <span className="h2h-dash" aria-hidden="true">
                      –
                    </span>
                    <span className="h2h-score h2h-score-opp tabular">
                      {formatPts(sampleOpp.totalPoints)}
                    </span>
                  </div>

                  <div className="h2h-team h2h-team-right">
                    <div className="h2h-team-info h2h-team-info-right">
                      <span className="h2h-name">CASEY B.</span>
                      <div className="h2h-meta-row h2h-meta-row-right">
                        <span className="stamp stamp-micro stamp-navy">HYBRID</span>
                        <span className="h2h-record tabular">#4 · 1-1</span>
                      </div>
                    </div>
                    <TeamShield
                      userId="sample-opp"
                      displayName="Casey B"
                      size="md"
                      bgOverride="#CC0000"
                      trimOverride="#FCA5A5"
                    />
                  </div>
                </div>

                <div className="prob-strip">
                  <div className="prob-labels tabular">
                    <span className="prob-label-you">POINT SHARE {youSharePct}%</span>
                    <span className="prob-diff">
                      {pointDiff >= 0 ? "+" : ""}
                      {formatPts(pointDiff)} PTS
                    </span>
                    <span className="prob-label-opp">{oppSharePct}%</span>
                  </div>
                  <svg
                    viewBox="0 0 200 8"
                    width="100%"
                    height="8"
                    preserveAspectRatio="none"
                    role="img"
                    aria-label={`Sample point share: Your Team ${youSharePct} percent, Casey B. ${oppSharePct} percent`}
                    className="prob-svg"
                  >
                    <rect x={0} y={0} width={youShareWidth} height={8} fill="#0052A5" />
                    <rect x={youShareWidth} y={0} width={oppShareWidth} height={8} fill="#CC0000" />
                  </svg>
                </div>

                <table className="box-score-table" aria-label="Sample Week 3 scoring breakdown">
                  <thead>
                    <tr>
                      <th scope="col" className="bs-col-you">
                        You
                      </th>
                      <th scope="col" className="bs-col-pts">
                        Pts
                      </th>
                      <th scope="col" className="bs-col-slot">
                        Slot
                      </th>
                      <th scope="col" className="bs-col-pts bs-col-pts-opp">
                        Pts
                      </th>
                      <th scope="col" className="bs-col-opp">
                        Opp
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sampleRows.map((row) => {
                      const youWon = row.youPts > row.oppPts;
                      const oppWon = row.oppPts > row.youPts;
                      return (
                        <tr
                          key={row.slot}
                          className={
                            row.isFlex
                              ? "bs-row-flex"
                              : row.slot === "SLP" || row.slot === "ACT" || row.slot === "CRDO"
                                ? "row-zebra"
                                : undefined
                          }
                        >
                          <td className="bs-col-you" data-side="you">
                            <span className="bs-sublabel">{row.youSub}</span>
                          </td>
                          <td
                            className={`bs-col-pts tabular${youWon ? " bs-pts-win" : ""}`}
                            data-side="you"
                          >
                            {formatPts(row.youPts)}
                          </td>
                          <td className="bs-col-slot">
                            {row.isFlex ? (
                              <button
                                type="button"
                                className="slot-flex-btn"
                                aria-expanded={showFlexInfo}
                                aria-controls="sample-flex-note"
                                onClick={() => setShowFlexInfo((prev) => !prev)}
                              >
                                <span className="slot-tag slot-tag-flex">{row.slot}</span>
                              </button>
                            ) : (
                              <span className="slot-tag">{row.slot}</span>
                            )}
                          </td>
                          <td
                            className={`bs-col-pts tabular${oppWon ? " bs-pts-win" : ""}`}
                            data-side="opponent"
                          >
                            {formatPts(row.oppPts)}
                          </td>
                          <td className="bs-col-opp" data-side="opponent">
                            <span className="bs-sublabel">{row.oppSub}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bs-total-row">
                      <td className="bs-col-you">Total</td>
                      <td className="bs-col-pts tabular">{formatPts(sampleYou.totalPoints)}</td>
                      <td className="bs-col-slot">LIVE</td>
                      <td className="bs-col-pts bs-col-pts-opp tabular">
                        {formatPts(sampleOpp.totalPoints)}
                      </td>
                      <td className="bs-col-opp" />
                    </tr>
                  </tfoot>
                </table>

                {showFlexInfo ? (
                  <div id="sample-flex-note" className="flex-inline-note">
                    <Info size={14} aria-hidden="true" className="flex-inline-icon" />
                    <span>
                      Ally Flex mirrors 1 category from a non-opponent teammate locked Monday 12:00
                      AM league time. Zero points are taken from them, and raw stats stay private.
                    </span>
                  </div>
                ) : null}
              </div>
              <p className="scoreboard-caption">
                Sample matchup. Opponents see category scores, sync status, and streak, never raw
                steps, sleep logs, or heart-rate charts.
              </p>
            </div>
          </div>
        </section>

        {/* Weekly Schedule */}
        <section id="how-it-works" className="page-section" aria-labelledby="how-heading">
          <div className="section-intro">
            <span className="section-kicker">The Weekly Schedule</span>
            <h2 id="how-heading" className="section-title">
              How a week runs
            </h2>
            <p className="section-lede">
              Every Monday starts a fresh matchup. Built for 4 to 24 friends across 6, 8, 12, or 16
              weeks (regular season + playoffs).
            </p>
          </div>

          <div className="module">
            <div className="module-bar">
              <div className="module-bar-title">Monday–Sunday League Rhythm</div>
            </div>

            <ol className="timeline-grid">
              {WEEKLY_BEATS.map((beat) => (
                <li key={beat.num} className="timeline-cell">
                  <div className="timeline-head">
                    <span className="timeline-num tabular">{beat.num}</span>
                    <h3 className="timeline-day">{beat.day}</h3>
                  </div>
                  <p className="timeline-body">{beat.body}</p>
                </li>
              ))}
            </ol>

            <div className="rules-strip">
              <div className="rules-strip-cell">
                <div className="rule-marker">
                  <span className="rule-marker-tag">ODD TEAMS</span>
                  <h3 className="rules-strip-title">League Median</h3>
                </div>
                <p className="rules-strip-body">
                  Odd player counts match one team each week against the League Median score so
                  nobody sits idle on a bye week.
                </p>
              </div>

              <div className="rules-strip-cell">
                <div className="rule-marker">
                  <span className="rule-marker-tag">SICK OR INJURED</span>
                  <h3 className="rules-strip-title">IR Recovery Pass</h3>
                </div>
                <p className="rules-strip-body">
                  0–4 commissioner-set passes per season (default 1). Sick or injured?{" "}
                  <strong className="tabular">70%</strong> floor based on your trailing 4-week
                  own-point average (league median if no prior weeks).
                </p>
              </div>

              <div className="rules-strip-cell">
                <div className="rule-marker">
                  <span className="rule-marker-tag">POSTSEASON</span>
                  <h3 className="rules-strip-title">Championship + Redemption Cup</h3>
                </div>
                <p className="rules-strip-body">
                  Seasons run 6, 8, 12, or 16 weeks (regular season + playoffs). Top seeds chase the
                  title while everyone else plays in the Redemption Cup consolation bracket.
                </p>
              </div>
            </div>

            <div className="schedule-fairness-note">
              <span className="schedule-fairness-label">Timezones &amp; Locks</span>
              <p>
                Each player&apos;s days reset at midnight in their own timezone (custom shift hours
                supported). Matchups and Ally Flex lock Monday 12:00 AM league time; manual logs and
                IR passes lock Sunday 11:59 PM.
              </p>
            </div>
          </div>
        </section>

        {/* Interactive Scoring Calculator */}
        <ScoringCalculator />

        {/* Ally Flex Spotlight */}
        <section id="ally-flex" className="page-section" aria-labelledby="ally-heading">
          <div className="section-intro">
            <span className="section-kicker">Ally Flex</span>
            <h2 id="ally-heading" className="section-title">
              Mirror one league mate&apos;s slot each week
            </h2>
            <p className="section-lede">
              Skip snake drafts and waiver wires. Your own workouts fill six slots each week, and
              one teammate pick rounds out the seventh.
            </p>
          </div>

          <div className="module">
            <div className="module-bar">
              <div className="module-bar-title">Ally Flex Rules</div>
            </div>

            <div className="split-module">
              <div className="split-left">
                <ol className="ally-points">
                  <li className="ally-point-item">
                    <span className="ally-point-num tabular">1</span>
                    <div>
                      <h3 className="ally-point-title">No draft night required</h3>
                      <p className="ally-point-body">
                        Join Sunday evening and start competing Monday morning with zero setup
                        draft.
                      </p>
                    </div>
                  </li>
                  <li className="ally-point-item">
                    <span className="ally-point-num tabular">2</span>
                    <div>
                      <h3 className="ally-point-title">Mirror one teammate category</h3>
                      <p className="ally-point-body">
                        Pick a non-opponent teammate and mirror their STEP, SLP, Z2, or ACT score in
                        your weekly FLEX slot.
                      </p>
                    </div>
                  </li>
                  <li className="ally-point-item">
                    <span className="ally-point-num tabular">3</span>
                    <div>
                      <h3 className="ally-point-title">Raw health stays private</h3>
                      <p className="ally-point-body">
                        Picking a friend displays only their category points, never step logs, sleep
                        hours, or heart rate.
                      </p>
                    </div>
                  </li>
                </ol>
              </div>

              <div className="split-right">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Target</th>
                      <th scope="col">Status</th>
                      <th scope="col">Rule</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ALLY_FLEX_RULES.map((row, idx) => (
                      <tr key={row.target} className={idx % 2 === 1 ? "row-zebra" : undefined}>
                        <td className="cell-strong">{row.target}</td>
                        <td>
                          <span className={`stamp stamp-${row.tone}`}>{row.status}</span>
                        </td>
                        <td className="cell-secondary">{row.rule}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rules-footnote">
              <p>
                Picks are non-exclusive (no cooldown yet), lock Monday 12:00 AM league time, and
                never subtract points from your friend. Leagues with 3+ managers enable Ally Flex;
                2-team leagues play head-to-head only.
              </p>
            </div>
          </div>
        </section>

        {/* Official Default Scoring Table */}
        <section id="scoring-rules" className="page-section" aria-labelledby="rules-heading">
          <div className="section-intro">
            <span className="section-kicker">Scoring Rules</span>
            <h2 id="rules-heading" className="section-title">
              All-Around scoring caps
            </h2>
            <p className="section-lede">
              Every cap and threshold in the default All-Around preset.
            </p>
          </div>

          <div className="module">
            <div className="module-bar">
              <div className="module-bar-title">All-Around (Default) · Weekly Caps</div>
            </div>

            <div className="table-scroll">
              <table className="data-table rules-table">
                <thead>
                  <tr>
                    <th scope="col" className="col-slot">
                      Slot
                    </th>
                    <th scope="col">Category</th>
                    <th scope="col">How Points Score</th>
                    <th scope="col" className="col-num">
                      Weekly Max
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {defaultRules.rows.map((row, idx) => (
                    <tr key={row.name} className={idx % 2 === 1 ? "row-zebra" : undefined}>
                      <td className="col-slot">
                        <span className="slot-tag">{row.slot}</span>
                      </td>
                      <td className="cell-strong">{row.name}</td>
                      <td className="cell-secondary tabular">{row.rule}</td>
                      <td className="col-num cell-strong tabular">{row.maxPts}</td>
                    </tr>
                  ))}
                  <tr className="row-flex">
                    <td className="col-slot">
                      <span className="slot-tag slot-tag-flex">FLEX</span>
                    </td>
                    <td className="cell-strong row-title-flex">Ally Flex</td>
                    <td className="cell-secondary">
                      Mirrors 1 non-opponent teammate&apos;s STEP, SLP, Z2, or ACT score
                    </td>
                    <td className="col-num col-num-flex tabular">
                      <div>Up to {formatPts(defaultRules.activeCombinedMax)}</div>
                      <div className="cell-sub-note">
                        (ACT {formatPts(defaultRules.activeMinWeeklyMax)} + Workouts{" "}
                        {formatPts(defaultRules.workoutWeeklyMax)})
                      </div>
                    </td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr className="table-total-row">
                    <td colSpan={3}>Total Own Max (excl. Ally Flex)</td>
                    <td className="col-num tabular">{formatPts(defaultRules.ownTotalMax)} PTS</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="rules-footnote">
              <p>
                <strong>Cardio Trend (CRDO):</strong> Improves or holds VO2 Max or resting HR vs.
                28-day personal baseline; optional when tracked, 0 in Strength &amp; Casual.
              </p>
            </div>

            <div className="preset-summary-grid">
              {PRESET_ORDER.map((id) => {
                const preset = SCORING_PRESETS[id];
                const r = preset.ruleset;
                return (
                  <div key={id} className="preset-summary-cell">
                    <h3 className="preset-summary-name">{preset.name}</h3>
                    <p className="preset-summary-desc">{PRESET_DISPLAY_SUBTITLES[id]}</p>
                    <p className="preset-summary-meta tabular">
                      Streak: {r.consistencyDaysThreshold}+ days · Z2 cap:{" "}
                      {r.zone2WeeklyCapMinutes > 0 ? `${r.zone2WeeklyCapMinutes}m` : "Off"} ·
                      Workouts:{" "}
                      <span className="nowrap">
                        +{r.workoutBonusPoints} pts ({r.workoutBonusDailyCap}/d)
                      </span>
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Supported Watches & Privacy */}
        <section id="watches-privacy" className="page-section" aria-labelledby="gear-heading">
          <div className="section-intro">
            <span className="section-kicker">Watches &amp; Privacy</span>
            <h2 id="gear-heading" className="section-title">
              Supported watches &amp; private leagues
            </h2>
            <p className="section-lede">
              Play in your browser today with exports, account sync where enabled, or quick
              check-ins. Opponents only ever see category scores.
            </p>
          </div>

          <div className="split-2-grid">
            <div className="module">
              <div className="module-bar">
                <div className="module-bar-title">
                  <Watch size={15} aria-hidden="true" className="bar-icon" />
                  Supported Watches &amp; Apps
                </div>
              </div>

              <ul className="gear-list">
                {SUPPORTED_GEAR.map((item, idx) => (
                  <li key={item.name} className={`gear-item${idx % 2 === 1 ? " row-zebra" : ""}`}>
                    <div className="gear-item-top">
                      <span className="gear-name">{item.name}</span>
                      <span className={`stamp stamp-${item.stampTone}`}>{item.stamp}</span>
                    </div>
                    <p className="gear-detail">{item.detail}</p>
                  </li>
                ))}
              </ul>

              <div className="gear-beta-bar">
                <span className="stamp stamp-neutral">BETA</span>
                <p>
                  Native iOS and Android companion apps are in beta. No App Store download is needed
                  to play today. Using Whoop, Oura, Samsung Health, or Coros? CSV exports with
                  standard columns (date, steps, sleep, active min) work too.
                </p>
              </div>
            </div>

            <div className="privacy-stack">
              <div className="module">
                <div className="module-bar">
                  <div className="module-bar-title">
                    <ShieldCheck size={15} aria-hidden="true" className="bar-icon" />
                    Privacy &amp; Fair Play
                  </div>
                </div>

                <div className="privacy-columns">
                  <div className="privacy-col">
                    <h3 className="privacy-col-head privacy-col-see">
                      Teammates &amp; Opponents See
                    </h3>
                    <ul className="privacy-list">
                      <li>Team name &amp; shield emblem</li>
                      <li>Weekly category points (STEP, SLP, Z2, ACT, STRK, CRDO)</li>
                      <li>Ally Flex pick label &amp; points</li>
                      <li>Streak day count &amp; IR Recovery Pass status</li>
                      <li>Sync label (Watch, Hybrid, or Manual)</li>
                    </ul>
                  </div>

                  <div className="privacy-col privacy-col-right">
                    <h3 className="privacy-col-head privacy-col-never">Never Shared</h3>
                    <ul className="privacy-list">
                      <li>Raw daily step counts</li>
                      <li>Exact sleep hours or bedtimes</li>
                      <li>Heart rate or VO2 values</li>
                      <li>Workout notes or GPS routes</li>
                      <li>Email address or linked accounts</li>
                    </ul>
                  </div>
                </div>

                <div className="fairplay-strip">
                  <div className="fairplay-stamps">
                    <span className="stamp stamp-turf">WATCH</span>
                    <span className="stamp stamp-navy">HYBRID</span>
                    <span className="stamp stamp-gold">MANUAL</span>
                  </div>
                  <p className="fairplay-copy">
                    <Lock size={13} aria-hidden="true" className="inline-icon" /> Synced watch data
                    automatically replaces manual numbers. Manual entries lock Sunday at 11:59 PM.
                  </p>
                  <a className="privacy-policy-link" href={privacyUrl}>
                    Read the full Privacy Policy
                  </a>
                </div>
              </div>

              <div className="module">
                <div className="module-bar">
                  <div className="module-bar-title">Data &amp; Deletion</div>
                </div>
                <div className="data-deletion-body">
                  <p className="data-deletion-copy">
                    Private leagues only. Health exports and watch logs are never sold or shared
                    with advertisers. Delete all synced data and tokens anytime from Settings.
                  </p>
                  <ul className="data-deletion-list">
                    <li>Read-only access to the fields needed for scoring</li>
                    <li>Zero public profiles or global leaderboards</li>
                    <li>Remove exports or purge your account anytime in Settings</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="page-section" aria-labelledby="faq-heading">
          <div className="section-intro">
            <span className="section-kicker">FAQ</span>
            <h2 id="faq-heading" className="section-title">
              Questions before Week 1
            </h2>
          </div>

          <div className="module faq-module">
            <div className="faq-list">
              {FAQ_ITEMS.map((item) => (
                <details
                  key={item.question}
                  className="faq-item"
                  open={item.defaultOpen || undefined}
                >
                  <summary className="faq-summary">
                    <span>{item.question}</span>
                    <ChevronDown size={18} aria-hidden="true" className="faq-chevron" />
                  </summary>
                  <div className="faq-answer">
                    <p>{item.answer}</p>
                  </div>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Final Conversion Bar */}
        <section className="cta-band" aria-labelledby="cta-heading">
          <div className="cta-band-inner">
            <div>
              <h2 id="cta-heading" className="cta-band-title">
                Ready for Monday kickoff?
              </h2>
              <p className="cta-band-copy">
                Create a private league for 4 to 24 friends or try the live demo without logging in.
              </p>
            </div>
            <div className="cta-band-actions">
              <a className="btn btn-navy" href={startLeagueUrl}>
                Start a League
              </a>
              <a className="btn btn-dark-outline" href={liveDemoUrl}>
                Try Live Demo
              </a>
              <a className="btn btn-dark-outline" href="#invite-code-box">
                Have a code?
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="footer-inner">
          <div className="footer-brand">
            <LeagueEmblem />
            <p className="footer-disclosure">Fantasy Fitness · Private weekly leagues · No ads.</p>
          </div>

          <nav className="footer-links" aria-label="Footer navigation">
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href}>
                {link.label}
              </a>
            ))}
            <a href={startLeagueUrl}>Start a League</a>
            <a href={liveDemoUrl}>Try Live Demo</a>
            <a href={privacyUrl}>Privacy Policy</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
