/**
 * Reads the demo leagues back through the real API code (routes, scoring, standings, bracket) and
 * prints what a member would see: standings, each week's matchups with Ally Flex and IR, and the
 * playoff bracket. Runs the API in-process on a local port against the chosen Firestore database,
 * with a verifier that accepts one fixed local token for `--owner-uid`.
 *
 *   node scripts/demo/check-demo-leagues.ts --owner-uid <uid> [--database fantasy-fitness-staging-db]
 *
 * Reading matchups can store finalized weeks, exactly as the deployed API does on a normal read.
 */
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import { Firestore } from "@google-cloud/firestore";
import { OAuth2Client } from "google-auth-library";
import { FirestoreAppStore } from "../../apps/api/dist/firebase-store.js";
import { createAppServer } from "../../apps/api/dist/server.js";

function argValue(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}
const PROJECT_ID = argValue("--project") ?? "dynamic-arcade-d5zxv";
const DATABASE_ID = argValue("--database") ?? "fantasy-fitness-db";
const OWNER_UID = argValue("--owner-uid");
if (!OWNER_UID) throw new Error("--owner-uid is required.");
const LOCAL_TOKEN = `local-check-${Math.random().toString(36).slice(2)}`;

const authClient = new OAuth2Client();
authClient.setCredentials({
  access_token: execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim(),
});
const db = new Firestore({ projectId: PROJECT_ID, databaseId: DATABASE_ID, authClient });
const store = new FirestoreAppStore(
  { projectId: PROJECT_ID, firestoreDatabaseId: DATABASE_ID },
  db as never,
);
const server = createAppServer({
  store,
  authVerifier: {
    verifyUserToken: async (token) => (token === LOCAL_TOKEN ? { uid: OWNER_UID } : null),
  },
  staticDir: null,
  marketingStaticDir: null,
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

type Side = {
  userId: string;
  totalPoints: number;
  isLeagueMedian?: boolean;
  irPassApplied?: boolean;
  allyFlex?: { valid: boolean; targetUserId: string; metricCategory: string; points: number };
};
type Matchup = { home: Side; away: Side; status: string };

// biome-ignore lint/suspicious/noExplicitAny: ad-hoc reads of the API's JSON in a dev-only script
async function get(path: string): Promise<any> {
  const res = await fetch(`${base}${path}`, {
    headers: { authorization: `Bearer ${LOCAL_TOKEN}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(body)}`);
  return body;
}

let problems = 0;
const check = (ok: boolean, msg: string) => {
  if (!ok) {
    problems += 1;
    console.log(`  PROBLEM: ${msg}`);
  }
};

try {
  const { leagues } = await get("/api/leagues");
  for (const leagueId of ["lg_simdemo_long", "lg_simdemo_short"]) {
    const summary = leagues.find((l: { leagueId: string }) => l.leagueId === leagueId);
    check(Boolean(summary), `${leagueId} not in the owner's league list`);
    if (!summary) continue;
    const detail = await get(`/api/leagues/${leagueId}`);
    const names = (uid: string) =>
      uid === "LEAGUE_MEDIAN"
        ? "League Median"
        : (detail.league.memberProfiles[uid]?.displayName ?? uid);
    console.log(
      `\n=== ${detail.league.name}: week ${detail.currentWeekNumber} of ${detail.league.totalWeeks}`,
    );
    const { standings, playoffBracket } = await get(`/api/leagues/${leagueId}/standings`);
    for (const r of standings) {
      console.log(
        `  ${r.rank}. ${names(r.userId).padEnd(20)} ${r.wins}-${r.losses}-${r.ties}  PF ${r.pointsFor.toFixed(1)}`,
      );
    }
    let previousWeekFinal = true;
    for (let w = 1; w <= detail.currentWeekNumber; w++) {
      const data = await get(`/api/leagues/${leagueId}/weeks/${w}/matchups`);
      const games = data.matchups.map((m: Matchup) => {
        const side = (s: Side) =>
          `${names(s.userId)} ${s.totalPoints.toFixed(1)}${s.allyFlex?.valid ? ` (ally ${names(s.allyFlex.targetUserId)} ${s.allyFlex.metricCategory} +${s.allyFlex.points.toFixed(1)})` : ""}${s.irPassApplied ? " [IR]" : ""}`;
        return `${side(m.home)} v ${side(m.away)} [${m.status}]`;
      });
      console.log(`  week ${w}: ${games.join(" | ")}`);
      const playing = new Set(
        data.matchups.flatMap((m: Matchup) => [m.home.userId, m.away.userId]),
      );
      const idle = detail.league.memberUids.filter((uid: string) => !playing.has(uid));
      // A playoff round is seeded only once last week's games are final (after stat correction).
      const waitingOnLastWeek = w > detail.league.regularSeasonWeeks && !previousWeekFinal;
      if (idle.length > 0 && waitingOnLastWeek) {
        console.log(
          `    (no game yet for ${idle.map(names).join(", ")}: last week is still in stat correction)`,
        );
      } else {
        for (const uid of idle) check(false, `week ${w}: ${names(uid)} has no game`);
      }
      previousWeekFinal = data.matchups.every((m: Matchup) => m.status === "final");
      for (const m of data.matchups) {
        for (const [s, opp] of [
          [m.home, m.away.userId],
          [m.away, m.home.userId],
        ] as const) {
          if (s.isLeagueMedian || !s.allyFlex?.valid) continue;
          check(
            s.allyFlex.targetUserId !== s.userId && s.allyFlex.targetUserId !== opp,
            `week ${w}: ${names(s.userId)} ally is self/opponent`,
          );
        }
      }
    }
    if (playoffBracket) {
      console.log("  bracket:");
      for (const m of playoffBracket.matchups) {
        console.log(
          `    ${m.label}: ${m.homeUserId ? names(m.homeUserId) : "TBD"} v ${m.awayUserId ? names(m.awayUserId) : "TBD"}`,
        );
      }
    }
  }
  console.log(problems === 0 ? "\nNo problems found." : `\n${problems} problem(s) found.`);
  process.exitCode = problems === 0 ? 0 : 1;
} finally {
  server.close();
  await db.terminate();
}
