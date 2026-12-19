import { DEFAULT_SCORING_RULESET } from "@fantasy-fitness/scoring-engine";
import { ArrowRight, ShieldCheck, Trophy, Watch } from "lucide-react";
import { TeamShield } from "./components/TeamShield.js";

const APP_URL = "https://app.fantasyfitness.club";
const START_LEAGUE_URL = "https://app.fantasyfitness.club/?tab=leagues";
const DEMO_URL =
  (typeof window !== "undefined"
    ? (window as { __FF_MARKETING_CONFIG__?: { demoBaseUrl?: string } }).__FF_MARKETING_CONFIG__
        ?.demoBaseUrl
    : undefined) || "https://try-fantasy-fitness.cloud.run";
const PRIVACY_URL = "https://fantasyfitness.club/privacy";

const RULES = DEFAULT_SCORING_RULESET;
const STEP_WEEKLY_CAP =
  ((RULES.stepsTier1Cap / 1000) * RULES.stepsTier1PerThousand +
    ((RULES.stepsTier2Cap - RULES.stepsTier1Cap) / 1000) * RULES.stepsTier2PerThousand) *
  7;
const SLEEP_WEEKLY_CAP = RULES.sleepSweetSpotPoints * 7;
const ZONE2_WEEKLY_CAP = RULES.zone2WeeklyCapMinutes * RULES.zone2PointsPerMinute;
const ACTIVE_WEEKLY_CAP =
  (RULES.activeDailyCapMinutes * RULES.activePointsPerMinute +
    RULES.workoutBonusPoints * RULES.workoutBonusDailyCap) *
  7;
const SLEEP_MIN_HRS = RULES.sleepSweetSpotMinMinutes / 60;
const SLEEP_MAX_HRS = RULES.sleepSweetSpotMaxMinutes / 60;

interface PreviewSlotRow {
  slot: string;
  label: string;
  leftDetail: string;
  leftPts: number;
  rightPts: number;
  rightDetail: string;
  isFlex?: boolean;
}

const PREVIEW_SLOTS: readonly PreviewSlotRow[] = [
  {
    slot: "STEP",
    label: "Daily Steps",
    leftDetail: "68,420 total",
    leftPts: 68.4,
    rightPts: 64.2,
    rightDetail: "Verified",
  },
  {
    slot: "SLP",
    label: "Sleep Recovery",
    leftDetail: "6 sweet · 1 mod",
    leftPts: 32.0,
    rightPts: 35.0,
    rightDetail: "Verified",
  },
  {
    slot: "Z2",
    label: "Zone 2 Aerobic",
    leftDetail: "142 min",
    leftPts: 21.3,
    rightPts: 18.6,
    rightDetail: "Verified",
  },
  {
    slot: "ACT",
    label: "Active + Workouts",
    leftDetail: "265 min · 5 sess",
    leftPts: 81.3,
    rightPts: 77.5,
    rightDetail: "Verified",
  },
  {
    slot: "STRK",
    label: "Consistency Streak",
    leftDetail: "6-day streak",
    leftPts: 5.0,
    rightPts: 5.0,
    rightDetail: "6-day streak",
  },
  {
    slot: "CRDO",
    label: "Cardio Trend",
    leftDetail: "28d base +2%",
    leftPts: 4.0,
    rightPts: 0.0,
    rightDetail: "Flat trend",
  },
  {
    slot: "FLEX",
    label: "Ally Flex Pick",
    leftDetail: "Sam R. · Z2",
    leftPts: 24.0,
    rightPts: 30.0,
    rightDetail: "Dana K. · SLP",
    isFlex: true,
  },
];

interface ScoringSpecRow {
  slot: string;
  category: string;
  cap: string;
  rule: string;
  isFlex?: boolean;
}

