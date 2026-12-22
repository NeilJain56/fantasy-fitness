/**
 * Seeds two demo leagues built from the season simulation's people, so the app can be seen end to
 * end with a full league of data:
 *
 * - "Sim League: Long Season" (16 weeks, 13 + 3), in its 10th week: standings, past box scores,
 *   Ally Flex history, an IR week and a live matchup. Simulated players' data runs through the end
 *   of the current week.
 * - "Sim League: Short Season" (8 weeks, 6 + 2), in its final week: the small-league playoff
 *   bracket (semifinals done, final and third-place game live, consolation game for the rest).
 *
 * The owner (a real account) is the commissioner and a member of both. Their points come from their
 * own synced watch data: this script never writes health data under a real account. The other five
 * members are simulated people (uids starting `sim-demo-`) whose daily snapshots and workouts come
 * from `packages/scoring-engine/src/testing/season-sim-data.ts`, exactly as the simulation test
 * generates them.
 *
 * Usage (Node 22+, after `npx tsc -b packages/scoring-engine packages/connectors apps/api`):
 *
 *   node scripts/demo/seed-sim-leagues.ts --owner-uid <uid>            # dry run: prints the plan
 *   node scripts/demo/seed-sim-leagues.ts --owner-uid <uid> --apply    # (re)creates both leagues
 *   node scripts/demo/seed-sim-leagues.ts --delete --apply             # removes them and sim data
 *
 * `--owner-name <name>` sets the owner's team name (default: their profile or other leagues).
 *
 * Auth: uses `gcloud auth print-access-token` (the signed-in gcloud account needs Firestore access).
 * Defaults to project `dynamic-arcade-d5zxv`, database `fantasy-fitness-db`; override with
 * `--project` and `--database` (for example `fantasy-fitness-staging-db`).
 */
import { execFileSync } from "node:child_process";
import { Firestore } from "@google-cloud/firestore";
import { OAuth2Client } from "google-auth-library";
import {
  assignWeeklyAlly,
  buildSeasonWeeks,
  generateRegularSeasonSchedule,
  LEAGUE_MEDIAN_OPPONENT_ID,
  METRIC_CATEGORIES,
  type MetricCategory,
  SCORING_PRESETS,
} from "../../packages/scoring-engine/dist/index.js";
import {
  type ActivityLevel,
  deliver,
  hashString,
  mulberry32,
  simulateTruth,
  type WatchId,
} from "../../packages/scoring-engine/dist/testing/season-sim-data.js";
import { FirestoreAppStore } from "../../apps/api/dist/firebase-store.js";
import type { AllyPickRecord, LeagueRecord } from "../../apps/api/dist/store.js";

const TIME_ZONE = "America/Chicago";
const SIM_UID_PREFIX = "sim-demo-";

interface SimMember {
  key: string;
  displayName: string;
  watch: WatchId;
  level: ActivityLevel;
  sickWeek?: number;
}

interface DemoLeague {
  leagueId: string;
  name: string;
  totalWeeks: number;
  regularSeasonWeeks: number;
  /** Season week that contains today. */
  currentWeek: number;
  members: SimMember[];
  /** IR passes the simulated members used (by member key). */
  irWeeks: Record<string, number[]>;
}

const DEMO_LEAGUES: readonly DemoLeague[] = [
  {
    leagueId: "lg_simdemo_long",
    name: "Sim League: Long Season",
    totalWeeks: 16,
    regularSeasonWeeks: 13,
    currentWeek: 10,
    members: [
      { key: "amy", displayName: "Amy · Apple Watch", watch: "apple", level: "high" },
      {
        key: "gil",
        displayName: "Gil · Garmin",
        watch: "garmin",
        level: "typical",
        sickWeek: 7,
      },
      { key: "pat", displayName: "Pat · Pixel Watch", watch: "pixel", level: "typical" },
      { key: "abe", displayName: "Abe · Apple Watch", watch: "apple", level: "low" },
      { key: "pam", displayName: "Pam · Pixel Watch", watch: "pixel", level: "low" },
    ],
    irWeeks: { gil: [7] },
  },
  {
    leagueId: "lg_simdemo_short",
    name: "Sim League: Short Season",
    totalWeeks: 8,
    regularSeasonWeeks: 6,
    currentWeek: 8,
    members: [
      { key: "gus", displayName: "Gus · Garmin", watch: "garmin", level: "high" },
      { key: "gia", displayName: "Gia · Garmin", watch: "garmin", level: "typical" },
      { key: "ava", displayName: "Ava · Apple Watch", watch: "apple", level: "typical" },
      {
        key: "wes",
        displayName: "Wes · WHOOP",
        watch: "whoop",
        level: "typical",
        sickWeek: 3,
      },
      { key: "pia", displayName: "Pia · Pixel Watch", watch: "pixel", level: "low" },
    ],
    irWeeks: { wes: [3] },
  },
];

