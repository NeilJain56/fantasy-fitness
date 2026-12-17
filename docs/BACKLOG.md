# Fantasy Fitness — Idea & Vertical Slice Backlog

Drop new ideas here (or open a GitHub issue with the **Product Idea** template) and promote them through `Idea-to-PR` one slice at a time.

## In Progress / Shipped

- [x] **Slice 0: Self-Sustaining AI Repo & Quality Pipeline**
  - Strict TypeScript, Biome lint/format, Vitest + V8 coverage thresholds, `fast-check` property testing, automated architecture checker (`npm run arch:check`), GitHub Actions CI, Dependabot, `AGENTS.md`, `.agents/skills/`, `.agents/hooks.json`, and living `docs/`.

## Now (Next Recommended Slice)

- [ ] **Slice 1: Pure Fantasy Scoring, 1v1 Schedule & Playoff Engine**
  - Implement daily/weekly scoring calculator (steps, sleep score, active minutes, workouts, recovery, consistency bonus), fair round-robin 1v1 schedule generator (2–16 players + BYE handling), standings calculator with tiebreakers, and playoff bracket progression.

## Next

- [ ] **Slice 2: Wearable Normalization Adapters & Apple Watch Shortcut Parser**
  - Build normalized parsers/adapters for Apple Watch (Shortcuts/HealthKit JSON), Whoop, Garmin, Fitbit, and Oura, plus deterministic simulator payloads for testing full seasons.

- [ ] **Slice 3: Google Cloud Backend, Firebase Auth & Audited Firestore Rules**
  - Provision Starter Tier project, Firebase Auth (Google Sign-In), named Firestore Enterprise database, `firebase-blueprint.json`, audited `firestore.rules`, and Node/Express API.

- [ ] **Slice 4: Web App UI & Live Cloud Run Deployment**
  - Matchup Center, Standings & Playoff Cutoff view, League & Watch Connection hub, deployed live on Cloud Run.

## Later / Raw Ideas

- [ ] **Native iOS / Android Companion (HealthKit + Health Connect)** for automatic background Apple Watch syncing.
- [ ] **Custom Commissioner Scoring Rules** (weight steps vs sleep vs strain per league).
- [ ] **Weekly Trash Talk / Matchup Recaps & Streaks** (automated weekly league digest).
- [ ] **Fair Cross-Wearable Calibration** (normalize scoring parity when comparing recovery-first bands like Whoop/Oura vs step-first watches).
