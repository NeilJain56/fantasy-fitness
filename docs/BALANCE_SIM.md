# Season Balance Simulation (cross-watch)

Source: `packages/scoring-engine/src/season-simulation.test.ts`, run with the default ruleset. The run is deterministic. Reproduce the tables with:

```bash
SIM_REPORT=1 npx vitest run packages/scoring-engine/src/season-simulation.test.ts
```

This is the second run. The first run's findings led to seven rule changes (A–G), listed at the end; every table here uses the new rules.

## How the simulation works

- **One person, many watches.** Each simulated person has one "true" set of days: steps walked, sleep, planned workouts (run, ride, strength, HIIT, elliptical), unplanned walks and resting HR, plus 28 days before the season for the resting-HR baseline. A *watch lens* then turns that truth into what the watch actually writes to Apple Health or Health Connect. So any difference between watches comes from the lens, not from the person.
- **Watch lenses** (the modelling assumptions):

  | Watch | Store | Steps reaching the store | Unplanned walk logged as a workout | Other quirks the engine must ignore |
  | --- | --- | --- | --- | --- |
  | Apple Watch | Apple Health | 100% | 50% (auto-detect prompt, must be accepted) | Exercise-ring `activeMinutes`, all-day Zone 2 (+20 min/day) |
  | Garmin | Health Connect | 100% | 0% (Move IQ events never become activities) | 15% of workouts rewritten under a new `externalId`, all-day Zone 2 (+15) |
  | WHOOP | Apple Health | 100% (WHOOP has counted steps since 2025 and writes them to Apple Health when Steps sharing is on) | 80% (auto-detected activities) | all-day Zone 2 (+10) |
  | Pixel Watch | Health Connect | 100% | 90% (Fitbit auto exercise recognition) | all-day Zone 2 (+5) |

  Every watch records dense heart rate during a workout, so in-workout Zone 2 is the same on every brand. Wear time (for example, charging overnight) and sensor accuracy are treated as equal on every watch. WHOOP on Android is covered separately under "Steps from the phone only".
- **Activity levels:**
  - Low: about 5k steps, 6.4 h sleep, 1.4 workouts a week of about 30 min.
  - Typical: about 8.5k steps, 7.1 h sleep, 3.5 workouts a week of about 42 min, an unplanned 22-minute walk on 45% of days.
  - High: about 12k steps, 7.6 h sleep, 6 workouts a week of about 55 min, sometimes two a day.
- **Balance study:** 6 people per level × 13 regular-season weeks = 78 person-weeks for each watch.
- **League seasons:** a 5-player league (exercises the League Median ghost) and a 6-player league. Each plays the Long season: 16 weeks, 13 regular and 3 playoff.
  - The real schedule, Ally Flex, IR pass, stat correction, standings and playoff functions drive every week.
  - Ally Flex: the league draws each manager's ally every week. Managers pick a category on odd weeks (their drawn ally's best category from last week) and let it carry over on even weeks.
  - In week 5 one player uses a tampered pick that names their own opponent.
  - Each week one player's Sunday syncs late, during the stat-correction window.
  - Each league has one player who is sick for a week and uses an IR pass.

## Invariants (all pass)