const SCORING_ROWS: readonly ScoringSpecRow[] = [
  {
    slot: "STEP",
    category: "Daily Steps",
    cap: `${STEP_WEEKLY_CAP.toFixed(1)} pts`,
    rule: `${RULES.stepsTier1PerThousand} pt/1k up to ${RULES.stepsTier1Cap.toLocaleString()}, then ${RULES.stepsTier2PerThousand} pt/1k to ${RULES.stepsTier2Cap.toLocaleString()}/day.`,
  },
  {
    slot: "SLP",
    category: "Sleep Recovery",
    cap: `${SLEEP_WEEKLY_CAP.toFixed(1)} pts`,
    rule: `${RULES.sleepSweetSpotPoints} pts/night for ${SLEEP_MIN_HRS}–${SLEEP_MAX_HRS}h or >${SLEEP_MAX_HRS}h (no oversleep penalty); ${RULES.sleepModeratePoints} pts for moderate rest.`,
  },
  {
    slot: "Z2",
    category: "Zone 2 Aerobic",
    cap: `${ZONE2_WEEKLY_CAP.toFixed(1)} pts`,
    rule: `${RULES.zone2PointsPerMinute} pt/min sustained aerobic heart-rate time, capped at ${RULES.zone2WeeklyCapMinutes} min/week.`,
  },
  {
    slot: "ACT",
    category: "Active + Workouts",
    cap: `${ACTIVE_WEEKLY_CAP.toFixed(1)} pts`,
    rule: `${RULES.activePointsPerMinute} pt/min (cap ${RULES.activeDailyCapMinutes}m/day) + ${RULES.workoutBonusPoints} pts per >=${RULES.workoutBonusMinMinutes}m workout (max ${RULES.workoutBonusDailyCap}/day).`,
  },
  {
    slot: "STRK",
    category: "Consistency Streak",
    cap: `${RULES.consistencyWeeklyBonus.toFixed(1)} pts`,
    rule: `+${RULES.consistencyWeeklyBonus} pts at >=${RULES.consistencyDaysThreshold} days/wk with >=${RULES.consistencyMinActiveMinutes}m active or ${RULES.consistencyMinSteps.toLocaleString()} steps.`,
  },
  {
    slot: "CRDO",
    category: "Cardio Trend",
    cap: `${RULES.cardioTrendWeeklyBonus.toFixed(1)} pts`,
    rule: `+${RULES.cardioTrendWeeklyBonus} pts/wk when VO2 Max or resting heart rate improves vs your 28-day baseline.`,
  },
  {
    slot: "FLEX",
    category: "Weekly Ally Flex",
    cap: "1.0× Ally",
    rule: "Claim 1 category from any non-opponent league member before Monday lock — scored at their full weekly total.",
    isFlex: true,
  },
];

interface WatchCard {
  name: string;
  platform: string;
  badge: string;
  summary: string;
}

const WATCH_CARDS: readonly WatchCard[] = [
  {
    name: "Apple Watch",
    platform: "iPhone & Apple Health",
    badge: "READ-ONLY",
    summary:
      "Connect once on iPhone to sync steps, sleep stages, Zone 2 minutes, workouts, resting HR, and VO2 Max automatically whenever you open the app.",
  },
  {
    name: "Garmin",
    platform: "iPhone & Android",
    badge: "1-TIME BRIDGE",
    summary:
      "Enable sharing from Garmin Connect to Apple Health or Health Connect once, then sync seamlessly with verified wearable provenance and zero CSV exports.",
  },
  {
    name: "Pixel Watch",
    platform: "Android Health Connect",
    badge: "READ-ONLY",
    summary:
      "Approve strictly six read-only Health Connect permissions on Android for automatic scoring — or link Fitbit cloud sync on any device.",
  },
];

const SEASON_FORMAT_ITEMS = [
  {
    label: "LEAGUE SIZE",
    value: "4–24",
    note: "12 default, up to 24 per private league",
  },
  {
    label: "SEASON LENGTH",
    value: "16 WKS",
    note: "13 regular-season + 3 playoff weeks",
  },
  {
    label: "WEEKLY WINDOW",
    value: "MON–SUN",
    note: "League-anchored local timezone",
  },
  {
    label: "INJURY RESERVE",
    value: "IR FLOOR",
    note: "70% trailing 4-wk floor (Wk 1 median fallback)",
  },
];

