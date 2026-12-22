# Fantasy Fitness — Product Requirements Document (PRD)

- **Status:** `Accepted (v1 MVP)`
- **Inspiration:** ESPN Fantasy Football (head-to-head weekly matchups, live scoreboard & projections, standings, playoff brackets, weekly start/sit & waiver-style excitement)

## 1. Vision

A private-league fitness fantasy sports app where friends compete in weekly head-to-head matchups scored automatically from everyday wearable metrics across **Apple Watch**, **Garmin**, **Pixel Watch**, and **WHOOP** (synced via **Apple Health** on iOS and **Health Connect** on Android), combining personal consistency with a weekly "Ally Flex" pick that turns friends across the league into teammates you actively motivate.

## 2. Target Users & Private Access

- **League Commissioners:** Set up private invite-only leagues (4–12 players) in the mobile app, set season start/end dates (default **16 weeks**: 13 regular season + 3 playoff weeks), customize scoring weights/caps (versioned per week), manage revocable invite links, and toggle optional IR passes or League Median ghost matchups.
- **League Managers / Players:** Download the mobile app from the frontsite, sign in, connect one of the four supported watches via Apple Health (iOS) or Health Connect (Android), sync and check their data anytime with **Sync Now** (Settings → Watch and data), set their **Weekly Ally Flex Pick** before lock in the mobile app, and track live Mon–Sun ESPN-style matchups and standings on either mobile or the read-only **Web Scoreboard**.

## 3. Core League & Gameplay Loop

1. **Private Leagues Only:** Every league is invite-only; health and sleep metrics are visible only to members of the same private league (and never public).
2. **Season & Weekly Windows:** Seasons span configurable start/end dates broken into weekly Mon–Sun periods anchored to the league's IANA timezone (`16` weeks default: `13` regular + `3` playoff weeks).
   - **Odd Player Counts:** Auto-insert a **"League Median" ghost opponent** so nobody gets stuck with a dead bye week.
   - **Stat Correction Window:** Matchups remain provisionally open for a **24–36h post-week grace period** (like ESPN Thursday stat corrections) to absorb late watch syncs before finalizing W/L records.
   - **Engagement Until Week 16:** Consolation / Toilet Bowl bracket and weekly high-score trophies keep eliminated managers engaged.
3. **Team Composition — Own Metrics + Weekly "Ally Flex" Pick:**
   - Your core roster is **all of your own universal watch metrics**.
   - **Weekly Ally Flex Slot:** Before the weekly lock deadline, pick **1 specific metric category** (`steps`, `sleep`, `zone2Minutes`, or `activeMinutes`) belonging to **1 other member in your league** to count toward your weekly score.
   - **Strict Anti-Manipulation Rule:** You **cannot** pick yourself AND you **cannot** pick your current week's head-to-head opponent (preventing win-trading or reverse incentives). Gracefully disabled in 2-player leagues; non-exclusive in v1 so multiple managers can cheer on the same ally without complex waiver priority.

## 4. Universal Scoring & Cross-Watch Fairness (v1 Defaults)

All scoring uses only metrics that every supported watch (Apple Watch, Garmin, Pixel Watch, WHOOP) writes to Apple Health or Health Connect, capped for safety and fairness across running, lifting, walking, and sleep styles, targeting an ESPN PPR-like **~110–155 pts/week**:

| Metric | Default Formula & Anti-Gaming Design | Max Points |
| :--- | :--- | :--- |
| **Daily Steps** | `1 pt / 1,000` steps up to `10k`, then `0.5 pt / 1,000` up to `16k` daily cap | `13 pts/day` (`91/wk`) |
| **Daily Sleep** | Sweet-spot bell curve: `<5h` (`<300 min`) = `0 pts`, `5h–<7h` (`300–419 min`) = `2 pts`, `7h–9h` (`420–540 min`) = `5 pts`, `>9h` (`>540 min`) = `3 pts` | `5 pts/day` (`35/wk`) |
| **Weekly Zone 2 Minutes** | `0.15 pt / min` up to `180 min/wk` cap; heart rate in the Zone 2 band (default `114–138 bpm`) **during recorded workouts only** | `27 pts/wk` |
| **Daily Active Mins & Workouts** | `0.25 pt / min` of **recorded workout time** (`60 min` cap = `15 pts/day`) + `+3 pts` workout bonus (`>= 20 min` session) | `18 pts/day` (`126/wk`) |
| **Weekly Consistency Streak** | `+5 pts` for achieving `>= 5` active days (`>= 20 active min` or `>= 6k steps`) in the week | `5 pts/wk` |
| **Weekly Cardio Trend** | `+4 pts` when average Resting HR holds/improves vs. 28-day personal baseline | `4 pts/wk` |
| **Weekly Ally Flex Pick** | Adds the selected non-opponent teammate's raw category points (`1.0×`) for that week | Category-dependent |
| **IR / Recovery Pass *(Optional)*** | `1–2` commissioner-allowed passes/season granting `70%` of trailing 4-week avg during illness/injury | Trailing 70% |

**Cross-watch rules (why some data is not scored):**

- **Active minutes** are the minutes of workouts the watch recorded, not Apple's Exercise ring. Only Apple Watch writes Exercise minutes, and the Android plugin cannot read them.
- **Zone 2** counts only during recorded workouts. Every watch records dense heart rate in a workout, but all-day heart rate density varies by brand (Apple Watch every few minutes, Garmin about every 2 minutes, others less), so all-day Zone 2 would favor some watches.
- **VO2 Max** is not read or scored: too few watches write it to Apple Health or Health Connect.
- Overlapping workouts from the same source (for example Garmin rewriting a workout under a new ID) count once.
- The app requests read-only access to five types: steps, sleep, workouts, heart rate, and resting heart rate.

## 5. Platform, Four-Watch Health Hub & Web Scoreboard Flow

- **Frontsite (`fantasyfitness.club` / `apps/marketing`):** Guides new players to download the iOS or Android mobile app (via runtime `/app-config.js` App Store / Google Play links with a zero-404 beta fallback when unset), preserves invite code handoff (`?join=<code>`), and links existing members to **Open Web Scoreboard**.
- **Mobile App (`apps/mobile`, Capacitor 8):** Full read/write experience — Sign in, 2x2 four-watch onboarding (**Apple Watch**, **Garmin**, **Pixel Watch**, **WHOOP**) via **Apple Health** (iOS) or **Health Connect** (Android), automatic syncs (on every app open, throttled to 15 minutes, plus background sync via HealthKit background delivery on iOS and WorkManager on Android) + anytime **Check Data Pull**, create/join leagues, Ally Flex picks, IR Pass, Locker Room chat, Commissioner tools, and live viewing.
- **Web Scoreboard (`app.fantasyfitness.club`, read-only viewer):** Lets existing players view live Matchups, Standings, their last 7 days of watch totals with a server **Refresh**, read-only Locker Room chat, roster/rules history, `Privacy & Data Control` (`DELETE /api/me/data`), and Sign Out. Unverified or 0-league web users see a `Finish Setup in the Mobile App` handoff screen.

## 6. v1 Non-Goals

- Multi-person friend drafting, trades, or waiver-wire bidding
- Direct Fitbit or Strava OAuth connectors, CSV/file imports, webhooks, or manual activity logging (`ADR-0005`)
- Enterprise-gated APIs (Garmin Health partner approval) or social media / chat media uploads