| Invariant | 5-player | 6-player |
| --- | --- | --- |
| Every week is `correcting` (no final winner) after the window and `final` after the stat-correction window | ✅ 16/16 | ✅ 16/16 |
| Late-synced Sunday data is in the final score (all 7 days resolved, score higher than provisional) | ✅ | ✅ |
| No player is ever matched with themselves; everyone plays exactly once per regular week; one League Median game per week when the league is odd | ✅ | ✅ |
| No workout counted twice: every day's Active minutes equal the de-duplicated recorded minutes of non-walking workouts, and Zone 2 equals their in-workout Zone 2 only. Garmin scores the same with or without rewrites. Apple's Exercise ring and all-day Zone 2 are ignored | ✅ | ✅ |
| Standings: W+L+T = 13 for every player; total W+L = 2 × head-to-head games + League Median games | ✅ | ✅ |
| Bracket resolves to exactly one champion from the top four seeds | ✅ gus-garmin | ✅ amy-apple |
| Every manager plays in all three playoff weeks | ✅ | ✅ |
| Ally Flex never scores yourself or your current opponent; the tampered pick is rejected with 0 pts | ✅ | ✅ |
| The drawn ally rotates: everyone gets an ally every week, from at least 3 different teammates, and nobody gets the same one for more than half the season | ✅ | ✅ |
| IR floor = 70% of the trailing 4-week own average and applies when it beats live points | ✅ | ✅ |
| Weekly own score never exceeds the 261.75-point rulebook maximum | ✅ | ✅ |
| Same steps, sleep and workouts on every watch give identical scores | ✅ | — |
| Unplanned walks change no score, whether or not the watch records them | ✅ | — |
| Low < typical < high on every watch | ✅ | — |

No invariant failed.

## Weekly points per watch

Target from `docs/PRD.md` section 4: **~110–155 pts/week**. The values are own points per week, without Ally Flex or IR.

| Level | Watch | Mean | P10 | P90 | Weeks in 110–155 | Steps | Sleep | Zone 2 | Active + Workout | Consistency | Cardio |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| low | all four | 69.6 | 53.0 | 92.2 | 0% | 34.9 | 17.6 | 2.3 | 14.0 | 0.5 | 0.3 |
| typical | all four | 143.1 | 112.8 | 172.2 | 64% | 58.7 | 26.1 | 8.5 | 44.5 | 5.0 | 0.3 |
| high | all four | 219.3 | 197.3 | 237.8 | 0% | 76.3 | 32.1 | 21.3 | 84.0 | 5.0 | 0.6 |

**All four watches now score identically**, to the cent. In the first run, a typical player's mean ranged from 148.3 (Garmin) to 169.6 (Pixel); that 21-point gap came only from whether the watch logged unplanned walks as workouts, and it is gone.

### Steps from the phone only

When steps come only from the phone (about 70% of true steps), as with WHOOP on Android, where WHOOP's steps often never reach Health Connect:

| Level | Mean | Change vs full steps |
| --- | ---: | ---: |
| low | 58.7 | −10.9 (−16%) |
| typical | 124.8 | −18.3 (−13%) |
| high | 201.8 | −17.5 (−8%) |

That is the one remaining watch gap. It depends on the phone and the hub, not the watch, so the app tells WHOOP users on Android that the steps their phone counts are what score.

## League results

| 5-player | Watch | Level | W-L-T | Avg own pts/wk |
| --- | --- | --- | --- | ---: |
| 1. gus-garmin | garmin | high | 13-0-0 | 214.3 |
| 2. gia-garmin | garmin | typical | 8-5-0 | 152.6 |
| 3. ava-apple | apple | typical | 7-6-0 | 152.9 |
| 4. wes-whoop | whoop | typical | 7-6-0 | 132.2 |
| 5. pia-pixel | pixel | low | 0-13-0 | 77.1 |

| 6-player | Watch | Level | W-L-T | Avg own pts/wk |
| --- | --- | --- | --- | ---: |
| 1. amy-apple | apple | high | 13-0-0 | 228.6 |
| 2. wyn-whoop | whoop | high | 11-2-0 | 224.7 |
| 3. gil-garmin | garmin | typical | 7-6-0 | 140.6 |
| 4. pat-pixel | pixel | typical | 6-7-0 | 149.7 |
| 5. abe-apple | apple | low | 2-11-0 | 70.6 |
| 6. pam-pixel | pixel | low | 0-13-0 | 67.8 |

- **Playoffs:** week 14 has both semifinals plus a consolation game; weeks 15–16 are a two-week championship and a two-week third-place game on combined points.
  - 5-player: seed 5 plays the League Median in all three weeks.
  - 6-player: seeds 5 and 6 play each other every week.
  - Champions: gus-garmin (5-player) and amy-apple (6-player), both top seeds.
