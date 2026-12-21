/**
 * Small, deterministic league fixture for component tests: a four-member league in its third
 * week, scored with the real scoring engine. Test-only; never imported by the app.
 */
import {
  addCalendarDays,
  buildSeasonWeeks,
  computeStandings,
  type DailyMetricSnapshot,
  DEFAULT_SCORING_RULESET,
  generateRegularSeasonSchedule,
  getLocalDateInTimeZone,
  getMondayOnOrBefore,
  scoreUserWeek,
  scoreWeeklyMatchup,
  type WeeklyUserScoreBreakdown,
} from "@fantasy-fitness/scoring-engine";
import type {
  LeagueDetailResponse,
  LeagueRecord,
  MatchupsResponse,
  StandingsResponse,
} from "./types.js";

export const FIXTURE_USER_ID = "u_you";
export const FIXTURE_LEAGUE_ID = "lg_fixture";

const TIME_ZONE = "America/New_York";
const MEMBERS = [
  { uid: FIXTURE_USER_ID, displayName: "You" },
  { uid: "u_maya", displayName: "Maya Lin" },
  { uid: "u_liam", displayName: "Liam Brooks" },
  { uid: "u_zoe", displayName: "Zoe Carter" },
] as const;
const memberIds = MEMBERS.map((m) => m.uid);
const memberProfiles = Object.fromEntries(MEMBERS.map((m) => [m.uid, { ...m }]));

const nowIso = new Date().toISOString();
const today = getLocalDateInTimeZone(nowIso, TIME_ZONE);
// Season started two Mondays ago, so "now" is always inside Week 3.
const seasonStartDate = addCalendarDays(getMondayOnOrBefore(today), -14);

export const fixtureLeague: LeagueRecord = {
  leagueId: FIXTURE_LEAGUE_ID,
  name: "Office Iron League",
  commissionerUid: "u_maya",
  memberUids: [...memberIds],
  memberProfiles,
  timezone: TIME_ZONE,
  seasonStartDate,
  totalWeeks: 16,
  regularSeasonWeeks: 13,
  statCorrectionHours: 36,
  activeRulesetVersion: 1,
  useLeagueMedian: false,
  irPassesPerSeason: 2,
  irUsageByUser: {},
  scheduleSeed: 7,
  scoringPreset: "balanced",
  maxMembers: 12,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const weeks = buildSeasonWeeks({
  seasonStartDate,
  totalWeeks: fixtureLeague.totalWeeks,
  timeZone: TIME_ZONE,
  statCorrectionHours: fixtureLeague.statCorrectionHours,
});
const schedule = generateRegularSeasonSchedule({
  memberIds,
  regularSeasonWeeks: fixtureLeague.regularSeasonWeeks,
  seed: fixtureLeague.scheduleSeed,
});
const CURRENT_WEEK = 3;

export const fixtureDetail: LeagueDetailResponse = {
  league: fixtureLeague,
  rulesets: [
    {
      rulesetId: `${FIXTURE_LEAGUE_ID}_v1`,
      leagueId: FIXTURE_LEAGUE_ID,
      version: 1,
      effectiveFromWeek: 1,
      ruleset: { ...DEFAULT_SCORING_RULESET, version: 1 },
      createdByUid: "u_maya",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  currentWeekNumber: CURRENT_WEEK,
  weeks,
  schedule,
};

/** Watch snapshots for every member on every elapsed day of the season so far. */
const snapshots: DailyMetricSnapshot[] = [];
for (const [i, uid] of memberIds.entries()) {
  for (let day = 0; addCalendarDays(seasonStartDate, day) < today; day += 1) {
    const localDate = addCalendarDays(seasonStartDate, day);
    snapshots.push({
      idempotencyKey: `${uid}:${localDate}`,
      userId: uid,
      source: "apple_healthkit",
      localDate,
      steps: 7000 + i * 900 + (day % 3) * 400,
      sleepMinutes: 400 + i * 10,
      zone2Minutes: 20 + i * 4,
      activeMinutes: 35 + i * 5,
      workoutCount: day % 2,
      provenance: "watch",
    });
  }
}

export function fixtureMatchups(weekNumber: number): MatchupsResponse {
  const window = weeks.find((w) => w.weekNumber === weekNumber);
  const scheduled = schedule.find((s) => s.weekNumber === weekNumber);
  if (!window || !scheduled) {
    throw new Error(`Fixture has no week ${weekNumber}.`);
  }
  const breakdowns = new Map<string, WeeklyUserScoreBreakdown>();
  for (const uid of memberIds) {
    breakdowns.set(uid, scoreUserWeek({ userId: uid, window, timeZone: TIME_ZONE, snapshots }));
  }
  return {
    leagueId: FIXTURE_LEAGUE_ID,
    weekNumber,
    schedulePending: false,
    window,
    rulesetVersion: 1,
    memberProfiles,
    matchups: scheduled.matchups.map((m) =>
      scoreWeeklyMatchup({
        window,
        nowUtcIso: nowIso,
        homeUserId: m.homeUserId,
        awayUserId: m.awayUserId,
        leagueMemberIds: memberIds,
        memberBreakdowns: breakdowns,
      }),
    ),
    cheeringForMe: [],
  };
}

export function fixtureStandings(): StandingsResponse {
  const completed = [];
  for (let wk = 1; wk < CURRENT_WEEK; wk += 1) {
    for (const m of fixtureMatchups(wk).matchups) {
      completed.push({
        weekNumber: wk,
        homeUserId: m.home.userId,
        awayUserId: m.away.userId,
        homePoints: m.home.totalPoints,
        awayPoints: m.away.totalPoints,
        isFinal: true,
      });
    }
  }
  return {
    leagueId: FIXTURE_LEAGUE_ID,
    schedulePending: false,
    memberProfiles,
    standings: computeStandings({ memberIds, completedMatchups: completed }),
    playoffBracket: null,
  };
}
