# Fantasy Fitness — Product Requirements Document (PRD)

- **Status:** `Accepted (v1 MVP)`
- **Inspiration:** ESPN Fantasy Football (head-to-head weekly matchups, live scoreboard & projections, standings, playoff brackets, weekly start/sit & waiver-style excitement)

## 1. Vision

A private-league fitness fantasy sports app where friends compete in weekly head-to-head matchups scored automatically from everyday wearable metrics (Apple Watch first via Beta Shortcut sync, plus cross-watch metrics), combining personal consistency with a weekly "Ally Flex" pick that turns friends across the league into teammates you actively motivate.

## 2. Target Users & Private Access

- **League Commissioners:** Create private invite-only leagues (4–12 players), set season start/end dates (default **16 weeks**: 13 regular season + 3 playoff weeks), customize scoring weights/caps (versioned per week), manage revocable invite links, and toggle optional IR passes or League Median ghost matchups.
- **League Managers / Players:** Sign in with Google, join via private invite link/code, connect their Apple Watch (via guided 1-tap iPhone Shortcuts webhook beta) or fallback sync, set their **Weekly Ally Flex Pick** before lock, and track live Mon–Sun ESPN-style matchups and standings.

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

All scoring uses universal watch metrics capped for safety and fairness across running, lifting, walking, and sleep styles, targeting an ESPN PPR-like **~110–155 pts/week**:

| Metric | Default Formula & Anti-Gaming Design | Max Points |
| :--- | :--- | :--- |
| **Daily Steps** | `1 pt / 1,000` steps up to `10k`, then `0.5 pt / 1,000` up to `16k` daily cap | `13 pts/day` (`91/wk`) |
| **Daily Sleep** | Sweet-spot bell curve: `<5h` (`<300 min`) = `0 pts`, `5h–<7h` (`300–419 min`) = `2 pts`, `7h–9h` (`420–540 min`) = `5 pts`, `>9h` (`>540 min`) = `3 pts` | `5 pts/day` (`35/wk`) |
| **Weekly Zone 2 Minutes** | `0.15 pt / min` up to `180 min/wk` cap (heart-rate relative aerobic effort) | `27 pts/wk` |
| **Daily Active Mins & Workouts** | `0.25 pt / min` (`60 min` cap = `15 pts/day`) + `+3 pts` workout bonus (`>= 20 min` session) | `18 pts/day` (`126/wk`) |
| **Weekly Consistency Streak** | `+5 pts` for achieving `>= 5` active days (`>= 20 active min` or `>= 6k steps`) in the week | `5 pts/wk` |
| **Weekly Cardio Trend** | `+4 pts` when VO2 Max or Resting HR holds/improves vs. 28-day personal baseline *(optional when watch reports it)* | `4 pts/wk` |
| **Weekly Ally Flex Pick** | Adds the selected non-opponent teammate's raw category points (`1.0×`) for that week | Category-dependent |
| **IR / Recovery Pass *(Optional)*** | `1–2` commissioner-allowed passes/season granting `70%` of trailing 4-week avg during illness/injury | Trailing 70% |

## 5. Platform & Apple Watch Beta Sync

- **v1 Platform:** Mobile-first Web App (PWA) deployed on Google Cloud Run with Firebase Auth (Google Sign-In) and Firestore Enterprise.
- **Apple Watch Beta Data-Out:** Because Apple HealthKit is an on-device mobile SDK inaccessible to browsers, v1 ships a **1-tap iPhone Apple Shortcuts HTTP Webhook** with a guided in-app setup and revocable personal ingest token—sending real Apple Watch HealthKit metrics directly from the user's iPhone into the server API, paired with badged Manual Entry and a Deterministic Demo Watch Simulator.
- **Future Phases:** Self-serve Fitbit / Strava OAuth connectors (`v1.1`) and a native Expo iOS/Android companion (`v2`) feeding the exact same normalized ingestion API.

## 6. v1 Non-Goals

- Multi-person friend drafting, trades, or waiver-wire bidding
- Native iOS/Android App Store releases before web gameplay & Apple Shortcuts beta are validated
- Enterprise-gated APIs (Garmin Health partner approval) or social media / chat media uploads
