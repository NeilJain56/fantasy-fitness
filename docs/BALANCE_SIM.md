# Season Balance Simulation (cross-watch)

Source: `packages/scoring-engine/src/season-simulation.test.ts`, run on branch `claude/cross-watch-all-weeks` with the default (`balanced`) ruleset. The run is deterministic. Reproduce the tables with:

```bash
SIM_REPORT=1 npx vitest run packages/scoring-engine/src/season-simulation.test.ts
```

No scoring rules were changed. The recommendations at the end are for you to decide.

## How the simulation works

- **One person, many watches.** Each simulated person has one "true" set of days: steps walked, sleep, planned workouts (run, ride, strength, HIIT, elliptical), unplanned walks and resting HR, plus 28 days before the season for the resting-HR baseline. A *watch lens* then turns that truth into what the watch actually writes to Apple Health or Health Connect. So any difference between watches comes from the lens, not from the person.
- **Watch lenses** (the modelling assumptions):

  | Watch | Store | Steps reaching the store | Unplanned walk logged as a workout | Other quirks the engine must ignore |
  | --- | --- | --- | --- | --- |
  | Apple Watch | Apple Health | 100% | 50% (auto-detect prompt, must be accepted) | Exercise-ring `activeMinutes`, all-day Zone 2 (+20 min/day) |
  | Garmin | Health Connect | 100% | 0% (Move IQ events never become activities) | 15% of workouts rewritten under a new `externalId`, all-day Zone 2 (+15) |
  | WHOOP | Apple Health | 70% (band counts no steps, only the phone does) | 80% (auto-detected activities) | all-day Zone 2 (+10) |
  | Pixel Watch | Health Connect | 100% | 90% (Fitbit auto exercise recognition) | all-day Zone 2 (+5) |

  Every watch records dense heart rate during a workout, so in-workout Zone 2 is the same on every brand. Wear time (for example, charging overnight) and sensor accuracy are treated as equal on every watch.
- **Activity levels:**
  - Low: about 5k steps, 6.4 h sleep, 1.4 workouts a week of about 30 min.
  - Typical: about 8.5k steps, 7.1 h sleep, 3.5 workouts a week of about 42 min, an unplanned 22-minute walk on 45% of days.
  - High: about 12k steps, 7.6 h sleep, 6 workouts a week of about 55 min, sometimes two a day.
- **Balance study:** 6 people per level × 13 regular-season weeks = 78 person-weeks for each watch.
- **League seasons:** a 5-player league (exercises the League Median ghost) and a 6-player league. Each plays 16 weeks: 13 regular and 3 playoff.
  - The real schedule, Ally Flex, IR pass, stat correction, standings and playoff functions drive every week.
  - Ally Flex picks are explicit on odd weeks (the best category from last week) and auto-roll over on even weeks.
  - In week 5 one player uses a tampered pick that names their own opponent.
  - Each week one player's Sunday syncs late, during the stat-correction window.
  - Each league has one player who is sick for a week and uses an IR pass.

## Invariants (all pass)

| Invariant | 5-player | 6-player |
| --- | --- | --- |
| Every week is `correcting` (no final winner) after the window and `final` after the stat-correction window | ✅ 16/16 | ✅ 16/16 |
| Late-synced Sunday data is in the final score (all 7 days resolved, score higher than provisional) | ✅ | ✅ |
| No player is ever matched with themselves; everyone plays exactly once per regular week; one League Median game per week when the league is odd | ✅ | ✅ |
| No workout counted twice: every day's Active minutes equal the de-duplicated recorded minutes, and Zone 2 equals in-workout Zone 2 only. Garmin scores the same with or without rewrites. Apple's Exercise ring and all-day Zone 2 are ignored | ✅ | ✅ |
| Standings: W+L+T = 13 for every player; total W+L = 2 × head-to-head games + League Median games | ✅ | ✅ |
| Bracket resolves to exactly one champion from the top four seeds | ✅ gus-garmin | ✅ amy-apple |
| Ally Flex never scores yourself or your current opponent; the tampered pick is rejected with 0 pts; auto-rollover moves off a target that became this week's opponent (10 and 11 times a season) | ✅ | ✅ |
| IR floor = 70% of the trailing 4-week own average and applies when it beats live points | ✅ | ✅ |
| Weekly own score never exceeds the 288-point rulebook maximum | ✅ | ✅ |
| Same steps, sleep and workouts on every watch give identical scores (WHOOP steps and walk auto-detection made equal) | ✅ | — |
| Low < typical < high on every watch | ✅ | — |

No invariant failed. The scoring engine itself treats every watch the same.

## Weekly points per watch (realistic delivery)

Target from `docs/PRD.md` section 4: **~110–155 pts/week**. The values are own points per week, without Ally Flex or IR.

