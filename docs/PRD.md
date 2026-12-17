# Fantasy Fitness — Product Requirements Document (PRD)

> **Status:** Draft template — ready to be filled out in Part 2.

## 1. Vision

A fantasy sports league application where players draft teams or compete in weekly head-to-head matchups scored by real-world workouts.

## 2. Target Users

*TBD in Part 2.*

- **League Commissioners:** Configure league rules, scoring weights, roster formats, schedules, and playoff brackets.
- **League Players / Managers:** Join leagues, complete drafts/lineup locks, log or sync real workouts, and track live weekly matchups.

## 3. Core League & Matchup Loop

*TBD in Part 2.*

1. League creation & invite flow
2. Scoring ruleset configuration
3. Weekly matchup window & roster/activity lock rules
4. Workout ingestion -> deterministic fantasy point calculation -> live scoreboard & standings
5. Season standings & playoffs

## 4. Workout Data Sources

*TBD in Part 2.*

- Candidate sources: Manual workout entry, Strava, Apple HealthKit / Google Health Connect, Garmin, Whoop, Fitbit.
- Normalization & anti-duplication strategy (`(provider, externalWorkoutId)`).

## 5. v1 Scope vs Non-Goals

### v1 In Scope
*TBD in Part 2.*

### v1 Non-Goals
*TBD in Part 2.*

## 6. Open Questions

- Target platform for v1 (web-first PWA vs mobile-first)?
- Which workout data sources are required at launch vs Phase 2?
- Roster structure (individual competition vs drafting teammates/exercises/categories)?
- Exact scoring curve, caps, streaks, and tiebreaker rules?