- **Ally Flex:**
  - 5-player: 79 valid picks averaging **26.4 pts**.
  - 6-player: 95 valid picks averaging **25.1 pts**.
  - That is down from 73–89 pts in the first run: half the multiplier, and the ally is no longer always the strongest teammate.
- **Median regular-season margin:** 57.7 pts (5-player) and 82.0 pts (6-player).
- **Stat corrections:** a late Sunday sync flipped 2 results in the 5-player season and none in the 6-player season.
- **IR passes now matter:**
  - wes-whoop (week 7): own 51.5 + Ally Flex 31.6 = 83.1, so the floor of 99.8 applied.
  - gil-garmin (week 10): own 50.8 + Ally Flex 41.9 = 92.7, so the floor of 105.1 applied.
  - In the first run, Ally Flex alone lifted both sick weeks over the floor.

## Findings

1. **The engine is fair across watches.** With walks scoring only their steps and WHOOP steps arriving on iPhone, all four watches score the same person identically. Garmin rewrites, Apple's Exercise ring and all-day Zone 2 values still never leak into the score.
2. **The only remaining gap is phone-only steps** (WHOOP on Android, or a phone left on the desk): about 18 pts/week for a typical player.
3. **A typical player now fits the target.** The typical mean fell from 148–170 to 143.1, and 64% of typical weeks land in 110–155 (up from 23–56%). Low players (70) still sit below the band and high players (219) far above it.
4. **Steps and Active + Workout still decide most games.** They make up 72% of a typical player's points (58.7 + 44.5 of 143.1). Active + Workout still grows from 14 pts/week (low) to 84 (high), so high-activity players still went 13-0 and median margins of 58–82 pts are rarely overturned in a week.
5. **Cardio Trend almost never pays now.** With the 1 bpm drop required, it averages 0.3–0.6 of 4 pts. The simulated resting HR has no real fitness trend, so this is the intended result: the noise is gone. A player whose resting HR genuinely falls still earns it.
6. **Ally Flex is a supporting slot, not a second player.** At about 25 pts it is roughly a sixth of a typical score, and the weekly draw spreads the strongest teammate around the league.

## Rule changes made after the first run

| # | First-run finding | Change made |
| --- | --- | --- |
| A | Walk auto-detection gave Pixel, WHOOP and Apple up to 21 pts/week over Garmin | Walking-type workouts score only their steps: no Active minutes, Zone 2 or workout bonus |
| B | WHOOP looked step-starved | WHOOP has counted steps since 2025 and writes them to Apple Health; on Android they often don't reach Health Connect. The WHOOP setup tip now says so for each platform |
| C | Points above the target, large spread | Active cap lowered from 60 to 45 min/day (the most per day falls from 18 to 14.25) |
| D | Ally Flex worth 73–89 pts, and the same strongest teammate available to everyone | Ally Flex scores at 0.5×, and the league draws each manager a random ally every week (never yourself or your opponent). Managers pick only the category, which carries over if they miss the lock |
| E | Cardio Trend was a coin flip | Resting HR must drop at least 1 bpm below the 28-day baseline |
| F | Week 16 idle in leagues under 8 players | 4-team brackets use all three playoff weeks: semifinals, then a two-week final and third-place game on combined points, plus weekly consolation games (the odd seed plays the League Median). League creation now offers one league type and two lengths: Long (13 + 3) and Short (6 + 2) |
| G | PRD said >9 h sleep = 3 pts, code said 5 | Code now uses 3 |

## Limits of this simulation

- The lens numbers (walk capture rates, the 70% phone-only step share) are modelling assumptions, not measured data.
- Sleep detection accuracy, wear time, and differences in the Zone 2 band between watches were not modelled. Every watch was given the same in-workout heart rate.
- Ally Flex category choices are greedy (the ally's best category last week). Real players will choose worse, so finding 6 is an upper bound.
- Leagues of 8 or more players (6-team bracket) were not simulated. There, seeds 1 and 2 still get a week-1 bye and the Toilet Bowl still leaves some managers idle.
