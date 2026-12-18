import { LEAGUE_MEDIAN_OPPONENT_ID } from "./matchup.js";
import { roundPoints } from "./scoring.js";
import type {
  FinalizedMatchupSummary,
  PlayoffBracketPlan,
  PlayoffSeedMatchup,
  ScheduledMatchup,
  ScheduledWeek,
  StandingsEntry,
} from "./types.js";

const BYE_SENTINEL = "__BYE__";

function assertNonNegativeFiniteScore(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be finite and non-negative, got ${value}.`);
  }
  return value;
}

export interface GenerateScheduleInput {
  memberIds: readonly string[];
  regularSeasonWeeks: number;
  useLeagueMedian?: boolean | undefined;
  seed?: number | undefined;
}

export function generateRegularSeasonSchedule(input: GenerateScheduleInput): ScheduledWeek[] {
  if (!Number.isInteger(input.regularSeasonWeeks) || input.regularSeasonWeeks < 1) {
    throw new RangeError(
      `regularSeasonWeeks must be a positive integer, got ${input.regularSeasonWeeks}.`,
    );
  }
  const rawSeed = input.seed ?? 1;
  if (!Number.isFinite(rawSeed)) {
    throw new RangeError(`seed must be a finite number, got ${rawSeed}.`);
  }

  const uniqueMembers: string[] = [];
  const seen = new Set<string>();
  for (const id of input.memberIds) {
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new RangeError("Member IDs must be non-empty strings.");
    }
    if (id === LEAGUE_MEDIAN_OPPONENT_ID || id === BYE_SENTINEL) {
      throw new RangeError(`Member IDs cannot contain reserved ID "${id}".`);
    }
    if (seen.has(id)) {
      throw new RangeError(`Duplicate member ID in schedule input: "${id}".`);
    }
    seen.add(id);
    uniqueMembers.push(id);
  }

  if (uniqueMembers.length < 2) {
    throw new RangeError("At least 2 unique league members are required to build a schedule.");
  }

  const useLeagueMedian = input.useLeagueMedian ?? true;
  const seed = Math.abs(Math.trunc(rawSeed));

  const offset = seed % uniqueMembers.length;
  const participants = [...uniqueMembers.slice(offset), ...uniqueMembers.slice(0, offset)];

  const isOddCount = participants.length % 2 === 1;
  const byePlaceholder = isOddCount
    ? useLeagueMedian
      ? LEAGUE_MEDIAN_OPPONENT_ID
      : BYE_SENTINEL
    : null;
  if (byePlaceholder !== null) {
    participants.push(byePlaceholder);
  }

  const n = participants.length;
  const half = n / 2;
  const rotating = [...participants];
  const schedule: ScheduledWeek[] = [];

  for (let weekIdx = 0; weekIdx < input.regularSeasonWeeks; weekIdx++) {
    const cycleNumber = Math.floor(weekIdx / (n - 1));
    const roundMatchups: ScheduledMatchup[] = [];

    for (let pairIdx = 0; pairIdx < half; pairIdx++) {
      const first = rotating[pairIdx] as string;
      const second = rotating[n - 1 - pairIdx] as string;

      if (first === BYE_SENTINEL || second === BYE_SENTINEL) {
        continue;
      }

      let homeUserId: string;
      let awayUserId: string;
      if (first === LEAGUE_MEDIAN_OPPONENT_ID) {
        homeUserId = second;
        awayUserId = LEAGUE_MEDIAN_OPPONENT_ID;
      } else if (second === LEAGUE_MEDIAN_OPPONENT_ID) {
        homeUserId = first;
        awayUserId = LEAGUE_MEDIAN_OPPONENT_ID;
      } else {
        const flipPolarity = (weekIdx + pairIdx + cycleNumber) % 2 === 1;
        homeUserId = flipPolarity ? second : first;
        awayUserId = flipPolarity ? first : second;
      }

      roundMatchups.push({
        weekNumber: weekIdx + 1,
        homeUserId,
        awayUserId,
      });
    }

    schedule.push({
      weekNumber: weekIdx + 1,
      matchups: roundMatchups,
    });

    const last = rotating.pop() as string;
    rotating.splice(1, 0, last);
  }

  return schedule;
}

export interface ComputeStandingsInput {
  memberIds: readonly string[];
  completedMatchups: readonly FinalizedMatchupSummary[];
}

interface MutableTeamStats {
  userId: string;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
  results: { weekNumber: number; outcome: "W" | "L" | "T" }[];
}

function formatStreak(results: { weekNumber: number; outcome: "W" | "L" | "T" }[]): string {
  if (results.length === 0) {
    return "--";
  }
  const ordered = [...results].sort((a, b) => a.weekNumber - b.weekNumber);
  const last = ordered[ordered.length - 1];
  if (!last) {
    return "--";
  }
  let count = 0;
  for (let i = ordered.length - 1; i >= 0; i--) {
    if (ordered[i]?.outcome === last.outcome) {
      count += 1;
    } else {
      break;
    }
  }
  return `${last.outcome}${count}`;
}

export function computeStandings(input: ComputeStandingsInput): StandingsEntry[] {
  const uniqueMembers = [...new Set(input.memberIds)].filter(
    (id) => id !== LEAGUE_MEDIAN_OPPONENT_ID,
  );
  const statsByUser = new Map<string, MutableTeamStats>();
  const h2hRecords = new Map<string, { wins: number; losses: number; ties: number }>();

  for (const id of uniqueMembers) {
    statsByUser.set(id, {
      userId: id,
      wins: 0,
      losses: 0,
      ties: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      results: [],
    });
  }

  function recordH2h(userA: string, userB: string, outcome: "W" | "L" | "T"): void {
    const key = `${userA}\0${userB}`;
    const existing = h2hRecords.get(key) ?? { wins: 0, losses: 0, ties: 0 };
    if (outcome === "W") existing.wins += 1;
    else if (outcome === "L") existing.losses += 1;
    else existing.ties += 1;
    h2hRecords.set(key, existing);
  }

  for (const matchup of input.completedMatchups) {
    if (matchup.isFinal === false) {
      continue;
    }
    if (matchup.homeUserId === matchup.awayUserId) {
      throw new RangeError(`Matchup cannot pit user "${matchup.homeUserId}" against themselves.`);
    }
    assertNonNegativeFiniteScore(matchup.homePoints, "matchup.homePoints");
    assertNonNegativeFiniteScore(matchup.awayPoints, "matchup.awayPoints");

    const homeStats = statsByUser.get(matchup.homeUserId);
    const awayStats = statsByUser.get(matchup.awayUserId);

    const homeOutcome: "W" | "L" | "T" =
      matchup.homePoints > matchup.awayPoints
        ? "W"
        : matchup.homePoints < matchup.awayPoints
          ? "L"
          : "T";
    const awayOutcome: "W" | "L" | "T" =
      homeOutcome === "W" ? "L" : homeOutcome === "L" ? "W" : "T";

    if (homeStats) {
      homeStats.pointsFor += matchup.homePoints;
      homeStats.pointsAgainst += matchup.awayPoints;
      if (homeOutcome === "W") homeStats.wins += 1;
      else if (homeOutcome === "L") homeStats.losses += 1;
      else homeStats.ties += 1;
      homeStats.results.push({ weekNumber: matchup.weekNumber, outcome: homeOutcome });
    }

    if (awayStats) {
      awayStats.pointsFor += matchup.awayPoints;
      awayStats.pointsAgainst += matchup.homePoints;
      if (awayOutcome === "W") awayStats.wins += 1;
      else if (awayOutcome === "L") awayStats.losses += 1;
      else awayStats.ties += 1;
      awayStats.results.push({ weekNumber: matchup.weekNumber, outcome: awayOutcome });
    }

    if (homeStats && awayStats) {
      recordH2h(matchup.homeUserId, matchup.awayUserId, homeOutcome);
      recordH2h(matchup.awayUserId, matchup.homeUserId, awayOutcome);
    }
  }

  const rows: Omit<StandingsEntry, "rank">[] = uniqueMembers.map((id) => {
    const s = statsByUser.get(id) as MutableTeamStats;
    const gamesPlayed = s.wins + s.losses + s.ties;
    const winPct =
      gamesPlayed === 0 ? 0 : Math.round(((s.wins + 0.5 * s.ties) / gamesPlayed) * 10000) / 10000;
    const pointsFor = roundPoints(s.pointsFor);
    const pointsAgainst = roundPoints(s.pointsAgainst);
    return {
      userId: s.userId,
      wins: s.wins,
      losses: s.losses,
      ties: s.ties,
      gamesPlayed,
      winPct,
      pointsFor,
      pointsAgainst,
      pointDiff: roundPoints(pointsFor - pointsAgainst),
      streak: formatStreak(s.results),
    };
  });

  rows.sort((a, b) => {
    if (b.winPct !== a.winPct) {
      return b.winPct - a.winPct;
    }
    if (b.pointsFor !== a.pointsFor) {
      return b.pointsFor - a.pointsFor;
    }
    if (a.pointsAgainst !== b.pointsAgainst) {
      return a.pointsAgainst - b.pointsAgainst;
    }
    const h2h = h2hRecords.get(`${a.userId}\0${b.userId}`);
    if (h2h && h2h.wins !== h2h.losses) {
      return h2h.losses - h2h.wins;
    }
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  });

  return rows.map((row, idx) => ({
    rank: idx + 1,
    ...row,
  }));
}

export interface SeedPlayoffBracketInput {
  standings: readonly StandingsEntry[];
  playoffTeams?: 4 | 6 | undefined;
  startWeek: number;
}

export function seedPlayoffBracket(input: SeedPlayoffBracketInput): PlayoffBracketPlan {
  if (!Number.isInteger(input.startWeek) || input.startWeek < 1) {
    throw new RangeError(`startWeek must be a positive integer, got ${input.startWeek}.`);
  }

  const playoffTeams: 4 | 6 = input.playoffTeams ?? (input.standings.length >= 8 ? 6 : 4);
  if (input.standings.length < playoffTeams) {
    throw new RangeError(
      `Cannot seed a ${playoffTeams}-team playoff bracket with only ${input.standings.length} standings entries.`,
    );
  }

  const championshipSeeds = input.standings
    .slice(0, playoffTeams)
    .map((entry, idx) => ({ seed: idx + 1, userId: entry.userId }));
  const toiletBowlSeeds = input.standings
    .slice(playoffTeams)
    .map((entry, idx) => ({ seed: playoffTeams + idx + 1, userId: entry.userId }));

  const seedUser = (zeroBasedIdx: number): string =>
    (championshipSeeds[zeroBasedIdx] as { seed: number; userId: string }).userId;

  const matchups: PlayoffSeedMatchup[] = [];
  let endWeek = input.startWeek + 1;

  if (playoffTeams === 6) {
    endWeek = input.startWeek + 2;
    const champId = `champ-w${input.startWeek + 2}`;
    const sf1Id = `champ-sf1-w${input.startWeek + 1}`;
    const sf2Id = `champ-sf2-w${input.startWeek + 1}`;

    matchups.push(
      {
        bracket: "championship",
        roundNumber: 1,
        weekNumber: input.startWeek,
        matchupId: `champ-qf1-w${input.startWeek}`,
        label: "Quarterfinal 1 (#4 vs #5)",
        homeSeed: 4,
        homeUserId: seedUser(3),
        awaySeed: 5,
        awayUserId: seedUser(4),
        winnerAdvancesToMatchupId: sf1Id,
        winnerSlot: "away",
      },
      {
        bracket: "championship",
        roundNumber: 1,
        weekNumber: input.startWeek,
        matchupId: `champ-qf2-w${input.startWeek}`,
        label: "Quarterfinal 2 (#3 vs #6)",
        homeSeed: 3,
        homeUserId: seedUser(2),
        awaySeed: 6,
        awayUserId: seedUser(5),
        winnerAdvancesToMatchupId: sf2Id,
        winnerSlot: "away",
      },
      {
        bracket: "championship",
        roundNumber: 2,
        weekNumber: input.startWeek + 1,
        matchupId: sf1Id,
        label: "Semifinal 1 (#1 vs QF1 Winner)",
        homeSeed: 1,
        homeUserId: seedUser(0),
        awaySeed: null,
        awayUserId: null,
        byeUserId: seedUser(0),
        winnerAdvancesToMatchupId: champId,
        winnerSlot: "home",
      },
      {
        bracket: "championship",
        roundNumber: 2,
        weekNumber: input.startWeek + 1,
        matchupId: sf2Id,
        label: "Semifinal 2 (#2 vs QF2 Winner)",
        homeSeed: 2,
        homeUserId: seedUser(1),
        awaySeed: null,
        awayUserId: null,
        byeUserId: seedUser(1),
        winnerAdvancesToMatchupId: champId,
        winnerSlot: "away",
      },
      {
        bracket: "championship",
        roundNumber: 3,
        weekNumber: input.startWeek + 2,
        matchupId: champId,
        label: "League Championship",
        homeSeed: null,
        homeUserId: null,
        awaySeed: null,
        awayUserId: null,
        winnerAdvancesToMatchupId: null,
        winnerSlot: null,
      },
    );
  } else {
    const champId = `champ-w${input.startWeek + 1}`;
    matchups.push(
      {
        bracket: "championship",
        roundNumber: 1,
        weekNumber: input.startWeek,
        matchupId: `champ-sf1-w${input.startWeek}`,
        label: "Semifinal 1 (#1 vs #4)",
        homeSeed: 1,
        homeUserId: seedUser(0),
        awaySeed: 4,
        awayUserId: seedUser(3),
        winnerAdvancesToMatchupId: champId,
        winnerSlot: "home",
      },
      {
        bracket: "championship",
        roundNumber: 1,
        weekNumber: input.startWeek,
        matchupId: `champ-sf2-w${input.startWeek}`,
        label: "Semifinal 2 (#2 vs #3)",
        homeSeed: 2,
        homeUserId: seedUser(1),
        awaySeed: 3,
        awayUserId: seedUser(2),
        winnerAdvancesToMatchupId: champId,
        winnerSlot: "away",
      },
      {
        bracket: "championship",
        roundNumber: 2,
        weekNumber: input.startWeek + 1,
        matchupId: champId,
        label: "League Championship",
        homeSeed: null,
        homeUserId: null,
        awaySeed: null,
        awayUserId: null,
        winnerAdvancesToMatchupId: null,
        winnerSlot: null,
      },
    );
  }

  const pairRemainingToiletSeeds = (
    remaining: readonly { seed: number; userId: string }[],
  ): void => {
    const pairCount = Math.floor(remaining.length / 2);
    for (let i = 0; i < pairCount; i++) {
      const high = remaining[i] as { seed: number; userId: string };
      const low = remaining[remaining.length - 1 - i] as { seed: number; userId: string };
      matchups.push({
        bracket: "toilet_bowl",
        roundNumber: 1,
        weekNumber: input.startWeek,
        matchupId: `toilet-consolation-${i + 1}-w${input.startWeek}`,
        label: `Toilet Bowl Consolation (#${high.seed} vs #${low.seed})`,
        homeSeed: high.seed,
        homeUserId: high.userId,
        awaySeed: low.seed,
        awayUserId: low.userId,
        winnerAdvancesToMatchupId: null,
        winnerSlot: null,
      });
    }
  };

  // Seed eliminated managers into Consolation / Toilet Bowl without leaving anyone unscheduled.
  if (playoffTeams === 6 && toiletBowlSeeds.length >= 6) {
    const tbFinalId = `toilet-champ-w${input.startWeek + 2}`;
    const tbSf1Id = `toilet-sf1-w${input.startWeek + 1}`;
    const tbSf2Id = `toilet-sf2-w${input.startWeek + 1}`;
    const s0 = toiletBowlSeeds[0] as { seed: number; userId: string };
    const s1 = toiletBowlSeeds[1] as { seed: number; userId: string };
    const s2 = toiletBowlSeeds[2] as { seed: number; userId: string };
    const s3 = toiletBowlSeeds[3] as { seed: number; userId: string };
    const s4 = toiletBowlSeeds[4] as { seed: number; userId: string };
    const s5 = toiletBowlSeeds[5] as { seed: number; userId: string };

    matchups.push(
      {
        bracket: "toilet_bowl",
        roundNumber: 1,
        weekNumber: input.startWeek,
        matchupId: `toilet-qf1-w${input.startWeek}`,
        label: `Toilet Bowl QF1 (#${s3.seed} vs #${s4.seed})`,
        homeSeed: s3.seed,
        homeUserId: s3.userId,
        awaySeed: s4.seed,
        awayUserId: s4.userId,
        winnerAdvancesToMatchupId: tbSf1Id,
        winnerSlot: "away",
      },
      {
        bracket: "toilet_bowl",
        roundNumber: 1,
        weekNumber: input.startWeek,
        matchupId: `toilet-qf2-w${input.startWeek}`,
        label: `Toilet Bowl QF2 (#${s2.seed} vs #${s5.seed})`,
        homeSeed: s2.seed,
        homeUserId: s2.userId,
        awaySeed: s5.seed,
        awayUserId: s5.userId,
        winnerAdvancesToMatchupId: tbSf2Id,
        winnerSlot: "away",
      },
      {
        bracket: "toilet_bowl",
        roundNumber: 2,
        weekNumber: input.startWeek + 1,
        matchupId: tbSf1Id,
        label: `Toilet Bowl SF1 (#${s0.seed} vs QF1 Winner)`,
        homeSeed: s0.seed,
        homeUserId: s0.userId,
        awaySeed: null,
        awayUserId: null,
        byeUserId: s0.userId,
        winnerAdvancesToMatchupId: tbFinalId,
        winnerSlot: "home",
      },
      {
        bracket: "toilet_bowl",
        roundNumber: 2,
        weekNumber: input.startWeek + 1,
        matchupId: tbSf2Id,
        label: `Toilet Bowl SF2 (#${s1.seed} vs QF2 Winner)`,
        homeSeed: s1.seed,
        homeUserId: s1.userId,
        awaySeed: null,
        awayUserId: null,
        byeUserId: s1.userId,
        winnerAdvancesToMatchupId: tbFinalId,
        winnerSlot: "away",
      },
      {
        bracket: "toilet_bowl",
        roundNumber: 3,
        weekNumber: input.startWeek + 2,
        matchupId: tbFinalId,
        label: "Toilet Bowl Final",
        homeSeed: null,
        homeUserId: null,
        awaySeed: null,
        awayUserId: null,
        winnerAdvancesToMatchupId: null,
        winnerSlot: null,
      },
    );
    pairRemainingToiletSeeds(toiletBowlSeeds.slice(6));
  } else if (toiletBowlSeeds.length >= 4) {
    const tbFinalId = `toilet-champ-w${input.startWeek + 1}`;
    const s0 = toiletBowlSeeds[0] as { seed: number; userId: string };
    const s1 = toiletBowlSeeds[1] as { seed: number; userId: string };
    const s2 = toiletBowlSeeds[2] as { seed: number; userId: string };
    const s3 = toiletBowlSeeds[3] as { seed: number; userId: string };
    matchups.push(
      {
        bracket: "toilet_bowl",
        roundNumber: 1,
        weekNumber: input.startWeek,
        matchupId: `toilet-sf1-w${input.startWeek}`,
        label: `Toilet Bowl SF1 (#${s0.seed} vs #${s3.seed})`,
        homeSeed: s0.seed,
        homeUserId: s0.userId,
        awaySeed: s3.seed,
        awayUserId: s3.userId,
        winnerAdvancesToMatchupId: tbFinalId,
        winnerSlot: "home",
      },
      {
        bracket: "toilet_bowl",
        roundNumber: 1,
        weekNumber: input.startWeek,
        matchupId: `toilet-sf2-w${input.startWeek}`,
        label: `Toilet Bowl SF2 (#${s1.seed} vs #${s2.seed})`,
        homeSeed: s1.seed,
        homeUserId: s1.userId,
        awaySeed: s2.seed,
        awayUserId: s2.userId,
        winnerAdvancesToMatchupId: tbFinalId,
        winnerSlot: "away",
      },
      {
        bracket: "toilet_bowl",
        roundNumber: 2,
        weekNumber: input.startWeek + 1,
        matchupId: tbFinalId,
        label: "Toilet Bowl Final",
        homeSeed: null,
        homeUserId: null,
        awaySeed: null,
        awayUserId: null,
        winnerAdvancesToMatchupId: null,
        winnerSlot: null,
      },
    );
    pairRemainingToiletSeeds(toiletBowlSeeds.slice(4));
  } else if (toiletBowlSeeds.length >= 2) {
    pairRemainingToiletSeeds(toiletBowlSeeds);
  }

  return {
    playoffTeams,
    startWeek: input.startWeek,
    endWeek,
    championshipSeeds,
    toiletBowlSeeds,
    matchups,
  };
}