| Level | Watch | Mean | P10 | P90 | Weeks in 110–155 | Steps | Sleep | Zone 2 | Active + Workout | Consistency | Cardio |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| low | apple | 82.3 | 59.3 | 107.2 | 9% | 34.9 | 17.6 | 3.5 | 23.2 | 1.0 | 2.1 |
| low | garmin | 72.0 | 53.3 | 93.8 | 0% | 34.9 | 17.6 | 2.3 | 14.6 | 0.5 | 2.1 |
| low | whoop | 76.8 | 52.7 | 104.1 | 4% | 24.5 | 17.6 | 4.1 | 28.3 | 0.2 | 2.1 |
| low | pixel | 90.4 | 66.1 | 120.2 | 21% | 34.9 | 17.6 | 4.3 | 29.9 | 1.4 | 2.1 |
| typical | apple | 157.6 | 128.6 | 184.6 | 36% | 58.7 | 26.1 | 9.9 | 55.5 | 5.0 | 2.5 |
| typical | garmin | 148.3 | 119.6 | 177.5 | 56% | 58.7 | 26.1 | 8.5 | 47.5 | 5.0 | 2.5 |
| typical | whoop | 149.3 | 115.0 | 174.9 | 53% | 41.7 | 26.1 | 11.2 | 63.5 | 4.3 | 2.5 |
| typical | pixel | 169.6 | 135.1 | 193.0 | 23% | 58.7 | 26.1 | 11.6 | 65.8 | 5.0 | 2.5 |
| high | apple | 242.7 | 219.3 | 263.8 | 0% | 76.3 | 32.2 | 22.5 | 103.9 | 5.0 | 2.8 |
| high | garmin | 236.9 | 211.5 | 261.8 | 0% | 76.3 | 32.2 | 21.3 | 99.4 | 5.0 | 2.8 |
| high | whoop | 228.1 | 204.6 | 248.7 | 0% | 58.8 | 32.2 | 23.3 | 106.1 | 5.0 | 2.8 |
| high | pixel | 246.6 | 222.3 | 267.0 | 0% | 76.3 | 32.2 | 23.5 | 106.9 | 5.0 | 2.8 |

### Sensitivity: unplanned walks

With **no unplanned walks logged on any watch** (everyone starts workouts by hand), Apple, Garmin and Pixel are identical. Only WHOOP differs, because of its phone-only steps:

| Level | Apple / Garmin / Pixel | WHOOP | WHOOP gap |
| --- | ---: | ---: | ---: |
| low | 72.0 | 61.1 | −10.9 (−15%) |
| typical | 148.3 | 129.9 | −18.4 (−12%) |
| high | 236.9 | 219.4 | −17.5 (−7%) |

With **every unplanned walk logged on every watch**, typical rises to 172.0 (WHOOP 154.5), and only 18% of typical weeks stay in the target band.

## League results

| 5-player | Watch | Level | W-L-T | Avg own pts/wk |
| --- | --- | --- | --- | ---: |
| 1. gus-garmin | garmin | high | 13-0-0 | 233.2 |
| 2. ava-apple | apple | typical | 10-3-0 | 169.4 |
| 3. gia-garmin | garmin | typical | 8-5-0 | 158.4 |
| 4. wes-whoop | whoop | typical | 4-9-0 | 136.2 |
| 5. pia-pixel | pixel | low | 3-10-0 | 95.4 |

| 6-player | Watch | Level | W-L-T | Avg own pts/wk |
| --- | --- | --- | --- | ---: |
| 1. amy-apple | apple | high | 13-0-0 | 253.5 |
| 2. wyn-whoop | whoop | high | 11-2-0 | 233.5 |
| 3. pat-pixel | pixel | typical | 7-6-0 | 169.5 |
| 4. gil-garmin | garmin | typical | 3-10-0 | 144.8 |
| 5. pam-pixel | pixel | low | 3-10-0 | 87.5 |
| 6. abe-apple | apple | low | 2-11-0 | 85.4 |

- **Champions:**
  - 5-player: gus-garmin, the top seed, beat ava-apple in week 15.
  - 6-player: amy-apple, the top seed, beat wyn-whoop in week 15.
- **Week 16 had no games in either league.** See finding 6.
- **Ally Flex:**
  - 5-player: 70 valid picks averaging **73.2 pts**.
  - 6-player: 85 valid picks averaging **88.7 pts**.
- **Median regular-season margin:** 60.1 pts (5-player) and 84.5 pts (6-player).
- **Stat corrections:** a late Sunday sync flipped 1 result per season in each league.
- **IR:**
  - wes-whoop (week 7): own 46.5 + Ally Flex 63.3 = 109.8, above the floor of 103.4.
  - gil-garmin (week 10): own 52.8 + Ally Flex 117.0 = 169.8, far above the floor of 109.6.
  - In both cases Ally Flex alone made the IR pass unnecessary.

## Findings

1. **The engine is fair across watches. Watch differences come only from what each watch delivers.**
   - With the same recorded data, all four watches score to the cent.
   - Garmin rewrites, Apple's Exercise ring and all-day Zone 2 values never leak into the score.