function argValue(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

const APPLY = process.argv.includes("--apply");
const DELETE = process.argv.includes("--delete");
const PROJECT_ID = argValue("--project") ?? "dynamic-arcade-d5zxv";
const DATABASE_ID = argValue("--database") ?? "fantasy-fitness-db";
const OWNER_UID = argValue("--owner-uid");

function simUid(league: DemoLeague, member: SimMember): string {
  return `${SIM_UID_PREFIX}${league.leagueId.replace("lg_simdemo_", "")}-${member.key}`;
}

/** Today's local date (YYYY-MM-DD) in the league time zone. */
function localToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(localDate: string, days: number): string {
  const d = new Date(`${localDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing `localDate`. */
function mondayOf(localDate: string): string {
  const dow = new Date(`${localDate}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(localDate, -((dow + 6) % 7));
}

function openStore(): { store: FirestoreAppStore; db: Firestore } {
  const accessToken = execFileSync("gcloud", ["auth", "print-access-token"], {
    encoding: "utf8",
  }).trim();
  const authClient = new OAuth2Client();
  authClient.setCredentials({ access_token: accessToken });
  const db = new Firestore({ projectId: PROJECT_ID, databaseId: DATABASE_ID, authClient });
  const store = new FirestoreAppStore(
    { projectId: PROJECT_ID, firestoreDatabaseId: DATABASE_ID },
    db as never,
  );
  return { store, db };
}

async function deleteDemo(store: FirestoreAppStore): Promise<void> {
  for (const league of DEMO_LEAGUES) {
    const existing = await store.getLeagueById(league.leagueId);
    if (existing) {
      await store.deleteLeague(league.leagueId);
      console.log(`Deleted league ${league.leagueId}`);
    }
    for (const member of league.members) {
      const uid = simUid(league, member);
      const result = await store.deleteAllUserData(uid);
      console.log(`Deleted simulated data for ${uid}: ${JSON.stringify(result)}`);
    }
  }
}

async function seedLeague(
  store: FirestoreAppStore,
  league: DemoLeague,
  owner: { uid: string; displayName: string; prefs: Record<string, unknown> },
): Promise<void> {
  const today = localToday();
  const seasonStartDate = addDays(mondayOf(today), -7 * (league.currentWeek - 1));
  const nowIso = new Date().toISOString();
  const simMembers = league.members.map((m) => ({ ...m, uid: simUid(league, m) }));
  const memberUids = [owner.uid, ...simMembers.map((m) => m.uid)];
  const scheduleSeed = (hashString(league.leagueId) % 65535) + 1;

  const windows = buildSeasonWeeks({
    seasonStartDate,
    totalWeeks: league.totalWeeks,
    timeZone: TIME_ZONE,
  });
  const schedule = generateRegularSeasonSchedule({
    memberIds: memberUids,
    regularSeasonWeeks: league.regularSeasonWeeks,
    useLeagueMedian: true,
    seed: scheduleSeed,
  });

  const record: LeagueRecord = {
    leagueId: league.leagueId,
    name: league.name,
    commissionerUid: owner.uid,
    memberUids,
    memberProfiles: Object.fromEntries([
      [owner.uid, { uid: owner.uid, displayName: owner.displayName }],
      ...simMembers.map((m) => [m.uid, { uid: m.uid, displayName: m.displayName }]),
    ]),
    ...(Object.keys(owner.prefs).length > 0
      ? { memberPreferences: { [owner.uid]: owner.prefs } }
      : {}),
    timezone: TIME_ZONE,
    seasonStartDate,
    totalWeeks: league.totalWeeks,
    regularSeasonWeeks: league.regularSeasonWeeks,
    statCorrectionHours: 36,
    activeRulesetVersion: 1,
    useLeagueMedian: true,
    irPassesPerSeason: 1,
    irUsageByUser: Object.fromEntries(
      Object.entries(league.irWeeks).map(([key, weeks]) => [
        simMembers.find((m) => m.key === key)?.uid as string,
        weeks,
      ]),
    ),
    scheduleSeed,
    scoringPreset: "balanced",
    maxMembers: 12,
    consolationBracketName: "Toilet Bowl",
    autoRolloverAllyFlex: true,
    lockedSchedule: schedule,
    scheduleLockedAt: new Date(Date.parse(windows[0]?.windowStartUtc ?? nowIso) - 86_400_000)
      .toISOString(),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  // Simulated watch data: 28-day preseason (resting-HR baseline) through the end of the current
  // week, so this week's live matchups show the simulated players' full week. Re-run the script to
  // move the leagues forward with the calendar (the current week stays the same).
  const lastDate = addDays(mondayOf(today), 6);
  const snapshots = [];
  const workouts = [];
  for (const m of simMembers) {
    const truth = simulateTruth({
      seed: hashString(`${league.leagueId}:${m.key}:truth`),
      level: m.level,
      sickWeek: m.sickWeek,
      seasonStart: seasonStartDate,
      totalWeeks: league.totalWeeks,
    });
    const data = deliver(
      m.uid,
      m.watch,
      truth,
      hashString(`${league.leagueId}:${m.key}:lens`),
      {},
      TIME_ZONE,
    );
    snapshots.push(...data.snapshots.filter((s) => s.localDate <= lastDate));
    workouts.push(...data.workouts.filter((w) => w.startedAt.slice(0, 10) <= lastDate));
  }

  // Ally Flex: simulated managers choose a category on odd weeks and let it carry over on even
  // weeks; the ally itself is the league's draw, as the server computes it.
  const rng = mulberry32(hashString(`${league.leagueId}:ally`));
  const picks: AllyPickRecord[] = [];
  for (let week = 1; week <= Math.min(league.currentWeek, league.regularSeasonWeeks); week++) {
    if (week % 2 === 0) continue;
    const pairings = schedule[week - 1]?.matchups ?? [];
    const lockUtc = windows[week - 1]?.allyPickLockUtc ?? nowIso;
    for (const m of simMembers) {
      const match = pairings.find((p) => p.homeUserId === m.uid || p.awayUserId === m.uid);
      const opp = match ? (match.homeUserId === m.uid ? match.awayUserId : match.homeUserId) : null;
      const opponentUserId = opp === LEAGUE_MEDIAN_OPPONENT_ID ? null : opp;
      const target = assignWeeklyAlly({
        pickerId: m.uid,
        weekNumber: week,
        opponentUserId,
        leagueMemberIds: memberUids,
        seed: scheduleSeed,
      });
      if (!target) continue;
      const metricCategory = METRIC_CATEGORIES[
        Math.floor(rng() * METRIC_CATEGORIES.length)
      ] as MetricCategory;
      picks.push({
        pickId: `${league.leagueId}_w${week}_${m.uid}`,
        leagueId: league.leagueId,
        weekNumber: week,
        pickerId: m.uid,
        targetUserId: target,
        opponentUserId,
        metricCategory,
        memberUids,
        lockedAt: lockUtc,
        updatedAt: new Date(Date.parse(lockUtc) - 86_400_000).toISOString(),
      });
    }
  }

  console.log(
    `\n${league.name} (${league.leagueId})\n  season ${seasonStartDate}, week ${league.currentWeek} of ${league.totalWeeks} (${league.regularSeasonWeeks} regular)\n  members: ${memberUids.join(", ")}\n  ${snapshots.length} daily snapshots, ${workouts.length} workouts, ${picks.length} Ally Flex picks, IR ${JSON.stringify(record.irUsageByUser)}`,
  );
  if (!APPLY) return;

  if (await store.getLeagueById(league.leagueId)) {
    await store.deleteLeague(league.leagueId);
  }
  for (const m of simMembers) await store.deleteAllUserData(m.uid);

  await store.createLeagueWithRuleset(record, {
    rulesetId: `${league.leagueId}_v1`,
    leagueId: league.leagueId,
    version: 1,
    effectiveFromWeek: 1,
    memberUids: [...memberUids],
    ruleset: { ...SCORING_PRESETS.balanced.ruleset, version: 1 },
    createdByUid: owner.uid,
    createdAt: nowIso,
  });
  for (const s of snapshots) await store.upsertDailySnapshot(s);
  for (const w of workouts) await store.upsertWorkout(w);
  for (const p of picks) await store.upsertAllyPick(p);
  console.log("  written.");
}

async function main(): Promise<void> {
  console.log(
    `${APPLY ? "APPLY" : "DRY RUN"} · ${DELETE ? "delete" : "seed"} · ${PROJECT_ID}/${DATABASE_ID}`,
  );
  const { store, db } = openStore();
  try {
    if (DELETE) {
      if (APPLY) await deleteDemo(store);
      else console.log("Would delete:", DEMO_LEAGUES.map((l) => l.leagueId).join(", "));
      return;
    }
    if (!OWNER_UID) throw new Error("--owner-uid is required to seed.");
    if (OWNER_UID.startsWith(SIM_UID_PREFIX)) throw new Error("Owner must be a real account.");
    const profile = await store.getUserProfile(OWNER_UID);
    const ownerSnapshots = await store.listUserSnapshots(OWNER_UID);
    // Team name: the account-wide team name, else the name used in the owner's other leagues.
    const otherLeagues = (await store.listLeaguesForUser(OWNER_UID)).filter(
      (l) => !l.leagueId.startsWith("lg_simdemo_"),
    );
    const usedName = otherLeagues
      .map((l) => l.memberProfiles[OWNER_UID]?.displayName)
      .find((n): n is string => Boolean(n));
    const owner = {
      uid: OWNER_UID,
      displayName: argValue("--owner-name") ?? profile?.teamName ?? usedName ?? "My Team",
      prefs: {
        ...(profile?.timeZone ? { timeZone: profile.timeZone } : {}),
        ...(profile?.dayResetHour !== null && profile?.dayResetHour !== undefined
          ? { dayResetHour: profile.dayResetHour }
          : {}),
      },
    };
    console.log(
      `Owner ${OWNER_UID}: team "${owner.displayName}", ${ownerSnapshots.length} synced days of their own watch data (left untouched).`,
    );
    for (const league of DEMO_LEAGUES) await seedLeague(store, league, owner);
  } finally {
    await db.terminate();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
