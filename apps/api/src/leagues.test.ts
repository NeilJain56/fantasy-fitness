import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthVerifier } from "./auth.js";
import { loadFirebaseAppConfig } from "./firebase-config.js";
import { InMemoryAppStore } from "./memory-store.js";
import { createAppServer } from "./server.js";

const TEST_USERS: Record<string, { uid: string; email: string; displayName: string }> = {
  "tok-alice": { uid: "u-alice", email: "alice@example.com", displayName: "Alice" },
  "tok-bob": { uid: "u-bob", email: "bob@example.com", displayName: "Bob" },
  "tok-carol": { uid: "u-carol", email: "carol@example.com", displayName: "Carol" },
  "tok-dave": { uid: "u-dave", email: "dave@example.com", displayName: "Dave" },
  "tok-eve": { uid: "u-eve", email: "eve@example.com", displayName: "Eve" },
};

const fakeAuthVerifier: AuthVerifier = {
  async verifyUserToken(idToken: string) {
    if (TEST_USERS[idToken]) {
      return TEST_USERS[idToken];
    }
    if (/^tok-u\d+$/.test(idToken)) {
      const uid = idToken.slice(4);
      return { uid, email: `${uid}@example.com`, displayName: `Manager ${uid}` };
    }
    return null;
  },
};