2. **Walk auto-detection is the largest structural advantage.** Active minutes come only from recorded workouts, so watches that log unplanned walks without being asked earn more for the same day.
   - For a typical player, Pixel (169.6) beats Garmin (148.3) by **+21 pts/week (+14%)**, and Apple (157.6) sits between them.
   - For a low-activity player the gap is +18 pts (+26%), which is large enough to decide close matchups.
   - **Pixel Watch is structurally advantaged and Garmin is structurally disadvantaged** under these lens assumptions.
3. **WHOOP is structurally disadvantaged on steps.**
   - Phone-only steps cost about **17 pts/week**: 41.7 vs 58.7 for a typical player.
   - They also cost Consistency days: a low-activity WHOOP player earns the +5 bonus in 4% of weeks, against 20% on Apple.
   - In the realistic run, WHOOP's auto-detected walks happen to offset the steps loss (149.3 vs Garmin 148.3). That is luck of two opposite biases, not fairness. With equal walk handling, WHOOP trails by 12%.
4. **Two categories dominate.**
   - Steps and Active + Workout make up **69–75%** of every profile's points: typical Apple scores 58.7 + 55.5 of 157.6.
   - Active + Workout alone grows from 15 pts/week (low) to about 100 pts/week (high). It is the main reason high players score 3× low players.
   - Zone 2 is minor: 8–12 pts for a typical player against a 27-point cap, because only workout HR counts.
   - Cardio Trend works out to a coin flip worth about 2.5 of 4 pts, driven by day-to-day resting-HR noise rather than real fitness change.
5. **The target range fits only a typical player, and only about half the time.**
   - Typical players average **148–170 pts/week**, at or just above the top of the 110–155 band. Only 23–56% of their weeks land inside it.
   - Low players average 72–90, below the band. High players average 228–247, far above it.
   - So a typical player can realistically reach the target, and an active one blows through it. The spread makes outcomes predictable: both high-activity players went 13-0, and median margins of 60–85 pts are rarely overturned in a week.
6. **Small leagues lose their third playoff week.** PRD section 1 promises "13 regular season + 3 playoff weeks" with a Toilet Bowl that keeps eliminated managers playing.
   - Leagues under 8 players get a 4-team bracket, so the championship ends in **week 15 and week 16 has no games at all**.
   - In the 5-player league, seed 5 has no game for the whole playoff stretch.
   - In the 6-player league, seeds 5 and 6 play one consolation game in week 14 and then sit idle.
7. **Ally Flex rivals a whole player's score.**
   - A greedy pick (usually the strongest teammate's Active + Workout) averages 73–89 pts, about half of a typical player's own score and more than any one category they earn.
   - It shrinks the gap between activity levels, which is good for close games, but it also makes the IR pass nearly meaningless, as the two sick weeks above show.
8. **The PRD and the code disagree on long sleep.** PRD section 4 says `>9h = 3 pts`, but `DEFAULT_SCORING_RULESET.sleepOverMaxPoints` is `5`. The simulation used the code (5).

## Recommended rule changes (for you to decide)

| # | Issue | Option | Expected effect (from the sensitivity runs) |
| --- | --- | --- | --- |
| A | Walk auto-detection (Pixel/WHOOP/Apple over Garmin) | Don't count `walking`-type workouts toward Active minutes; steps already pay for walking. Or count them at half rate. | Brings Apple, Garmin and Pixel to the same score (typical 148.3 each); the remaining spread is WHOOP steps only |
| B | WHOOP phone-only steps | Let the Consistency day count on steps **or** recorded workout minutes at a lower bar, and/or lower the step tiers (for example 1 pt/1k to 8k). Tell WHOOP users at onboarding that steps come from their phone. | Narrows the 12% WHOOP gap; a step-rate cut also narrows the low-to-high spread |
| C | Points above target / large spread | Lower `activeDailyCapMinutes` from 60 to 45, or the active rate from 0.25 to 0.2. Or update the PRD target to match a typical player (about 130–170). | Typical lands in the band more often; high players lose roughly 15–25 pts/week |
| D | Ally Flex size | Score Ally Flex at 0.5×, or cap it (for example 30 pts) | Ally Flex drops to about 35–45 pts; own activity decides more games; IR passes matter again |
| E | Cardio Trend is noise | Require resting HR to drop by ≥1 bpm below baseline, or fold it into Consistency | Removes a 4-point coin flip |
| F | Week 16 idle in leagues under 8 | Use a 3-week format for 4–7 players: a two-week championship, or week 16 final plus 3rd-place game, and give odd seeds a League Median Toilet Bowl game | Every manager plays through week 16, as PRD section 1 promises |
| G | Sleep >9h mismatch | Set `sleepOverMaxPoints` to 3 to match the PRD, or correct the PRD to 5 | Docs and scoring agree |

## Limits of this simulation

- The lens numbers (walk capture rates, the 70% WHOOP step share) are modelling assumptions, not measured data. Measuring real auto-detection rates per brand would firm up findings 2 and 3.
- Sleep detection accuracy, wear time, and differences in the Zone 2 band between watches were not modelled. Every watch was given the same in-workout heart rate.
- Ally Flex picks are greedy. Real players will pick worse, so finding 7 is an upper bound.
- Only the default `balanced` preset was simulated.
