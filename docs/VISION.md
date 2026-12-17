# Fantasy Fitness — Product Vision

Fantasy Fitness brings the weekly drama and head-to-head strategy of **fantasy football** to everyday health and movement—using your real-life wearable data instead of drafted athletes.

## Core Concept

- **No Draft — Instant League Setup**: A commissioner creates a league, shares an invite code, everyone connects their watch (or chooses a sync method), and the season kicks off.
- **Multi-Watch Inclusive**: Friends shouldn't have to wear the same hardware. Leagues normalize data across **Apple Watch**, **Whoop**, **Garmin**, **Fitbit**, and **Oura**.
- **Weekly 1v1 Matchups**: Every regular-season week pairs each player against one opponent in a head-to-head matchup. Daily metrics—steps, sleep score, active minutes, workouts, and recovery—accumulate through the week and lock at week's end.
- **Playoff Cutoff & Bracket**: Once the regular season finishes, standings determine who makes the playoff cutoff (e.g., top 2 or top 4), followed by elimination matchups until a league champion is crowned.

## Platform Roadmap

1. **Pure Shared Core (`src/domain` + `src/wearables`)**: Deterministic scoring, schedule generation, standings, playoff brackets, and wearable normalization shared across web, backend, and mobile.
2. **Web App + Cloud Backend**: Fast web experience backed by Google Cloud (Firebase Auth, Firestore, Cloud Run) supporting cloud wearable OAuth (Whoop, Garmin, Fitbit, Oura), manual/simulated sync, and Apple Shortcuts bridge for Apple Watch users.
3. **Native Mobile Companion (Future)**: React Native / Expo app tapping directly into **Apple HealthKit** (and Android Health Connect) for effortless background Apple Watch syncing.