export function advancePlayoffRound(
  plan: PlayoffBracketPlan,
  completedMatchups: readonly FinalizedMatchupSummary[],
): PlayoffBracketPlan {
  const updatedMatchups = plan.matchups.map((m) => ({ ...m }));
  const byId = new Map<string, PlayoffSeedMatchup>();
  for (const m of updatedMatchups) {
    byId.set(m.matchupId, m);
  }

  const orderedSources = [...updatedMatchups].sort((a, b) => a.roundNumber - b.roundNumber);

  for (const source of orderedSources) {
    if (!source.homeUserId || !source.awayUserId || !source.winnerAdvancesToMatchupId) {
      continue;
    }
    const result = completedMatchups.find(
      (c) =>
        c.isFinal !== false &&
        c.weekNumber === source.weekNumber &&
        ((c.homeUserId === source.homeUserId && c.awayUserId === source.awayUserId) ||
          (c.homeUserId === source.awayUserId && c.awayUserId === source.homeUserId)),
    );
    if (!result) {
      continue;
    }

    assertNonNegativeFiniteScore(result.homePoints, "completedMatchup.homePoints");
    assertNonNegativeFiniteScore(result.awayPoints, "completedMatchup.awayPoints");

    const homeIsSourceHome = result.homeUserId === source.homeUserId;
    const sourceHomePts = homeIsSourceHome ? result.homePoints : result.awayPoints;
    const sourceAwayPts = homeIsSourceHome ? result.awayPoints : result.homePoints;

    let winnerId = source.homeUserId;
    let winnerSeed = source.homeSeed;
    if (sourceAwayPts > sourceHomePts) {
      winnerId = source.awayUserId;
      winnerSeed = source.awaySeed;
    } else if (
      sourceAwayPts === sourceHomePts &&
      source.awaySeed !== null &&
      source.homeSeed !== null &&
      source.awaySeed < source.homeSeed
    ) {
      winnerId = source.awayUserId;
      winnerSeed = source.awaySeed;
    }

    const target = byId.get(source.winnerAdvancesToMatchupId);
    if (target && source.winnerSlot === "home") {
      target.homeUserId = winnerId;
      target.homeSeed = winnerSeed;
    } else if (target && source.winnerSlot === "away") {
      target.awayUserId = winnerId;
      target.awaySeed = winnerSeed;
    }
  }

  return {
    ...plan,
    matchups: updatedMatchups,
  };
}