export function FrontsiteApp() {
  const leftTotal = 236.0;
  const rightTotal = 230.3;
  const winPct = 58;

  return (
    <div className="fs-shell">
      <header className="fs-topbar">
        <div className="fs-topbar-inner">
          <a href="/" className="fs-brand" aria-label="Fantasy Fitness Home">
            <img src="/icon.svg" alt="" width={32} height={32} className="fs-brand-icon" />
            <span className="fs-brand-text">
              <span className="fs-brand-title">FANTASY FITNESS</span>
              <span className="fs-brand-sub">OFFICIAL LEAGUE CENTER</span>
            </span>
          </a>

          <nav className="fs-nav" aria-label="Primary">
            <a href="#format" className="fs-nav-link">
              Format
            </a>
            <a href="#watches" className="fs-nav-link">
              Watches
            </a>
            <a href="#scoring" className="fs-nav-link">
              Scoring
            </a>
            <a href={PRIVACY_URL} className="fs-nav-link">
              Privacy
            </a>
            <a href={APP_URL} className="fs-nav-cta">
              Open App
            </a>
          </nav>
        </div>
      </header>

      <main className="fs-main">
        <section className="fs-hero" aria-labelledby="hero-heading">
          <div className="fs-hero-copy">
            <p className="fs-kicker">WEEKLY HEAD-TO-HEAD WEARABLE LEAGUES</p>
            <h1 id="hero-heading" className="fs-hero-title">
              Real Workouts. Official Fantasy Matchups.
            </h1>
            <p className="fs-hero-lead">
              Turn your private friend group into a 16-week head-to-head fitness season. Sync Apple
              Watch, Garmin, or Pixel Watch automatically, draft a weekly Ally Flex pick, and track
              every matchup in a crisp broadcast box score — with zero public leaderboards or raw
              biometric leaks.
            </p>
            <div className="fs-hero-actions">
              <a href={START_LEAGUE_URL} className="fs-btn fs-btn-primary">
                Start a League
                <ArrowRight size={16} aria-hidden="true" />
              </a>
              <a href={DEMO_URL} className="fs-btn fs-btn-secondary">
                Try Live Demo
              </a>
            </div>
            <p className="fs-hero-note">
              Free for private friend groups · No ads · Read-only wearable sync
            </p>
          </div>

          <aside className="fs-module fs-preview" aria-label="Sample Matchup Center preview">
            <div className="fs-module-bar">
              <span className="fs-module-title tabular">WEEK 6 · OCT 12–18</span>
              <span className="fs-stamp-group">
                <span className="fs-stamp fs-stamp-live">LIVE</span>
                <span className="fs-stamp fs-stamp-rules">ALL-AROUND</span>
              </span>
            </div>

            <div className="fs-matchup-banner">
              <div className="fs-team fs-team-left">
                <TeamShield userId="frontsite-alex" displayName="Alex Lin" size="md" />
                <div className="fs-team-meta">
                  <span className="fs-team-name">Alex Lin</span>
                  <span className="fs-team-rec tabular">#2 · 4-1</span>
                </div>
                <span className="fs-score tabular">{leftTotal.toFixed(1)}</span>
              </div>

              <div className="fs-team fs-team-right">
                <span className="fs-score tabular fs-score-muted">{rightTotal.toFixed(1)}</span>
                <div className="fs-team-meta fs-team-meta-right">
                  <span className="fs-team-name">Morgan K.</span>
                  <span className="fs-team-rec tabular">#4 · 3-2</span>
                </div>
                <TeamShield userId="frontsite-morgan" displayName="Morgan K" size="md" />
              </div>
            </div>

            <div className="fs-winprob">
              <div className="fs-winprob-labels tabular">
                <span className="fs-winprob-left">WIN PROB {winPct}%</span>
                <span className="fs-diff">+{(leftTotal - rightTotal).toFixed(1)} PTS</span>
                <span className="fs-winprob-right">{100 - winPct}%</span>
              </div>
              <div className="fs-winprob-bar" aria-hidden="true">
                <span className="fs-winprob-fill-left" style={{ width: `${winPct}%` }} />
                <span className="fs-winprob-fill-right" style={{ width: `${100 - winPct}%` }} />
              </div>
            </div>

            <div className="fs-boxscore-head">
              <span>YOUR TEAM</span>
              <span className="fs-right">PTS</span>
              <span className="fs-center">SLOT</span>
              <span>PTS</span>
              <span className="fs-right">OPPONENT</span>
            </div>

            <div className="fs-boxscore-rows">
              {PREVIEW_SLOTS.map((row) => {
                const leftWins = row.leftPts > row.rightPts;
                const rightWins = row.rightPts > row.leftPts;
                return (
                  <div
                    key={row.slot}
                    className={`fs-boxscore-row${row.isFlex ? " fs-boxscore-row-flex" : ""}`}
                  >
                    <div className="fs-cell-detail">
                      <span className="fs-cell-name">{row.label}</span>
                      <span className="fs-cell-sub tabular">{row.leftDetail}</span>
                    </div>
                    <span className={`fs-cell-pts fs-right tabular${leftWins ? " fs-win" : ""}`}>
                      {row.leftPts.toFixed(1)}
                    </span>
                    <span className={`fs-slot-tag${row.isFlex ? " fs-slot-tag-flex" : ""}`}>
                      {row.slot}
                    </span>
                    <span className={`fs-cell-pts tabular${rightWins ? " fs-win" : ""}`}>
                      {row.rightPts.toFixed(1)}
                    </span>
                    <span className="fs-cell-sub fs-right">{row.rightDetail}</span>
                  </div>
                );
              })}
            </div>

            <div className="fs-boxscore-total tabular">
              <span>TOTAL</span>
              <span className="fs-right">{leftTotal.toFixed(1)}</span>
              <span className="fs-center">PROJ</span>
              <span>{rightTotal.toFixed(1)}</span>
              <span className="fs-right">SAMPLE</span>
            </div>
          </aside>
        </section>

        <section id="format" className="fs-format-strip" aria-label="League format overview">
          {SEASON_FORMAT_ITEMS.map((item) => (
            <div key={item.label} className="fs-format-cell">
              <span className="fs-format-label">{item.label}</span>
              <span className="fs-format-value tabular">{item.value}</span>
              <span className="fs-format-note">{item.note}</span>
            </div>
          ))}
        </section>

        <section id="watches" className="fs-module" aria-labelledby="watches-heading">
          <div className="fs-module-bar">
            <h2 id="watches-heading" className="fs-module-title">
              <Watch size={16} aria-hidden="true" />
              UNIVERSAL 3-WATCH SYNC
            </h2>
            <span className="fs-stamp fs-stamp-green">VERIFIED PROVENANCE</span>
          </div>
          <div className="fs-watch-grid">
            {WATCH_CARDS.map((card) => (
              <article key={card.name} className="fs-watch-card">
                <div className="fs-watch-head">
                  <h3 className="fs-watch-name">{card.name}</h3>
                  <span className="fs-stamp fs-stamp-watch">{card.badge}</span>
                </div>
                <p className="fs-watch-platform">{card.platform}</p>
                <p className="fs-watch-summary">{card.summary}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="scoring" className="fs-module" aria-labelledby="scoring-heading">
          <div className="fs-module-bar">
            <h2 id="scoring-heading" className="fs-module-title">
              <Trophy size={16} aria-hidden="true" />
              OFFICIAL 7-SLOT SCORING LINEUP
            </h2>
            <span className="fs-stamp fs-stamp-rules">BALANCED PRESET</span>
          </div>
          <div className="fs-table-wrap">
            <table className="fs-table">
              <thead>
                <tr>
                  <th scope="col">Slot</th>
                  <th scope="col">Category</th>
                  <th scope="col" className="fs-right">
                    Weekly Cap
                  </th>
                  <th scope="col">How It Scores</th>
                </tr>
              </thead>
              <tbody>
                {SCORING_ROWS.map((row) => (
                  <tr key={row.slot} className={row.isFlex ? "fs-row-flex" : undefined}>
                    <td className="fs-td-slot">
                      <span className={`fs-slot-tag${row.isFlex ? " fs-slot-tag-flex" : ""}`}>
                        {row.slot}
                      </span>
                    </td>
                    <td className="fs-td-strong fs-td-cat">{row.category}</td>
                    <td className="fs-right tabular fs-td-strong fs-td-cap">{row.cap}</td>
                    <td className="fs-td-rule">{row.rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="fs-module fs-privacy-band" aria-labelledby="privacy-heading">
          <div className="fs-privacy-copy">
            <h2 id="privacy-heading" className="fs-privacy-title">
              <ShieldCheck size={18} aria-hidden="true" />
              Private Health Data by Design
            </h2>
            <p className="fs-privacy-text">
              Opponents never see your raw steps, sleep hours, or heart-rate samples — only weekly
              category totals inside your private league. We never request write access to your
              watch, never sell data, and include 1-click permanent account deletion.
            </p>
          </div>
          <div className="fs-privacy-actions">
            <a href={PRIVACY_URL} className="fs-btn fs-btn-secondary">
              Read Privacy Policy
            </a>
            <a href={START_LEAGUE_URL} className="fs-btn fs-btn-primary">
              Start a League
            </a>
          </div>
        </section>
      </main>

      <footer className="fs-footer">
        <div className="fs-footer-inner">
          <div className="fs-footer-brand">
            <span className="fs-footer-wordmark">FANTASY FITNESS</span>
            <span className="fs-footer-meta">
              fantasyfitness.club · Weekly Wearable Fantasy Leagues
            </span>
          </div>
          <div className="fs-footer-links">
            <a href={APP_URL} className="fs-footer-link">
              Open App
            </a>
            <a href={DEMO_URL} className="fs-footer-link">
              Try Live Demo
            </a>
            <a href={PRIVACY_URL} className="fs-footer-link">
              Privacy Policy
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
