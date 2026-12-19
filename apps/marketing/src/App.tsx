import {
  Activity,
  AlertTriangle,
  ChevronDown,
  Flame,
  Footprints,
  HeartPulse,
  Menu,
  Moon,
  ShieldCheck,
  Timer,
  Trophy,
  UserPlus,
  Users,
  Watch,
  X,
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { LeagueEmblem, TeamShield } from "./components/TeamShield.js";
import {
  buildInviteRedeemUrl,
  buildLoginUrl,
  buildPrivacyUrl,
  buildStartLeagueUrl,
  buildTermsUrl,
  computeInteractiveWeekPreview,
  isInAppWebView,
  resolveAppBaseUrl,
} from "./lib/marketing-helpers.js";

export interface AppProps {
  appBaseUrl?: string | undefined;
}

const NAV_LINKS = [
  { href: "#how-it-works", label: "How It Works" },
  { href: "#scoring", label: "Scoring" },
  { href: "#faq", label: "FAQ" },
] as const;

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

const HOW_IT_WORKS: readonly { title: string; body: string; icon: ReactNode }[] = [
  {
    title: "Start or join a league",
    body: "Invite 4 to 24 friends to a private league. Seasons run 6 to 16 weeks with playoffs at the end.",
    icon: <UserPlus size={22} aria-hidden="true" />,
  },
  {
    title: "Sync your watch",
    body: "Connect Apple Watch, Garmin, Pixel Watch, Fitbit, or Strava, or log a quick check-in from your phone.",
    icon: <Watch size={22} aria-hidden="true" />,
  },
  {
    title: "Win weekly matchups",
    body: "Every Monday you face a new league mate. Score the most points by Sunday night to take the win.",
    icon: <Trophy size={22} aria-hidden="true" />,
  },
];

const SCORING_CATEGORIES: readonly { name: string; hint: string; icon: ReactNode }[] = [
  { name: "Steps", hint: "Daily walking", icon: <Footprints size={20} aria-hidden="true" /> },
  { name: "Sleep", hint: "Rest and recovery", icon: <Moon size={20} aria-hidden="true" /> },
  { name: "Zone 2", hint: "Steady cardio", icon: <HeartPulse size={20} aria-hidden="true" /> },
  { name: "Active", hint: "Minutes and workouts", icon: <Timer size={20} aria-hidden="true" /> },
  { name: "Streak", hint: "Showing up most days", icon: <Flame size={20} aria-hidden="true" /> },
  { name: "Cardio", hint: "Fitness trending up", icon: <Activity size={20} aria-hidden="true" /> },
];

const SUPPORTED_GEAR = [
  "Apple Watch",
  "Garmin",
  "Pixel Watch",
  "Fitbit",
  "Strava",
  "Manual check-in",
] as const;

const FAQ_ITEMS = [
  {
    question: "Do I need a smartwatch to play?",
    answer:
      "No. You can play with quick daily check-ins or file exports. A watch just makes syncing automatic.",
  },
  {
    question: "Is it fair if one friend runs marathons and another lifts weights?",
    answer:
      "Yes. Every category is capped, so no single sport can run away with a matchup. Leagues also pick a scoring style: All-Around, Strength & Gym, Endurance & Cardio, or Casual.",
  },
  {
    question: "Can my friends see my health data?",
    answer:
      "No. League mates only see your category points and streak. Raw steps, sleep logs, heart rate, and routes stay private.",
  },
  {
    question: "What if I get sick or travel?",
    answer:
      "Use an IR Recovery Pass to protect your week with a partial score. Each player's days follow their own timezone.",
  },
  {
    question: "How much does it cost?",
    answer: "Free during beta, with no ads. Sign in with Google to create or join a league.",
  },
] as const;

function formatPts(value: number): string {
  return value.toFixed(1);
}

export function App({ appBaseUrl }: AppProps) {
  const resolvedBase = appBaseUrl ?? resolveAppBaseUrl();
  const startLeagueUrl = buildStartLeagueUrl(resolvedBase);
  const loginUrl = buildLoginUrl(resolvedBase);
  const privacyUrl = buildPrivacyUrl(resolvedBase);
  const termsUrl = buildTermsUrl(resolvedBase);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showWebViewWarning, setShowWebViewWarning] = useState(false);
  const [inviteInput, setInviteInput] = useState("");
  const [inviteError, setInviteError] = useState<string | null>(null);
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

  const totalCombined = sampleYou.totalPoints + sampleOpp.totalPoints;
  const youSharePct =
    totalCombined > 0 ? Math.round((sampleYou.totalPoints / totalCombined) * 100) : 50;

  const sampleRows = [
    { label: "Steps", you: sampleYou.stepPoints, opp: sampleOpp.stepPoints },
    { label: "Sleep", you: sampleYou.sleepPoints, opp: sampleOpp.sleepPoints },
    { label: "Zone 2", you: sampleYou.zone2Points, opp: sampleOpp.zone2Points },
    { label: "Active", you: sampleYou.activePoints, opp: sampleOpp.activePoints },
    {
      label: "Streak + Cardio",
      you: sampleYou.consistencyPoints + sampleYou.cardioTrendPoints,
      opp: sampleOpp.consistencyPoints + sampleOpp.cardioTrendPoints,
    },
    { label: "Ally Flex", you: sampleYou.allyFlexPoints, opp: sampleOpp.allyFlexPoints },
  ] as const;

  function handleInviteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targetUrl = buildInviteRedeemUrl(resolvedBase, inviteInput);
    if (!targetUrl) {
      setInviteError(
        "That doesn't look like an invite code. Paste the code or the full invite link.",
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
            <a className="btn btn-navy btn-sm" href={loginUrl}>
              Log in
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
          </nav>
        ) : null}
      </header>

      {showWebViewWarning ? (
        <div className="webview-banner" role="status">
          <div className="webview-banner-inner">
            <AlertTriangle size={16} aria-hidden="true" className="webview-icon" />
            <span>
              Opened inside an in-app browser? Open this page in Safari or Chrome for reliable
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

      <main id="main-content" className="page-main">
        {/* Hero */}
        <section className="hero" aria-labelledby="hero-heading">
          <div className="container hero-grid">
            <div className="hero-copy">
              <p className="kicker">Private weekly fitness leagues</p>
              <h1 id="hero-heading" className="hero-headline">
                Fantasy football for your workouts.
              </h1>
              <p className="hero-lede">
                Start a private league with friends, sync your watch, and compete in head-to-head
                matchups every week.
              </p>

              <div className="hero-actions">
                <a className="btn btn-navy btn-lg" href={startLeagueUrl}>
                  Start a League
                </a>
                <span className="hero-meta">Free during beta</span>
              </div>

              <form
                id="invite-code-box"
                className="invite-form"
                onSubmit={handleInviteSubmit}
                noValidate
              >
                <label htmlFor="invite-code-input" className="visually-hidden">
                  Have an invite code?
                </label>
                <div className="invite-row">
                  <input
                    id="invite-code-input"
                    name="inviteCode"
                    type="text"
                    inputMode="text"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Have an invite code?"
                    value={inviteInput}
                    aria-invalid={inviteError ? true : undefined}
                    aria-describedby={inviteError ? "invite-error" : undefined}
                    className="invite-input"
                    onChange={(e) => {
                      setInviteInput(e.target.value);
                      if (inviteError) {
                        setInviteError(null);
                      }
                    }}
                  />
                  <button type="submit" className="invite-submit">
                    Join
                  </button>
                </div>
                {inviteError ? (
                  <p id="invite-error" className="invite-error" role="alert">
                    {inviteError}
                  </p>
                ) : null}
              </form>
            </div>

            <figure className="matchup-card" aria-labelledby="matchup-card-title">
              <div className="matchup-card-head">
                <h2 id="matchup-card-title" className="matchup-card-title">
                  Week 3 <span>matchup</span>
                </h2>
                <span className="sample-tag">Sample</span>
              </div>

              <div className="matchup-score">
                <div className="matchup-team">
                  <TeamShield
                    userId="sample-you"
                    displayName="Your Team"
                    size="sm"
                    initialsOverride="YT"
                    bgOverride="#0052A5"
                    trimOverride="#93C5FD"
                  />
                  <span className="matchup-team-name">Your Team</span>
                </div>
                <div className="matchup-totals tabular">
                  <span className="total-you">{formatPts(sampleYou.totalPoints)}</span>
                  <span className="total-vs">vs</span>
                  <span className="total-opp">{formatPts(sampleOpp.totalPoints)}</span>
                </div>
                <div className="matchup-team matchup-team-right">
                  <span className="matchup-team-name">Casey B.</span>
                  <TeamShield
                    userId="sample-opp"
                    displayName="Casey B"
                    size="sm"
                    bgOverride="#CC0000"
                    trimOverride="#FCA5A5"
                  />
                </div>
              </div>

              <div
                className="share-bar"
                role="img"
                aria-label={`Sample point share: Your Team ${youSharePct} percent, Casey B. ${100 - youSharePct} percent`}
              >
                <svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
                  <rect x={0} y={0} width={youSharePct} height={6} className="share-you" />
                  <rect
                    x={youSharePct}
                    y={0}
                    width={100 - youSharePct}
                    height={6}
                    className="share-opp"
                  />
                </svg>
              </div>

              <table className="matchup-table">
                <caption className="visually-hidden">Sample week 3 points by category</caption>
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col" className="num">
                      You
                    </th>
                    <th scope="col" className="num">
                      Casey
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sampleRows.map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      <td
                        className={`num tabular${row.you > row.opp ? " win" : ""}`}
                        data-side="you"
                      >
                        {formatPts(row.you)}
                      </td>
                      <td
                        className={`num tabular${row.opp > row.you ? " win" : ""}`}
                        data-side="opponent"
                      >
                        {formatPts(row.opp)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <figcaption className="matchup-caption">
                Friends see points, never your raw stats.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="section" aria-labelledby="how-heading">
          <div className="container">
            <h2 id="how-heading" className="section-title">
              How it works
            </h2>
            <ol className="steps">
              {HOW_IT_WORKS.map((step, idx) => (
                <li key={step.title} className="step">
                  <span className="step-icon">{step.icon}</span>
                  <h3 className="step-title">
                    <span className="step-num tabular">{idx + 1}.</span> {step.title}
                  </h3>
                  <p className="step-body">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Scoring at a glance */}
        <section id="scoring" className="section section-tinted" aria-labelledby="scoring-heading">
          <div className="container">
            <h2 id="scoring-heading" className="section-title">
              Scoring at a glance
            </h2>
            <p className="section-lede">
              Healthy habits earn points. Every category is capped, so balance beats extremes.
            </p>
            <ul className="category-grid">
              {SCORING_CATEGORIES.map((cat) => (
                <li key={cat.name} className="category-chip">
                  <span className="category-icon">{cat.icon}</span>
                  <span className="category-name">{cat.name}</span>
                  <span className="category-hint">{cat.hint}</span>
                </li>
              ))}
            </ul>
            <div className="flex-callout">
              <span className="flex-tag">
                <Users size={14} aria-hidden="true" /> Ally Flex
              </span>
              <p>
                Each week, pick one league mate you aren't playing and mirror one of their category
                scores. It never takes points away from them.
              </p>
            </div>
          </div>
        </section>

        {/* Watches & privacy */}
        <section className="gear-strip" aria-label="Supported watches and privacy">
          <div className="container gear-strip-inner">
            <ul className="gear-list">
              {SUPPORTED_GEAR.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
            <p className="privacy-line">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>Friends see scores, never your raw health data.</span>
            </p>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="section" aria-labelledby="faq-heading">
          <div className="container container-narrow">
            <h2 id="faq-heading" className="section-title">
              Frequently asked questions
            </h2>
            <div className="faq-list">
              {FAQ_ITEMS.map((item) => (
                <details key={item.question} className="faq-item">
                  <summary className="faq-summary">
                    <span>{item.question}</span>
                    <ChevronDown size={18} aria-hidden="true" className="faq-chevron" />
                  </summary>
                  <p className="faq-answer">{item.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div className="footer-brand">
            <LeagueEmblem />
            <span className="footer-wordmark">Fantasy Fitness</span>
          </div>
          <nav className="footer-links" aria-label="Footer navigation">
            <a href={privacyUrl}>Privacy</a>
            <a href={termsUrl}>Terms</a>
            <a href="#faq">FAQ</a>
          </nav>
          <p className="footer-copy">© 2026 Fantasy Fitness</p>
        </div>
      </footer>
    </div>
  );
}