export function replaceDepartedMemberInSchedule(
  schedule: readonly ScheduledWeek[],
  departedUserId: string,
  fromWeekNumber: number,
  replacementUserId?: string | null,
): ScheduledWeek[] {
  if (typeof departedUserId !== "string" || departedUserId.trim().length === 0) {
    throw new RangeError("departedUserId must be a non-empty string.");
  }
  if (departedUserId === LEAGUE_MEDIAN_OPPONENT_ID || departedUserId === BYE_SENTINEL) {
    throw new RangeError(`Cannot remove reserved sentinel "${departedUserId}".`);
  }
  if (!Number.isInteger(fromWeekNumber) || fromWeekNumber < 1) {
    throw new RangeError(`fromWeekNumber must be a positive integer, got ${fromWeekNumber}.`);
  }

  let normalizedReplacement: string = LEAGUE_MEDIAN_OPPONENT_ID;
  if (replacementUserId !== undefined && replacementUserId !== null) {
    if (typeof replacementUserId !== "string") {
      throw new RangeError("replacementUserId must be a string when provided.");
    }
    const trimmed = replacementUserId.trim();
    if (trimmed.length > 0) {
      if (trimmed === BYE_SENTINEL) {
        throw new RangeError(`replacementUserId cannot be reserved "${BYE_SENTINEL}".`);
      }
      if (trimmed === departedUserId) {
        throw new RangeError("replacementUserId cannot equal departedUserId.");
      }
      normalizedReplacement = trimmed;
    }
  }

  if (normalizedReplacement !== LEAGUE_MEDIAN_OPPONENT_ID) {
    for (const week of schedule) {
      if (week.weekNumber < fromWeekNumber) {
        continue;
      }
      for (const matchup of week.matchups) {
        if (
          matchup.homeUserId === normalizedReplacement ||
          matchup.awayUserId === normalizedReplacement
        ) {
          throw new RangeError(
            `Replacement user "${normalizedReplacement}" is already scheduled in week ${week.weekNumber}.`,
          );
        }
      }
    }
  }

  return schedule.map((week) => {
    if (week.weekNumber < fromWeekNumber) {
      return {
        weekNumber: week.weekNumber,
        matchups: week.matchups.map((m) => ({ ...m })),
      };
    }

    const updatedMatchups: ScheduledMatchup[] = [];
    for (const matchup of week.matchups) {
      let homeUserId =
        matchup.homeUserId === departedUserId ? normalizedReplacement : matchup.homeUserId;
      let awayUserId =
        matchup.awayUserId === departedUserId ? normalizedReplacement : matchup.awayUserId;

      // Drop degenerate pairs (e.g., two removed teams colliding vs LEAGUE_MEDIAN).
      if (homeUserId === awayUserId) {
        continue;
      }

      // scoreWeeklyMatchup requires the human manager on homeUserId and LEAGUE_MEDIAN on awayUserId.
      if (homeUserId === LEAGUE_MEDIAN_OPPONENT_ID) {
        homeUserId = awayUserId;
        awayUserId = LEAGUE_MEDIAN_OPPONENT_ID;
      }

      updatedMatchups.push({
        weekNumber: matchup.weekNumber,
        homeUserId,
        awayUserId,
      });
    }

    return {
      weekNumber: week.weekNumber,
      matchups: updatedMatchups,
    };
  });
}