describe("Private Leagues, Invites, Immutable Rulesets, Ally Flex & Privacy API", () => {
  const servers: ReturnType<typeof createAppServer>[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
    await Promise.all(
      servers.splice(0).map(
        (srv) =>
          new Promise<void>((resolveClose) => {
            srv.closeAllConnections?.();
            srv.close(() => resolveClose());
          }),
      ),
    );
  });

  async function startLeagueServer(nowIso = "2026-04-06T12:00:00.000Z") {
    const store = new InMemoryAppStore();
    let currentNow = new Date(nowIso);
    const server = createAppServer({
      store,
      authVerifier: fakeAuthVerifier,
      now: () => currentNow,
    });
    servers.push(server);
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const addr = server.address() as AddressInfo;
    return {
      store,
      baseUrl: `http://127.0.0.1:${addr.port}`,
      setNow: (iso: string) => {
        currentNow = new Date(iso);
      },
    };
  }

  it("enforces cross-league IDOR denial (403) and commissioner-only protections", async () => {
    const { baseUrl } = await startLeagueServer("2026-04-04T12:00:00.000Z");

    // Alice creates a private league
    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Bay Area Pacers",
        timezone: "America/New_York",
        seasonStartDate: "2026-04-06",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { league: { leagueId: string } };
    const leagueId = created.league.leagueId;

    // Eve (non-member) is denied across EVERY private league route with 403 FORBIDDEN
    for (const [method, path, body] of [
      ["GET", `/api/leagues/${leagueId}`, undefined],
      ["GET", `/api/leagues/${leagueId}/invites`, undefined],
      ["POST", `/api/leagues/${leagueId}/invites`, JSON.stringify({ maxUses: 5 })],
      ["POST", `/api/leagues/${leagueId}/rulesets`, JSON.stringify({ stepsTier1PerThousand: 2 })],
      [
        "PUT",
        `/api/leagues/${leagueId}/weeks/1/ally-pick`,
        JSON.stringify({ targetUserId: "u-alice", metricCategory: "steps" }),
      ],
      ["POST", `/api/leagues/${leagueId}/weeks/1/ir-pass`, undefined],
      ["GET", `/api/leagues/${leagueId}/weeks/1/matchups`, undefined],
      ["GET", `/api/leagues/${leagueId}/standings`, undefined],
      ["POST", `/api/leagues/${leagueId}/demo/simulate`, undefined],
    ] as const) {
      const idorRes = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: "Bearer tok-eve",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body } : {}),
      });
      expect(idorRes.status).toBe(403);
    }

    // Alice's GET /api/leagues and GET /api/leagues/:leagueId return her private league details
    const aliceLeagues = await fetch(`${baseUrl}/api/leagues`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(aliceLeagues.status).toBe(200);
    await expect(aliceLeagues.json()).resolves.toMatchObject({
      leagues: [{ leagueId, name: "Bay Area Pacers" }],
    });

    const aliceLeagueDetail = await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(aliceLeagueDetail.status).toBe(200);
    await expect(aliceLeagueDetail.json()).resolves.toMatchObject({
      league: { leagueId },
      rulesets: [{ version: 1 }],
      weeks: expect.any(Array),
    });

    // Eve's GET /api/leagues does NOT list Alice's private league
    const eveLeagues = await fetch(`${baseUrl}/api/leagues`, {
      headers: { authorization: "Bearer tok-eve" },
    });
    await expect(eveLeagues.json()).resolves.toEqual({ leagues: [] });

    // Bob joins via Alice's invite; Bob still cannot call commissioner routes (403 FORBIDDEN_COMMISSIONER)
    const invRes = await fetch(`${baseUrl}/api/leagues/${leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 5 }),
    });
    const { inviteId, inviteCode } = (await invRes.json()) as {
      inviteId: string;
      inviteCode: string;
    };

    const joinRes = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode }),
    });
    expect(joinRes.status).toBe(200);

    const bobRulesAttempt = await fetch(`${baseUrl}/api/leagues/${leagueId}/rulesets`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ effectiveFromWeek: 2, stepsTier1PerThousand: 2 }),
    });
    expect(bobRulesAttempt.status).toBe(403);
    await expect(bobRulesAttempt.json()).resolves.toMatchObject({ code: "FORBIDDEN_COMMISSIONER" });

    // Non-commissioner Bob cannot revoke invites (403), and unknown invite returns 404
    const bobRevokeAttempt = await fetch(`${baseUrl}/api/leagues/${leagueId}/invites/${inviteId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-bob" },
    });
    expect(bobRevokeAttempt.status).toBe(403);
    await expect(bobRevokeAttempt.json()).resolves.toMatchObject({
      code: "FORBIDDEN_COMMISSIONER",
    });

    const missingRevoke = await fetch(`${baseUrl}/api/leagues/${leagueId}/invites/inv_missing`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(missingRevoke.status).toBe(404);
    await expect(missingRevoke.json()).resolves.toMatchObject({ code: "INVITE_NOT_FOUND" });

    // Personal ff_sync_ ingest tokens cannot call league/user endpoints (403 FORBIDDEN_TOKEN_SCOPE)
    const tokenMintRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ label: "Watch Sync" }),
    });
    expect(tokenMintRes.status).toBe(201);
    const { token: ingestToken } = (await tokenMintRes.json()) as { token: string };

    const scopedAttempt = await fetch(`${baseUrl}/api/leagues`, {
      headers: { authorization: `Bearer ${ingestToken}` },
    });
    expect(scopedAttempt.status).toBe(403);
    await expect(scopedAttempt.json()).resolves.toMatchObject({ code: "FORBIDDEN_TOKEN_SCOPE" });

    // Encoded slashes (%2F) and dot-slash traversal (%2e%2e%2fbad) reject cleanly with 400
    for (const badPath of [
      "/api/leagues/bad%2Fid",
      `/api/leagues/${leagueId}/invites/bad%2Fid`,
      "/api/tokens/ingest/bad%2Fid",
      "/api/leagues/%2e%2e%2fbad",
    ]) {
      const badMethod =
        badPath.includes("/invites/") || badPath.includes("/tokens/") ? "DELETE" : "GET";
      const badRes = await fetch(`${baseUrl}${badPath}`, {
        method: badMethod,
        headers: { authorization: "Bearer tok-alice" },
      });
      expect(badRes.status).toBe(400);
    }

    // Real leagues strictly block demo/simulate even for the commissioner
    const realSimAttempt = await fetch(`${baseUrl}/api/leagues/${leagueId}/demo/simulate`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(realSimAttempt.status).toBe(403);
    await expect(realSimAttempt.json()).resolves.toMatchObject({ code: "DEMO_ONLY" });
  });

  it("enforces invite redaction, invalid codes (404), maxUses exhaustion (409), 12-member cap (409 LEAGUE_FULL), revocation (410), and expiration (410)", async () => {
    const { baseUrl, setNow } = await startLeagueServer("2026-04-04T12:00:00.000Z");

    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ name: "Track Club", totalWeeks: 4, regularSeasonWeeks: 2 }),
    });
    const { league } = (await createRes.json()) as { league: { leagueId: string } };

    // Unknown invite code -> 404 INVITE_INVALID
    const invalidJoin = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: "definitely-not-a-valid-invite" }),
    });
    expect(invalidJoin.status).toBe(404);
    await expect(invalidJoin.json()).resolves.toMatchObject({ code: "INVITE_INVALID" });

    // Mint 1-use invite, confirm GET redacts hash/code, join Bob (200), repeat Bob idempotent (200), block Carol (409 INVITE_EXHAUSTED)
    const inv1Res = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 1, expiresInHours: 48 }),
    });
    expect(inv1Res.status).toBe(201);
    const inv1 = (await inv1Res.json()) as { inviteId: string; inviteCode: string };

    const listInv = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const invListBody = (await listInv.json()) as { invites: Record<string, unknown>[] };
    expect(invListBody.invites[0]?.tokenHash).toBeUndefined();
    expect(invListBody.invites[0]?.inviteCode).toBeUndefined();

    const bobJoin = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: inv1.inviteCode }),
    });
    expect(bobJoin.status).toBe(200);

    const bobRepeat = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: inv1.inviteCode }),
    });
    expect(bobRepeat.status).toBe(200);
    await expect(bobRepeat.json()).resolves.toMatchObject({ alreadyMember: true });

    const carolExhausted = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: inv1.inviteCode }),
    });
    expect(carolExhausted.status).toBe(409);
    await expect(carolExhausted.json()).resolves.toMatchObject({ code: "INVITE_EXHAUSTED" });

    // Mint a second invite, revoke it -> 410 INVITE_REVOKED
    const inv2Res = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 5, expiresInHours: 10 }),
    });
    const inv2 = (await inv2Res.json()) as { inviteId: string; inviteCode: string };

    await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites/${inv2.inviteId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });

    const revokedJoin = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: inv2.inviteCode }),
    });
    expect(revokedJoin.status).toBe(410);
    await expect(revokedJoin.json()).resolves.toMatchObject({ code: "INVITE_REVOKED" });

    // Mint a third invite expiring in 2h, advance clock 3h -> 410 INVITE_EXPIRED
    const inv3Res = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 5, expiresInHours: 2 }),
    });
    const inv3 = (await inv3Res.json()) as { inviteCode: string };
    setNow("2026-04-04T15:01:00.000Z");

    const expiredJoin = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: inv3.inviteCode }),
    });
    expect(expiredJoin.status).toBe(410);
    await expect(expiredJoin.json()).resolves.toMatchObject({ code: "INVITE_EXPIRED" });

    // 12-member cap: Carol + Dave + Eve + u5..u11 reach 12 total -> u12 rejected with 409 LEAGUE_FULL
    const invFullRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 20, expiresInHours: 24 }),
    });
    const invFull = (await invFullRes.json()) as { inviteCode: string };
    for (const tok of [
      "tok-carol",
      "tok-dave",
      "tok-eve",
      "tok-u5",
      "tok-u6",
      "tok-u7",
      "tok-u8",
      "tok-u9",
      "tok-u10",
      "tok-u11",
    ]) {
      const res = await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: invFull.inviteCode }),
      });
      expect(res.status).toBe(200);
    }
    const thirteenth = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-u12", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: invFull.inviteCode }),
    });
    expect(thirteenth.status).toBe(409);
    await expect(thirteenth.json()).resolves.toMatchObject({ code: "LEAGUE_FULL" });
  });

  it("keeps historical Week 1 scores immutable when ruleset v2 applies from Week 2, evaluates Ally Flex points, enforces IR passes, respects standings flags, and hides teammates daily biometrics", async () => {
    // Season starts Mon 2026-04-06 UTC; currently Sunday night before Week 1 opens (2026-04-05T20:00Z)
    const { baseUrl, setNow } = await startLeagueServer("2026-04-05T20:00:00.000Z");

    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Sunday Slayers",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
        statCorrectionHours: 24,
        irPassesPerSeason: 1,
      }),
    });
    const { league } = (await createRes.json()) as { league: { leagueId: string } };

    // Invite & join Bob, Carol, Dave (4-player league)
    const invRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 5 }),
    });
    const { inviteCode } = (await invRes.json()) as { inviteCode: string };
    for (const tok of ["tok-bob", "tok-carol", "tok-dave"]) {
      await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode }),
      });
    }

    // Move into Week 1 (2026-04-08T12:00Z)
    setNow("2026-04-08T12:00:00.000Z");

    // Commissioner tries to mutate Week 1 ruleset mid-week -> rejected 409 IMMUTABLE_PAST_WEEK_RULESET
    const mutateCurrentWeek = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/rulesets`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ effectiveFromWeek: 1, stepsTier1PerThousand: 3 }),
    });
    expect(mutateCurrentWeek.status).toBe(409);

    // Commissioner creates v2 effective from Week 2 (doubles stepsTier1PerThousand: 2)
    const v2Res = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/rulesets`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ effectiveFromWeek: 2, stepsTier1PerThousand: 2 }),
    });
    expect(v2Res.status).toBe(201);

    // Ingest identical 10,000 steps day for all 4 members in Week 1 (2026-04-07)
    for (const tok of ["tok-alice", "tok-bob", "tok-carol", "tok-dave"]) {
      const ing = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ localDate: "2026-04-07", steps: 10000 }),
      });
      expect(ing.status).toBe(200);
    }

    // During Week 1 (locked for Week 1, open for Week 2!):
    // Picking Week 1 after lock -> 409 WEEK_LOCKED
    const lockedPick = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/ally-pick`, {
      method: "PUT",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ targetUserId: "u-carol", metricCategory: "steps" }),
    });
    expect(lockedPick.status).toBe(409);
    await expect(lockedPick.json()).resolves.toMatchObject({ code: "WEEK_LOCKED" });

    // Look up Alice's Week 2 opponent cleanly so we test opponent block AND valid ally pick!
    const w2Before = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const w2BeforeJson = (await w2Before.json()) as {
      matchups: { home: { userId: string }; away: { userId: string } }[];
    };
    const aliceW2Matchup = w2BeforeJson.matchups.find(
      (m) => m.home.userId === "u-alice" || m.away.userId === "u-alice",
    );
    const aliceW2Opp =
      aliceW2Matchup?.home.userId === "u-alice"
        ? aliceW2Matchup.away.userId
        : (aliceW2Matchup?.home.userId ?? "");
    const nonOppMembers = ["u-bob", "u-carol", "u-dave"].filter((id) => id !== aliceW2Opp);
    const allyUid = nonOppMembers[0] ?? "";
    const irUserUid = nonOppMembers[1] ?? "";
    const allyTok = `tok-${allyUid.slice(2)}`;
    const irTok = `tok-${irUserUid.slice(2)}`;

    // Attempting to pick Week 2's opponent -> 409 CANNOT_PICK_OPPONENT
    const oppPick = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/ally-pick`, {
      method: "PUT",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ targetUserId: aliceW2Opp, metricCategory: "steps" }),
    });
    expect(oppPick.status).toBe(409);
    await expect(oppPick.json()).resolves.toMatchObject({ code: "CANNOT_PICK_OPPONENT" });

    // Picking non-opponent ally for Week 2 succeeds before Week 2 locks!
    const validPick = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/ally-pick`, {
      method: "PUT",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ targetUserId: allyUid, metricCategory: "steps" }),
    });
    expect(validPick.status).toBe(200);

    // Advance clock into Week 2 (Mon 2026-04-15) so Week 1 is final and Week 2 is live!
    setNow("2026-04-15T12:00:00.000Z");

    // Ingest Week 2 steps for Alice AND her Ally Flex target (leaving irUserUid at 0 points in Week 2)
    for (const tok of ["tok-alice", allyTok]) {
      const ing = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ localDate: "2026-04-14", steps: 10000 }),
      });
      expect(ing.status).toBe(200);
    }

    // Check Week 1 stays locked on v1 (10k steps = 10 pts) AND strips teammates' raw dailyBreakdowns while keeping Alice's
    const w1Res = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const w1Json = (await w1Res.json()) as {
      rulesetVersion: number;
      matchups: {
        home: {
          userId: string;
          ownBreakdown: { ownTotalPoints: number; dailyBreakdowns: unknown[] };
        };
        away: {
          userId: string;
          ownBreakdown: { ownTotalPoints: number; dailyBreakdowns: unknown[] };
        };
      }[];
    };
    expect(w1Json.rulesetVersion).toBe(1);
    const aliceW1 = w1Json.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-alice");
    const bobW1 = w1Json.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-bob");
    expect(aliceW1?.ownBreakdown.ownTotalPoints).toBe(10);
    expect(aliceW1?.ownBreakdown.dailyBreakdowns).toHaveLength(7);
    expect(bobW1?.ownBreakdown.ownTotalPoints).toBe(10);
    expect(bobW1?.ownBreakdown.dailyBreakdowns).toEqual([]); // Privacy guard!

    // Check Week 2 uses v2 (10k steps = 20 pts) AND Alice receives Ally Flex points from allyUid (> 0)!
    const w2Res = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const w2Json = (await w2Res.json()) as {
      rulesetVersion: number;
      matchups: {
        home: {
          userId: string;
          ownBreakdown: { ownTotalPoints: number };
          allyFlex: { valid: boolean; points: number };
          totalPoints: number;
        };
        away: {
          userId: string;
          ownBreakdown: { ownTotalPoints: number };
          allyFlex: { valid: boolean; points: number };
          totalPoints: number;
        };
      }[];
    };
    expect(w2Json.rulesetVersion).toBe(2);
    const aliceW2 = w2Json.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-alice");
    expect(aliceW2?.ownBreakdown.ownTotalPoints).toBe(20);
    expect(aliceW2?.allyFlex.valid).toBe(true);
    expect(aliceW2?.allyFlex.points).toBe(20);
    expect(aliceW2?.totalPoints).toBe(40);

    // Standings toggle: includeProvisional=false counts only finalized Week 1 (gamesPlayed: 1); true adds live Week 2 (2)
    const standingsFinalOnly = await fetch(
      `${baseUrl}/api/leagues/${league.leagueId}/standings?includeProvisional=false`,
      { headers: { authorization: "Bearer tok-alice" } },
    );
    expect(standingsFinalOnly.status).toBe(200);
    const finalOnlyJson = (await standingsFinalOnly.json()) as {
      standings: { gamesPlayed: number }[];
      playoffBracket: { playoffTeams: number } | null;
    };
    expect(finalOnlyJson.standings).toHaveLength(4);
    expect(finalOnlyJson.standings.every((s) => s.gamesPlayed === 1)).toBe(true);

    const standingsRes = await fetch(
      `${baseUrl}/api/leagues/${league.leagueId}/standings?includeProvisional=true`,
      { headers: { authorization: "Bearer tok-alice" } },
    );
    expect(standingsRes.status).toBe(200);
    const standingsJson = (await standingsRes.json()) as {
      standings: { gamesPlayed: number }[];
      playoffBracket: { playoffTeams: number } | null;
    };
    expect(standingsJson.standings).toHaveLength(4);
    expect(standingsJson.standings.every((s) => s.gamesPlayed === 2)).toBe(true);
    expect(standingsJson.playoffBracket?.playoffTeams).toBe(4);

    // IR Pass rules: finalized Week 1 blocked (409 WEEK_FINALIZED), Week 2 gives 70% floor of Week 1 (7 pts),
    // duplicate Week 2 fails (409 IR_ALREADY_USED), Week 3 exceeds limit (409 IR_LIMIT_REACHED).
    const irFinalized = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/ir-pass`, {
      method: "POST",
      headers: { authorization: `Bearer ${irTok}` },
    });
    expect(irFinalized.status).toBe(409);
    await expect(irFinalized.json()).resolves.toMatchObject({ code: "WEEK_FINALIZED" });

    const ir1 = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/ir-pass`, {
      method: "POST",
      headers: { authorization: `Bearer ${irTok}` },
    });
    expect(ir1.status).toBe(200);

    const irDup = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/ir-pass`, {
      method: "POST",
      headers: { authorization: `Bearer ${irTok}` },
    });
    expect(irDup.status).toBe(409);
    await expect(irDup.json()).resolves.toMatchObject({ code: "IR_ALREADY_USED" });

    const irLimit = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/3/ir-pass`, {
      method: "POST",
      headers: { authorization: `Bearer ${irTok}` },
    });
    expect(irLimit.status).toBe(409);
    await expect(irLimit.json()).resolves.toMatchObject({ code: "IR_LIMIT_REACHED" });

    const w2AfterIr = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/matchups`, {
      headers: { authorization: `Bearer ${irTok}` },
    });
    const w2AfterIrJson = (await w2AfterIr.json()) as {
      matchups: {
        home: {
          userId: string;
          irPassApplied: boolean;
          irPassFloorPoints: number;
          totalPoints: number;
        };
        away: {
          userId: string;
          irPassApplied: boolean;
          irPassFloorPoints: number;
          totalPoints: number;
        };
      }[];
    };
    const irSide = w2AfterIrJson.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === irUserUid);
    expect(irSide).toMatchObject({
      irPassApplied: true,
      irPassFloorPoints: 7,
      totalPoints: 7,
    });
  });

  it("enforces playoff length rules, out-of-order ruleset resolution (v2 Week 5 vs v3 Week 2), and playoff-week Ally Flex opponent blocking", async () => {
    const { baseUrl, setNow } = await startLeagueServer("2026-04-07T12:00:00.000Z");

    // 1-week playoff rejection (4 total - 3 reg = 1)
    const badPlayoffRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Invalid One Week Playoff",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 3,
      }),
    });
    expect(badPlayoffRes.status).toBe(400);
    await expect(badPlayoffRes.json()).resolves.toMatchObject({ code: "INVALID_PAYLOAD" });

    // totalWeeks: 3 defaults regularSeasonWeeks to 3 (no crash / 0 playoff weeks)
    const threeWeekRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Three Week Sprint",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 3,
      }),
    });
    expect(threeWeekRes.status).toBe(201);
    await expect(threeWeekRes.json()).resolves.toMatchObject({
      league: { totalWeeks: 3, regularSeasonWeeks: 3 },
    });

    // Main 6-week (4 reg + 2 playoff) 4-member league for out-of-order rulesets & playoff Ally Flex tests
    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Playoff Pacers",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
        statCorrectionHours: 24,
      }),
    });
    expect(createRes.status).toBe(201);
    const { league } = (await createRes.json()) as { league: { leagueId: string } };

    const invRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 5 }),
    });
    const { inviteCode } = (await invRes.json()) as { inviteCode: string };
    for (const tok of ["tok-bob", "tok-carol", "tok-dave"]) {
      await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode }),
      });
    }

    // Invalid ruleset shape -> 400 INVALID_PAYLOAD
    const nonObjRuleset = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/rulesets`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ effectiveFromWeek: 2, ruleset: "not-an-object" }),
    });
    expect(nonObjRuleset.status).toBe(400);
    await expect(nonObjRuleset.json()).resolves.toMatchObject({ code: "INVALID_PAYLOAD" });

    // Create out-of-order rulesets during Week 1: v2 from Week 5 (3 pts/1k), then v3 from Week 2 (2 pts/1k)
    const v2 = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/rulesets`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ effectiveFromWeek: 5, stepsTier1PerThousand: 3 }),
    });
    expect(v2.status).toBe(201);

    const v3 = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/rulesets`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ effectiveFromWeek: 2, stepsTier1PerThousand: 2 }),
    });
    expect(v3.status).toBe(201);

    // Advance to Week 2 (2026-04-14) and ingest 10k steps; verify Week 2 uses v3 (20 pts)
    setNow("2026-04-14T12:00:00.000Z");
    await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-14", steps: 10000 }),
    });
    const w2Res = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const w2Json = (await w2Res.json()) as {
      rulesetVersion: number;
      matchups: {
        home: { userId: string; ownBreakdown: { ownTotalPoints: number } };
        away: { userId: string; ownBreakdown: { ownTotalPoints: number } };
      }[];
    };
    expect(w2Json.rulesetVersion).toBe(3);
    const aliceW2 = w2Json.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-alice");
    expect(aliceW2?.ownBreakdown.ownTotalPoints).toBe(20);

    // Advance to Week 4 (2026-05-02T12:00Z, before Week 5 opens Mon 2026-05-04) and inspect seeded Week 5 playoff matchup
    setNow("2026-05-02T12:00:00.000Z");
    const standingsRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/standings`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const standingsBody = (await standingsRes.json()) as {
      playoffBracket: {
        matchups: { weekNumber: number; homeUserId: string | null; awayUserId: string | null }[];
      } | null;
    };
    const w5BracketMatch = standingsBody.playoffBracket?.matchups.find(
      (pm) => pm.weekNumber === 5 && (pm.homeUserId === "u-alice" || pm.awayUserId === "u-alice"),
    );
    expect(w5BracketMatch).toBeDefined();
    const w5PlayoffOpponent =
      w5BracketMatch?.homeUserId === "u-alice"
        ? w5BracketMatch.awayUserId
        : w5BracketMatch?.homeUserId;
    expect(w5PlayoffOpponent).toBeTruthy();

    // Playoff-week Ally Flex blocks Alice's Week 5 playoff opponent (409 CANNOT_PICK_OPPONENT) and allows a non-opponent
    const blockedPlayoffPick = await fetch(
      `${baseUrl}/api/leagues/${league.leagueId}/weeks/5/ally-pick`,
      {
        method: "PUT",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ targetUserId: w5PlayoffOpponent, metricCategory: "steps" }),
      },
    );
    expect(blockedPlayoffPick.status).toBe(409);
    await expect(blockedPlayoffPick.json()).resolves.toMatchObject({
      code: "CANNOT_PICK_OPPONENT",
    });

    const validPlayoffAlly = ["u-bob", "u-carol", "u-dave"].find((id) => id !== w5PlayoffOpponent);
    const allowedPlayoffPick = await fetch(
      `${baseUrl}/api/leagues/${league.leagueId}/weeks/5/ally-pick`,
      {
        method: "PUT",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ targetUserId: validPlayoffAlly, metricCategory: "sleep" }),
      },
    );
    expect(allowedPlayoffPick.status).toBe(200);

    // Advance into Week 5 (2026-05-05) and ingest 10k steps; verify Week 5 uses v2 (30 pts)
    setNow("2026-05-05T12:00:00.000Z");
    await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-05-05", steps: 10000 }),
    });
    const w5Res = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/5/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const w5Json = (await w5Res.json()) as {
      rulesetVersion: number;
      matchups: {
        home: { userId: string; ownBreakdown: { ownTotalPoints: number } };
        away: { userId: string; ownBreakdown: { ownTotalPoints: number } };
      }[];
    };
    expect(w5Json.rulesetVersion).toBe(2);
    const aliceW5 = w5Json.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-alice");
    expect(aliceW5?.ownBreakdown.ownTotalPoints).toBe(30);
  });

  it("supports Demo League bootstrap seeding, commissioner-only simulation, and public Firebase config loading/fallbacks without leaking secrets", async () => {
    const emptyDir = mkdtempSync(join(tmpdir(), "ff-empty-"));
    tempDirs.push(emptyDir);
    expect(loadFirebaseAppConfig(emptyDir, {})).toEqual({ enabled: false, publicConfig: null });

    const corruptDir = mkdtempSync(join(tmpdir(), "ff-corrupt-"));
    tempDirs.push(corruptDir);
    writeFileSync(join(corruptDir, "firebase-applet-config.json"), "{not-valid-json");
    expect(loadFirebaseAppConfig(corruptDir, {})).toEqual({ enabled: false, publicConfig: null });

    const envCfg = loadFirebaseAppConfig(corruptDir, {
      FIREBASE_PROJECT_ID: "env-proj",
      FIREBASE_WEB_API_KEY: "env-key",
      FIREBASE_WEB_AUTH_DOMAIN: "env-proj.firebaseapp.com",
      FIREBASE_WEB_APP_ID: "1:999:web:xyz",
      FIRESTORE_DATABASE_ID: "env-db",
    });
    expect(envCfg).toEqual({
      enabled: true,
      projectId: "env-proj",
      firestoreDatabaseId: "env-db",
      publicConfig: {
        projectId: "env-proj",
        apiKey: "env-key",
        authDomain: "env-proj.firebaseapp.com",
        appId: "1:999:web:xyz",
        firestoreDatabaseId: "env-db",
      },
    });

    const dir = mkdtempSync(join(tmpdir(), "ff-cfg-"));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, "firebase-applet-config.json"),
      JSON.stringify({
        projectId: "demo-proj",
        apiKey: "pub-key",
        authDomain: "demo-proj.firebaseapp.com",
        appId: "1:123:web:abc",
        firestoreDatabaseId: "fantasy-fitness-db",
      }),
    );

    const cfg = loadFirebaseAppConfig(dir, {});
    expect(cfg.enabled).toBe(true);
    expect(cfg.publicConfig?.firestoreDatabaseId).toBe("fantasy-fitness-db");

    // Verify /api/config/public when disabled vs enabled
    const { baseUrl } = await startLeagueServer("2026-04-08T12:00:00.000Z");
    const disabledPublicRes = await fetch(`${baseUrl}/api/config/public`);
    expect(disabledPublicRes.status).toBe(200);
    await expect(disabledPublicRes.json()).resolves.toEqual({
      authEnabled: false,
      firebase: null,
      features: {
        demoMode: true,
        appleWatchShortcuts: true,
        appleShortcutUrl: null,
        oauth: { strava: false, fitbit: false },
      },
    });

    const enabledServer = createAppServer({ firebaseConfig: cfg, env: {} });
    servers.push(enabledServer);
    await new Promise<void>((resolveListen) => {
      enabledServer.listen(0, "127.0.0.1", () => resolveListen());
    });
    const enabledUrl = `http://127.0.0.1:${(enabledServer.address() as AddressInfo).port}`;
    const enabledPublicRes = await fetch(`${enabledUrl}/api/config/public`);
    expect(enabledPublicRes.status).toBe(200);
    await expect(enabledPublicRes.json()).resolves.toEqual({
      authEnabled: true,
      firebase: cfg.publicConfig,
      features: {
        demoMode: true,
        appleWatchShortcuts: true,
        appleShortcutUrl: null,
        oauth: { strava: false, fitbit: false },
      },
    });

    const demoCreate = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ name: "Demo Sandlot", isDemo: true, timezone: "UTC" }),
    });
    expect(demoCreate.status).toBe(201);
    const demo = (await demoCreate.json()) as {
      league: { leagueId: string; memberUids: string[] };
    };
    expect(demo.league.memberUids.length).toBe(6);

    // Commissioner can trigger demo/simulate -> 200; non-commissioner member -> 403 FORBIDDEN_COMMISSIONER
    const simOk = await fetch(`${baseUrl}/api/leagues/${demo.league.leagueId}/demo/simulate`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(simOk.status).toBe(200);
    const simBody = (await simOk.json()) as { ok: boolean; recordsWritten: number };
    expect(simBody.ok).toBe(true);
    expect(simBody.recordsWritten).toBeGreaterThan(0);

    const demoMatchups = await fetch(
      `${baseUrl}/api/leagues/${demo.league.leagueId}/weeks/2/matchups`,
      { headers: { authorization: "Bearer tok-alice" } },
    );
    expect(demoMatchups.status).toBe(200);
    const demoJson = (await demoMatchups.json()) as {
      matchups: { home: { totalPoints: number }; away: { totalPoints: number } }[];
    };
    expect(demoJson.matchups).toHaveLength(3);
    expect(demoJson.matchups.some((m) => m.home.totalPoints > 0 || m.away.totalPoints > 0)).toBe(
      true,
    );

    const demoInvRes = await fetch(`${baseUrl}/api/leagues/${demo.league.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 2 }),
    });
    const demoInv = (await demoInvRes.json()) as { inviteCode: string };
    await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: demoInv.inviteCode }),
    });
    const bobSimAttempt = await fetch(
      `${baseUrl}/api/leagues/${demo.league.leagueId}/demo/simulate`,
      {
        method: "POST",
        headers: { authorization: "Bearer tok-bob" },
      },
    );
    expect(bobSimAttempt.status).toBe(403);
    await expect(bobSimAttempt.json()).resolves.toMatchObject({ code: "FORBIDDEN_COMMISSIONER" });

    // Odd 7-member count adds League Median ghost -> 4 matchups
    const demoOddMatchups = await fetch(
      `${baseUrl}/api/leagues/${demo.league.leagueId}/weeks/2/matchups`,
      { headers: { authorization: "Bearer tok-alice" } },
    );
    expect(demoOddMatchups.status).toBe(200);
    const demoOddJson = (await demoOddMatchups.json()) as {
      matchups: { away: { isLeagueMedian: boolean } }[];
    };
    expect(demoOddJson.matchups).toHaveLength(4);
    expect(demoOddJson.matchups.some((m) => m.away.isLeagueMedian)).toBe(true);

    // Simulator metrics ingested via API score in Demo Leagues (isDemo: true) but MUST be excluded in Real Leagues (isDemo: false)
    for (const tok of ["tok-alice", "tok-bob"]) {
      const simIngest = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ source: "simulator", localDate: "2026-04-07", steps: 10000 }),
      });
      expect(simIngest.status).toBe(200);
    }

    const demoWithSim = await fetch(
      `${baseUrl}/api/leagues/${demo.league.leagueId}/weeks/2/matchups`,
      { headers: { authorization: "Bearer tok-alice" } },
    );
    const demoWithSimJson = (await demoWithSim.json()) as {
      matchups: {
        home: { userId: string; ownBreakdown: { ownTotalPoints: number } };
        away: { userId: string; ownBreakdown: { ownTotalPoints: number } };
      }[];
    };
    const aliceDemoSide = demoWithSimJson.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-alice");
    expect(aliceDemoSide?.ownBreakdown.ownTotalPoints).toBeGreaterThan(0);

    const realCreate = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Real League Control",
        isDemo: false,
        timezone: "UTC",
        seasonStartDate: "2026-03-30",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
      }),
    });
    expect(realCreate.status).toBe(201);
    const { league: realLeague } = (await realCreate.json()) as {
      league: { leagueId: string };
    };
    const realInvRes = await fetch(`${baseUrl}/api/leagues/${realLeague.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 2 }),
    });
    const realInv = (await realInvRes.json()) as { inviteCode: string };
    const realJoin = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: realInv.inviteCode }),
    });
    expect(realJoin.status).toBe(200);

    const realW2 = await fetch(`${baseUrl}/api/leagues/${realLeague.leagueId}/weeks/2/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(realW2.status).toBe(200);
    const realW2Json = (await realW2.json()) as {
      matchups: {
        home: {
          userId: string;
          ownBreakdown: { ownTotalPoints: number };
          totalPoints: number;
        };
        away: {
          userId: string;
          ownBreakdown: { ownTotalPoints: number };
          totalPoints: number;
        };
      }[];
    };
    expect(realW2Json.matchups).toHaveLength(1);
    for (const side of realW2Json.matchups.flatMap((m) => [m.home, m.away])) {
      expect(side.ownBreakdown.ownTotalPoints).toBe(0);
      expect(side.totalPoints).toBe(0);
    }

    const realStandings = await fetch(
      `${baseUrl}/api/leagues/${realLeague.leagueId}/standings?includeProvisional=true`,
      { headers: { authorization: "Bearer tok-alice" } },
    );
    expect(realStandings.status).toBe(200);
    const realStandingsJson = (await realStandings.json()) as {
      standings: { pointsFor: number }[];
    };
    expect(realStandingsJson.standings.every((s) => s.pointsFor === 0)).toBe(true);
  });

  it("enforces public invite preview privacy, schedule locks, team/league lifecycle updates, ACL cleanup on leave/delete, cheeringForMe secrecy, and Starter-Tier write guards", async () => {
    let nowIso = "2026-04-08T12:00:00.000Z";
    const store = new InMemoryAppStore();
    let upsertMatchupCalls = 0;
    const origUpsert = store.upsertWeeklyMatchups.bind(store);
    store.upsertWeeklyMatchups = async (matchups) => {
      upsertMatchupCalls += 1;
      return origUpsert(matchups);
    };

    const verifier: AuthVerifier = {
      async verifyUserToken(token: string) {
        const users: Record<string, { uid: string; displayName: string }> = {
          "tok-alice": { uid: "u-alice", displayName: "Alice" },
          "tok-bob": { uid: "u-bob", displayName: "Bob" },
          "tok-carol": { uid: "u-carol", displayName: "Carol" },
          "tok-dave": { uid: "u-dave", displayName: "Dave" },
          "tok-eve": { uid: "u-eve", displayName: "Eve" },
        };
        return users[token] ?? null;
      },
    };
    const srv = createAppServer({
      store,
      authVerifier: verifier,
      now: () => new Date(nowIso),
    });
    servers.push(srv);
    await new Promise<void>((resolveListen) => {
      srv.listen(0, "127.0.0.1", () => resolveListen());
    });
    const baseUrl = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;

    // Control characters rejected on POST /api/leagues and missing inviteCode rejected on preview
    expect(
      (
        await fetch(`${baseUrl}/api/leagues`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ name: "Bad\u0007League", timezone: "UTC" }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/invites/preview`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);

    // 1. Pre-season league starting next Monday (2026-04-13, currentWeekNumber === 0)
    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Spring Classic",
        timezone: "UTC",
        seasonStartDate: "2026-04-13",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { league: { leagueId: string } };
    const leagueId = created.league.leagueId;

    // Solo commissioner cannot lock schedule -> 409 NEED_MORE_MEMBERS
    const soloLock = await fetch(`${baseUrl}/api/leagues/${leagueId}/lock-schedule`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(soloLock.status).toBe(409);
    await expect(soloLock.json()).resolves.toMatchObject({ code: "NEED_MORE_MEMBERS" });

    // Unauthenticated POST /api/leagues/invites/preview handles unknown & valid codes without leaking private IDs
    const missingPreview = await fetch(`${baseUrl}/api/leagues/invites/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: "ff_inv_doesnotexist" }),
    });
    expect(missingPreview.status).toBe(200);
    await expect(missingPreview.json()).resolves.toMatchObject({
      valid: false,
      status: "INVITE_INVALID",
    });

    const inv1Res = await fetch(`${baseUrl}/api/leagues/${leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 1, expiresInHours: 1 }),
    });
    const inv1 = (await inv1Res.json()) as { inviteId: string; inviteCode: string };

    const validPreviewRes = await fetch(`${baseUrl}/api/leagues/invites/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: inv1.inviteCode }),
    });
    expect(validPreviewRes.status).toBe(200);
    const validPreview = (await validPreviewRes.json()) as Record<string, unknown>;
    expect(validPreview).toEqual({
      valid: true,
      status: "VALID",
      leagueName: "Spring Classic",
      commissionerName: "Alice",
      memberCount: 1,
      maxMembers: 12,
      seasonStartDate: "2026-04-13",
      timezone: "UTC",
      totalWeeks: 6,
      regularSeasonWeeks: 4,
      isDemo: false,
    });
    expect(validPreview.leagueId).toBeUndefined();
    expect(validPreview.memberUids).toBeUndefined();
    expect(validPreview.memberProfiles).toBeUndefined();
    expect(validPreview.inviteId).toBeUndefined();

    // Revoked invite status
    await fetch(`${baseUrl}/api/leagues/${leagueId}/invites/${inv1.inviteId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-alice" },
    });
    const revokedPreview = await fetch(`${baseUrl}/api/leagues/invites/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: inv1.inviteCode }),
    });
    await expect(revokedPreview.json()).resolves.toMatchObject({
      valid: false,
      status: "INVITE_REVOKED",
    });

    // Expired invite status
    const invExpRes = await fetch(`${baseUrl}/api/leagues/${leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 5, expiresInHours: 1 }),
    });
    const invExp = (await invExpRes.json()) as { inviteCode: string };
    nowIso = "2026-04-08T14:00:00.000Z";
    const expiredPreview = await fetch(`${baseUrl}/api/leagues/invites/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: invExp.inviteCode }),
    });
    await expect(expiredPreview.json()).resolves.toMatchObject({
      valid: false,
      status: "INVITE_EXPIRED",
    });
    nowIso = "2026-04-08T12:00:00.000Z";

    // Create limited single-use invite & multi-use invite; Bob joins via single-use -> exhausted
    const invOneUseRes = await fetch(`${baseUrl}/api/leagues/${leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 1, expiresInHours: 72 }),
    });
    const invOneUse = (await invOneUseRes.json()) as { inviteCode: string };
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/join`, {
          method: "POST",
          headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
          body: JSON.stringify({ inviteCode: invOneUse.inviteCode }),
        })
      ).status,
    ).toBe(200);

    const exhaustedPreview = await fetch(`${baseUrl}/api/leagues/invites/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: invOneUse.inviteCode }),
    });
    await expect(exhaustedPreview.json()).resolves.toMatchObject({
      valid: false,
      status: "INVITE_EXHAUSTED",
    });

    // 2. Display name update & anti-spoof validation
    for (const badName of ["League Median", " median ", "Admin", "Bad\u0007Name"]) {
      const spoofRes = await fetch(`${baseUrl}/api/leagues/${leagueId}/members/me`, {
        method: "PATCH",
        headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
        body: JSON.stringify({ displayName: badName }),
      });
      expect(spoofRes.status).toBe(400);
      await expect(spoofRes.json()).resolves.toMatchObject({ code: "INVALID_DISPLAY_NAME" });
    }
    const nonMemberRename = await fetch(`${baseUrl}/api/leagues/${leagueId}/members/me`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-eve", "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Eve Intruder" }),
    });
    expect(nonMemberRename.status).toBe(403);

    const bobRename = await fetch(`${baseUrl}/api/leagues/${leagueId}/members/me`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Coach Bob" }),
    });
    expect(bobRename.status).toBe(200);
    await expect(bobRename.json()).resolves.toMatchObject({
      profile: { uid: "u-bob", displayName: "Coach Bob" },
    });

    // 3. Pre-season settings editable cleanly; control characters rejected; non-commish leave removes ACL
    const badLeagueRename = await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ name: "Bad\u0007League" }),
    });
    expect(badLeagueRename.status).toBe(400);

    const preSeasonPatch = await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Spring Classic Revised",
        timezone: "America/New_York",
        seasonStartDate: "2026-04-21",
        totalWeeks: 8,
        regularSeasonWeeks: 6,
        useLeagueMedian: false,
      }),
    });
    expect(preSeasonPatch.status).toBe(200);
    const patchedJson = (await preSeasonPatch.json()) as {
      league: { name: string; timezone: string; seasonStartDate: string; totalWeeks: number };
      weeks: unknown[];
    };
    expect(patchedJson.league).toMatchObject({
      name: "Spring Classic Revised",
      timezone: "America/New_York",
      seasonStartDate: "2026-04-20",
      totalWeeks: 8,
    });
    expect(patchedJson.weeks).toHaveLength(8);

    // Move season start back to Monday 2026-04-13 for upcoming Week 1 check
    await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ timezone: "UTC", seasonStartDate: "2026-04-13" }),
    });

    // Commissioner cannot leave while multi-member; Bob can leave pre-season and loses ACL
    const commishLeaveFail = await fetch(`${baseUrl}/api/leagues/${leagueId}/leave`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(commishLeaveFail.status).toBe(409);
    await expect(commishLeaveFail.json()).resolves.toMatchObject({
      code: "COMMISSIONER_CANNOT_LEAVE",
    });

    const bobLeave = await fetch(`${baseUrl}/api/leagues/${leagueId}/leave`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob" },
    });
    expect(bobLeave.status).toBe(200);
    const bobAfterLeave = await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
      headers: { authorization: "Bearer tok-bob" },
    });
    expect(bobAfterLeave.status).toBe(403);

    // Re-join Bob, Carol, Dave (4-member league)
    const multiInvRes = await fetch(`${baseUrl}/api/leagues/${leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 10, expiresInHours: 168 }),
    });
    const multiInv = (await multiInvRes.json()) as { inviteCode: string };
    for (const tok of ["tok-bob", "tok-carol", "tok-dave"]) {
      const r = await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: multiInv.inviteCode }),
      });
      expect(r.status).toBe(200);
    }

    // 4. Pre-lock: upcoming week skips upsertWeeklyMatchups & hides cheeringForMe
    upsertMatchupCalls = 0;
    const preLockW1Res = await fetch(`${baseUrl}/api/leagues/${leagueId}/weeks/1/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(preLockW1Res.status).toBe(200);
    expect(upsertMatchupCalls).toBe(0);
    const preLockW1 = (await preLockW1Res.json()) as {
      matchups: { home: { userId: string }; away: { userId: string } }[];
      cheeringForMe: unknown[];
    };
    const aliceW1Match = preLockW1.matchups.find(
      (m) => m.home.userId === "u-alice" || m.away.userId === "u-alice",
    );
    const aliceOppUid =
      aliceW1Match?.home.userId === "u-alice"
        ? aliceW1Match.away.userId
        : (aliceW1Match?.home.userId ?? "");
    const cheererUid = ["u-bob", "u-carol", "u-dave"].find((u) => u !== aliceOppUid) ?? "u-bob";
    const cheererTok = `tok-${cheererUid.slice(2)}`;

    // Pick Ally for Week 1 -> auto-locks schedule & blocks late join with 409 SCHEDULE_LOCKED
    const cheerPickRes = await fetch(`${baseUrl}/api/leagues/${leagueId}/weeks/1/ally-pick`, {
      method: "PUT",
      headers: { authorization: `Bearer ${cheererTok}`, "content-type": "application/json" },
      body: JSON.stringify({ targetUserId: "u-alice", metricCategory: "steps" }),
    });
    expect(cheerPickRes.status).toBe(200);

    const previewLocked = await fetch(`${baseUrl}/api/leagues/invites/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: multiInv.inviteCode }),
    });
    await expect(previewLocked.json()).resolves.toMatchObject({
      valid: false,
      status: "SCHEDULE_LOCKED",
    });

    const lateJoinAttempt = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-eve", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: multiInv.inviteCode }),
    });
    expect(lateJoinAttempt.status).toBe(409);
    await expect(lateJoinAttempt.json()).resolves.toMatchObject({ code: "SCHEDULE_LOCKED" });

    // Before allyPickLockUtc, cheeringForMe MUST be [] AND other users' allyFlex in matchups MUST be redacted,
    // while cheererUid still sees their own saved pre-lock pick.
    const preLockCheerCheck = await fetch(`${baseUrl}/api/leagues/${leagueId}/weeks/1/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const preLockCheerJson = (await preLockCheerCheck.json()) as {
      matchups: {
        home: {
          userId: string;
          allyFlex: {
            valid: boolean;
            targetUserId: string | null;
            metricCategory: string | null;
            points: number;
          };
        };
        away: {
          userId: string;
          allyFlex: {
            valid: boolean;
            targetUserId: string | null;
            metricCategory: string | null;
            points: number;
          };
        };
      }[];
      cheeringForMe: unknown[];
    };
    expect(preLockCheerJson.cheeringForMe).toEqual([]);
    const cheererSideForAlice = preLockCheerJson.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === cheererUid);
    expect(cheererSideForAlice?.allyFlex).toMatchObject({
      valid: false,
      targetUserId: null,
      metricCategory: null,
      points: 0,
    });
    expect(upsertMatchupCalls).toBe(0);

    const cheererOwnView = (await (
      await fetch(`${baseUrl}/api/leagues/${leagueId}/weeks/1/matchups`, {
        headers: { authorization: `Bearer ${cheererTok}` },
      })
    ).json()) as {
      matchups: {
        home: { userId: string; allyFlex: { valid: boolean; targetUserId: string | null } };
        away: { userId: string; allyFlex: { valid: boolean; targetUserId: string | null } };
      }[];
    };
    const cheererOwnSide = cheererOwnView.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === cheererUid);
    expect(cheererOwnSide?.allyFlex).toMatchObject({ valid: true, targetUserId: "u-alice" });

    // Already-enrolled Bob can idempotently re-join even after SCHEDULE_LOCKED
    const reJoinLocked = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: multiInv.inviteCode }),
    });
    expect(reJoinLocked.status).toBe(200);
    await expect(reJoinLocked.json()).resolves.toMatchObject({ ok: true, alreadyMember: true });

    // Non-commissioner cannot call lock-schedule / PATCH / DELETE -> 403 FORBIDDEN_COMMISSIONER
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${leagueId}/lock-schedule`, {
          method: "POST",
          headers: { authorization: "Bearer tok-bob" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
          method: "PATCH",
          headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
          body: JSON.stringify({ name: "Bob Hijack" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
          method: "DELETE",
          headers: { authorization: "Bearer tok-bob" },
        })
      ).status,
    ).toBe(403);

    const commishLockRes = await fetch(`${baseUrl}/api/leagues/${leagueId}/lock-schedule`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(commishLockRes.status).toBe(200);

    // Locked multi-member real league: rename still works, empty PATCH 400, season edits/leave/delete blocked 409
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
          method: "PATCH",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ name: "Spring Classic Live" }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
          method: "PATCH",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);

    const lockedSettingsAttempt = await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ totalWeeks: 10 }),
    });
    expect(lockedSettingsAttempt.status).toBe(409);
    await expect(lockedSettingsAttempt.json()).resolves.toMatchObject({
      code: "SEASON_ALREADY_STARTED",
    });

    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${leagueId}/leave`, {
          method: "POST",
          headers: { authorization: "Bearer tok-bob" },
        })
      ).status,
    ).toBe(409);

    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${leagueId}`, {
          method: "DELETE",
          headers: { authorization: "Bearer tok-alice" },
        })
      ).status,
    ).toBe(409);

    // Advance into active Week 1 (after allyPickLockUtc): cheeringForMe reveals cheerer and matchup upsert persists.
    // Submit a pre-lock Week 2 ally pick targeting u-alice to verify weekNumber & targetUserId isolation!
    nowIso = "2026-04-13T12:00:00.000Z";
    const w2ViewForAlice = (await (
      await fetch(`${baseUrl}/api/leagues/${leagueId}/weeks/2/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      matchups: { home: { userId: string }; away: { userId: string } }[];
    };
    const w2Match = w2ViewForAlice.matchups.find(
      (m) => m.home.userId === "u-alice" || m.away.userId === "u-alice",
    );
    const w2Opp =
      w2Match?.home.userId === "u-alice" ? w2Match.away.userId : (w2Match?.home.userId ?? "");
    const w2CheererUid = ["u-bob", "u-carol", "u-dave"].find((u) => u !== w2Opp) ?? "u-bob";
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${leagueId}/weeks/2/ally-pick`, {
          method: "PUT",
          headers: {
            authorization: `Bearer tok-${w2CheererUid.slice(2)}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ targetUserId: "u-alice", metricCategory: "sleep" }),
        })
      ).status,
    ).toBe(200);

    const postLockCheerCheck = await fetch(`${baseUrl}/api/leagues/${leagueId}/weeks/1/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const postLockCheerJson = (await postLockCheerCheck.json()) as {
      cheeringForMe: { pickerId: string; metricCategory: string }[];
    };
    expect(postLockCheerJson.cheeringForMe).toEqual([
      { pickerId: cheererUid, metricCategory: "steps" },
    ]);
    expect(upsertMatchupCalls).toBeGreaterThanOrEqual(1);

    // Other members do NOT receive Alice's cheeringForMe, and pre-lock Week 2 hides Week 2 cheeringForMe + peer allyFlex
    const bobW1Cheer = (await (
      await fetch(`${baseUrl}/api/leagues/${leagueId}/weeks/1/matchups`, {
        headers: { authorization: "Bearer tok-bob" },
      })
    ).json()) as { cheeringForMe: unknown[] };
    expect(bobW1Cheer.cheeringForMe).toEqual([]);

    const aliceW2Cheer = (await (
      await fetch(`${baseUrl}/api/leagues/${leagueId}/weeks/2/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      cheeringForMe: unknown[];
      matchups: {
        home: { userId: string; allyFlex: { valid: boolean; targetUserId: string | null } };
        away: { userId: string; allyFlex: { valid: boolean; targetUserId: string | null } };
      }[];
    };
    expect(aliceW2Cheer.cheeringForMe).toEqual([]);
    const w2CheererRedacted = aliceW2Cheer.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === w2CheererUid);
    expect(w2CheererRedacted?.allyFlex).toMatchObject({ valid: false, targetUserId: null });

    // 5. Unlocked active real league (currentWeekNumber >= 1, unlocked) enforces 409 SEASON_ALREADY_STARTED
    nowIso = "2026-04-08T12:00:00.000Z";
    const activeUnlockedRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Active Unlocked League",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
      }),
    });
    const activeUnlocked = (await activeUnlockedRes.json()) as { league: { leagueId: string } };
    const activeInv = (await (
      await fetch(`${baseUrl}/api/leagues/${activeUnlocked.league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 5 }),
      })
    ).json()) as { inviteCode: string };
    await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: activeInv.inviteCode }),
    });
    // Verify league is unlocked yet still blocks season edits/leave/delete because currentWeekNumber === 1
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${activeUnlocked.league.leagueId}`, {
          method: "PATCH",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ totalWeeks: 8 }),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${activeUnlocked.league.leagueId}/leave`, {
          method: "POST",
          headers: { authorization: "Bearer tok-bob" },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${activeUnlocked.league.leagueId}`, {
          method: "DELETE",
          headers: { authorization: "Bearer tok-alice" },
        })
      ).status,
    ).toBe(409);

    // Explicit POST /lock-schedule on an unlocked 2-member pre-season league blocks late joins,
    // while pre-season multi-member DELETE succeeds when still unlocked.
    const explicitLockRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Explicit Lock League",
        timezone: "UTC",
        seasonStartDate: "2026-04-13",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
        irPassesPerSeason: 1,
      }),
    });
    const explicitLg = (await explicitLockRes.json()) as { league: { leagueId: string } };
    const explicitInv = (await (
      await fetch(`${baseUrl}/api/leagues/${explicitLg.league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 5 }),
      })
    ).json()) as { inviteCode: string };
    await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: explicitInv.inviteCode }),
    });
    // Invalid playoff gap & lowering irPassesPerSeason below used pass both fail 400
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${explicitLg.league.leagueId}`, {
          method: "PATCH",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ totalWeeks: 5, regularSeasonWeeks: 4 }),
        })
      ).status,
    ).toBe(400);
    await fetch(`${baseUrl}/api/leagues/${explicitLg.league.leagueId}/weeks/2/ir-pass`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob" },
    });
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${explicitLg.league.leagueId}`, {
          method: "PATCH",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ irPassesPerSeason: 0 }),
        })
      ).status,
    ).toBe(400);

    const lockedExplicit = await fetch(
      `${baseUrl}/api/leagues/${explicitLg.league.leagueId}/lock-schedule`,
      {
        method: "POST",
        headers: { authorization: "Bearer tok-alice" },
      },
    );
    expect(lockedExplicit.status).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/join`, {
          method: "POST",
          headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
          body: JSON.stringify({ inviteCode: explicitInv.inviteCode }),
        })
      ).status,
    ).toBe(409);

    // 3-member playoff-week Ally pick also auto-locks schedule; pre-season multi-member DELETE succeeds when unlocked
    const threePlayoffRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Three Playoff League",
        timezone: "UTC",
        seasonStartDate: "2026-04-13",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
      }),
    });
    const threeLg = (await threePlayoffRes.json()) as { league: { leagueId: string } };
    const threeInv = (await (
      await fetch(`${baseUrl}/api/leagues/${threeLg.league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 5 }),
      })
    ).json()) as { inviteCode: string };
    for (const tok of ["tok-bob", "tok-carol"]) {
      await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: threeInv.inviteCode }),
      });
    }
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${threeLg.league.leagueId}/weeks/5/ally-pick`, {
          method: "PUT",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ targetUserId: "u-bob", metricCategory: "steps" }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/join`, {
          method: "POST",
          headers: { authorization: "Bearer tok-dave", "content-type": "application/json" },
          body: JSON.stringify({ inviteCode: threeInv.inviteCode }),
        })
      ).status,
    ).toBe(409);

    const preSeasonDelRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Pre-season Deletable",
        timezone: "UTC",
        seasonStartDate: "2026-04-13",
      }),
    });
    const preSeasonDel = (await preSeasonDelRes.json()) as { league: { leagueId: string } };
    const preDelInv = (await (
      await fetch(`${baseUrl}/api/leagues/${preSeasonDel.league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 5 }),
      })
    ).json()) as { inviteCode: string };
    await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: preDelInv.inviteCode }),
    });
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${preSeasonDel.league.leagueId}`, {
          method: "DELETE",
          headers: { authorization: "Bearer tok-alice" },
        })
      ).status,
    ).toBe(200);

    // 6. Week 1 final auto-lock + solo delete & demo lock-schedule 409 / delete succeed
    const w1AutoRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Week 1 Auto Lock",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 2,
        statCorrectionHours: 0,
      }),
    });
    const w1Auto = (await w1AutoRes.json()) as { league: { leagueId: string } };
    const w1Inv = (await (
      await fetch(`${baseUrl}/api/leagues/${w1Auto.league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 5 }),
      })
    ).json()) as { inviteCode: string };
    await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: w1Inv.inviteCode }),
    });
    nowIso = "2026-04-13T12:00:00.000Z";
    await fetch(`${baseUrl}/api/leagues/${w1Auto.league.leagueId}/weeks/1/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    const afterFinalDetail = (await (
      await fetch(`${baseUrl}/api/leagues/${w1Auto.league.leagueId}`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { league: { lockedSchedule?: unknown[] } };
    expect(afterFinalDetail.league.lockedSchedule?.length).toBeGreaterThan(0);

    // Solo leave/delete & demo league lock-schedule rejection + delete
    const soloRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-eve", "content-type": "application/json" },
      body: JSON.stringify({ name: "Solo League", timezone: "UTC", seasonStartDate: "2026-04-06" }),
    });
    const solo = (await soloRes.json()) as { league: { leagueId: string } };
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${solo.league.leagueId}/leave`, {
          method: "POST",
          headers: { authorization: "Bearer tok-eve" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${solo.league.leagueId}`, {
          headers: { authorization: "Bearer tok-eve" },
        })
      ).status,
    ).toBe(404);

    const demoDelRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-eve", "content-type": "application/json" },
      body: JSON.stringify({ name: "Disposable Demo", isDemo: true, timezone: "UTC" }),
    });
    const demoDel = (await demoDelRes.json()) as { league: { leagueId: string } };
    const demoLockAttempt = await fetch(
      `${baseUrl}/api/leagues/${demoDel.league.leagueId}/lock-schedule`,
      {
        method: "POST",
        headers: { authorization: "Bearer tok-eve" },
      },
    );
    expect(demoLockAttempt.status).toBe(409);
    await expect(demoLockAttempt.json()).resolves.toMatchObject({ code: "DEMO_SCHEDULE_DYNAMIC" });

    const deletedDemo = await fetch(`${baseUrl}/api/leagues/${demoDel.league.leagueId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-eve" },
    });
    expect(deletedDemo.status).toBe(200);
    await expect(deletedDemo.json()).resolves.toMatchObject({ ok: true, deleted: true });
  });
});
