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

  async function seedVerifiedSync(store: InMemoryAppStore, userId: string, nowIso: string) {
    await store.createIngestToken({
      tokenId: `tok_preverified_${userId}`,
      tokenHash: `hash_preverified_${userId}`,
      userId,
      label: "Test Verified Watch",
      createdAt: nowIso,
      lastUsedAt: nowIso,
    });
  }

  async function startLeagueServer(
    nowIso = "2026-04-06T12:00:00.000Z",
    options?: { preverifyTestUsers?: boolean },
  ) {
    const store = new InMemoryAppStore();
    if (options?.preverifyTestUsers !== false) {
      const testUids = ["u-alice", "u-bob", "u-carol", "u-dave", "u-eve"];
      for (let i = 1; i <= 30; i++) {
        testUids.push(`u${i}`);
      }
      await Promise.all(testUids.map((uid) => seedVerifiedSync(store, uid, nowIso)));
    }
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
      hostMode: "app",
      urls: {
        appUrl: "https://app.fantasyfitness.club",
        demoUrl: "https://demo.fantasyfitness.club",
        siteUrl: "https://fantasyfitness.club",
      },
      features: {
        demoMode: true,
        appleWatchShortcuts: true,
        appleShortcutUrl: null,
        oauth: { strava: false, fitbit: false },
        mobileApps: { iosAppUrl: null, androidAppUrl: null },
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
      hostMode: "app",
      urls: {
        appUrl: "https://app.fantasyfitness.club",
        demoUrl: "https://demo.fantasyfitness.club",
        siteUrl: "https://fantasyfitness.club",
      },
      features: {
        demoMode: true,
        appleWatchShortcuts: true,
        appleShortcutUrl: null,
        oauth: { strava: false, fitbit: false },
        mobileApps: { iosAppUrl: null, androidAppUrl: null },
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
    await Promise.all(
      ["u-alice", "u-bob", "u-carol", "u-dave", "u-eve"].map((uid) =>
        seedVerifiedSync(store, uid, nowIso),
      ),
    );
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

    // Advance into active Week 1 (after allyPickLockUtc): cheeringForMe reveals cheerer and live GET skips matchup writes.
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
    // Slice 03 quota hardening: live Week 1 reads perform zero redundant Firestore matchup writes.
    expect(upsertMatchupCalls).toBe(0);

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

  it("enforces zero write-on-GET quota hardening, IR Sunday lock, own-points trailing avg, Week-1 median fallback, and /ir-preview", async () => {
    const { store, baseUrl, setNow } = await startLeagueServer("2026-04-04T12:00:00.000Z");
    let upsertCalls = 0;
    const origUpsert = store.upsertWeeklyMatchups.bind(store);
    store.upsertWeeklyMatchups = async (recs) => {
      upsertCalls += 1;
      await origUpsert(recs);
    };

    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Quota & IR Guard",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 2,
        statCorrectionHours: 24,
        irPassesPerSeason: 2,
      }),
    });
    const { league } = (await createRes.json()) as { league: { leagueId: string } };
    const inv = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 10 }),
      })
    ).json()) as { inviteCode: string };
    for (const tok of ["tok-bob", "tok-carol", "tok-dave"]) {
      await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: inv.inviteCode }),
      });
    }

    // Lock Week 1 Ally Flex pre-season so Alice gets Week 1 Ally bonus (to verify IR ignores Ally Flex!)
    const preW1 = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { matchups: { home: { userId: string }; away: { userId: string } }[] };
    expect(upsertCalls).toBe(0);
    const aliceOpp = preW1.matchups
      .map((m) =>
        m.home.userId === "u-alice"
          ? m.away.userId
          : m.away.userId === "u-alice"
            ? m.home.userId
            : null,
      )
      .find((id): id is string => id !== null);
    const allyUid = ["u-bob", "u-carol", "u-dave"].find((u) => u !== aliceOpp) as string;
    await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/ally-pick`, {
      method: "PUT",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ targetUserId: allyUid, metricCategory: "steps" }),
    });

    // Advance into live Week 1 and ingest steps: Alice 10k (10 pts), Bob/Carol/Dave 10k..20k
    setNow("2026-04-08T12:00:00.000Z");
    const stepsByTok: Record<string, number> = {
      "tok-alice": 10000, // 10 own pts (+ ally pts!)
      "tok-bob": 10000, // 10
      "tok-carol": 16000, // 13
      "tok-dave": 4000, // 4 -> median of [10,10,13,4] = 10 -> fallback floor = 7
    };
    for (const [tok, steps] of Object.entries(stepsByTok)) {
      await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ localDate: "2026-04-07", steps }),
      });
    }

    // Repeat GET during "live" performs 0 writes
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      });
      expect(r.status).toBe(200);
    }
    expect(upsertCalls).toBe(0);

    // Week 1 /ir-preview shows league-median fallback (no prior finalized weeks)
    const w1Preview = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/ir-preview?week=1`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      usesLeagueMedianFallback: boolean;
      fallbackFloorPoints: number;
      projectedFloorPoints: number;
      canApply: boolean;
      windowStatus: string;
    };
    expect(w1Preview).toMatchObject({
      usesLeagueMedianFallback: true,
      fallbackFloorPoints: 7,
      projectedFloorPoints: 7,
      canApply: true,
      windowStatus: "live",
    });

    // Dave (4 own pts) applies Week 1 IR pass while live -> Week 1 box score applies 7-pt median fallback floor
    const daveIrRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/ir-pass`, {
      method: "POST",
      headers: { authorization: "Bearer tok-dave" },
    });
    expect(daveIrRes.status).toBe(200);
    const w1AfterDaveIr = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/matchups`, {
        headers: { authorization: "Bearer tok-dave" },
      })
    ).json()) as {
      matchups: {
        home: {
          userId: string;
          irPassApplied?: boolean;
          irPassFloorPoints?: number;
          totalPoints: number;
        };
        away: {
          userId: string;
          irPassApplied?: boolean;
          irPassFloorPoints?: number;
          totalPoints: number;
        };
      }[];
    };
    const daveW1Side = w1AfterDaveIr.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-dave");
    expect(daveW1Side).toMatchObject({
      irPassApplied: true,
      irPassFloorPoints: 7,
      totalPoints: 7,
    });
    expect(upsertCalls).toBe(0);

    // Advance into post-week correcting window (Mon 2026-04-13 06:00Z, within 24h correction)
    setNow("2026-04-13T06:00:00.000Z");
    await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(upsertCalls).toBe(0);

    const irClosedRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/ir-pass`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(irClosedRes.status).toBe(409);
    await expect(irClosedRes.json()).resolves.toMatchObject({ code: "IR_WINDOW_CLOSED" });

    // Advance into finalized Week 1 / live Week 2 (2026-04-14 06:00Z)
    setNow("2026-04-14T06:00:00.000Z");
    await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(upsertCalls).toBe(1);
    await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/matchups`, {
      headers: { authorization: "Bearer tok-bob" },
    });
    await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/matchups`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(upsertCalls).toBe(1); // Zero repeat writes on already-finalized week!

    // Alice's Week 2 IR preview MUST use ownTotalPoints (10 -> 7), excluding Week 1 Ally Flex bonus!
    const w2Preview = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/ir-preview?week=2`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      usesLeagueMedianFallback: boolean;
      trailingOwnTotals: number[];
      projectedFloorPoints: number;
      remainingPasses: number;
      canApply: boolean;
    };
    expect(w2Preview).toMatchObject({
      usesLeagueMedianFallback: false,
      trailingOwnTotals: [10],
      projectedFloorPoints: 7,
      remainingPasses: 2,
      canApply: true,
    });

    const w2IrRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/ir-pass`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(w2IrRes.status).toBe(200);
    const w2Matchups = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      matchups: {
        home: { userId: string; irPassFloorPoints: number; totalPoints: number };
        away: { userId: string; irPassFloorPoints: number; totalPoints: number };
      }[];
    };
    const aliceW2Side = w2Matchups.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-alice");
    expect(aliceW2Side).toMatchObject({ irPassFloorPoints: 7, totalPoints: 7 });
  });

  it("supports scoring presets, 24-member roster cap, preset ruleset switches, and custom Redemption Cup brackets", async () => {
    const { store, baseUrl } = await startLeagueServer("2026-04-04T12:00:00.000Z");

    // Validate maxMembers bounds (<4 and >24 rejected)
    expect(
      (
        await fetch(`${baseUrl}/api/leagues`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ name: "Too Big", maxMembers: 25 }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ name: "Too Small", maxMembers: 3 }),
        })
      ).status,
    ).toBe(400);

    // Create Strength preset league with 24-member cap & Redemption Cup consolation
    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Strength & Endurance League",
        timezone: "America/New_York",
        seasonStartDate: "2026-04-06",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
        scoringPreset: "strength",
        maxMembers: 24,
        consolationBracketName: "Iron Redemption Cup",
        autoRolloverAllyFlex: true,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      league: {
        leagueId: string;
        scoringPreset: string;
        maxMembers: number;
        consolationBracketName: string;
      };
      activeRuleset: { ruleset: { activePointsPerMinute: number } };
    };
    expect(created.league).toMatchObject({
      scoringPreset: "strength",
      maxMembers: 24,
      consolationBracketName: "Iron Redemption Cup",
    });
    expect(created.activeRuleset.ruleset.activePointsPerMinute).toBe(0.35);

    const inv = (await (
      await fetch(`${baseUrl}/api/leagues/${created.league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 25 }),
      })
    ).json()) as { inviteCode: string };

    // Join 13 more managers (14 total > old 12 cap)
    for (let i = 1; i <= 13; i++) {
      const jr = await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer tok-u${i}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: inv.inviteCode }),
      });
      expect(jr.status).toBe(200);
    }

    // Switch future Week 2 preset to endurance via POST /rulesets
    const presetSwitch = await fetch(`${baseUrl}/api/leagues/${created.league.leagueId}/rulesets`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ effectiveFromWeek: 2, presetId: "endurance" }),
    });
    expect(presetSwitch.status).toBe(201);
    const presetSwitchBody = (await presetSwitch.json()) as {
      ruleset: {
        effectiveFromWeek: number;
        ruleset: {
          zone2WeeklyCapMinutes: number;
          activeDailyCapMinutes: number;
          activePointsPerMinute: number;
          cardioTrendWeeklyBonus: number;
        };
      };
    };
    expect(presetSwitchBody.ruleset.effectiveFromWeek).toBe(2);
    expect(presetSwitchBody.ruleset.ruleset).toMatchObject({
      zone2WeeklyCapMinutes: 360,
      activeDailyCapMinutes: 120,
      activePointsPerMinute: 0.25,
      cardioTrendWeeklyBonus: 6,
    });

    const refreshedLeague = (await (
      await fetch(`${baseUrl}/api/leagues/${created.league.leagueId}`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { league: { scoringPreset?: string } };
    expect(refreshedLeague.league.scoringPreset).toBe("endurance");

    // Legacy league missing maxMembers must default to 12 and reject a 13th member with 409 LEAGUE_FULL
    const legacySeedRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ name: "Legacy Cap Seed", timezone: "UTC" }),
    });
    const legacySeedJson = (await legacySeedRes.json()) as {
      league: Parameters<typeof store.createLeagueWithRuleset>[0];
      activeRuleset: Parameters<typeof store.createLeagueWithRuleset>[1];
    };
    const { maxMembers: _omittedCap, ...legacyBase } = legacySeedJson.league;
    const legacyId = "lg-legacy-default-cap";
    await store.createLeagueWithRuleset(
      { ...legacyBase, leagueId: legacyId, name: "Legacy Default Cap" },
      { ...legacySeedJson.activeRuleset, rulesetId: `${legacyId}-rs1`, leagueId: legacyId },
    );
    const legacyInv = (await (
      await fetch(`${baseUrl}/api/leagues/${legacyId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 20 }),
      })
    ).json()) as { inviteCode: string };
    for (let i = 1; i <= 11; i++) {
      const okJoin = await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer tok-u${i + 13}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: legacyInv.inviteCode }),
      });
      expect(okJoin.status).toBe(200);
    }
    const thirteenthJoin = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-u25", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode: legacyInv.inviteCode }),
    });
    expect(thirteenthJoin.status).toBe(409);
    await expect(thirteenthJoin.json()).resolves.toMatchObject({ code: "LEAGUE_FULL" });

    // Verify standings expose custom consolation bracket name replacing "Toilet Bowl"
    const standingsJson = (await (
      await fetch(`${baseUrl}/api/leagues/${created.league.leagueId}/standings`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      consolationBracketName: string;
      playoffBracket: { matchups: { bracket: string; label: string }[] } | null;
    };
    expect(standingsJson.consolationBracketName).toBe("Iron Redemption Cup");
    const consolationMatch = standingsJson.playoffBracket?.matchups.find(
      (m) => m.bracket === "toilet_bowl",
    );
    expect(consolationMatch?.label).toContain("Iron Redemption Cup");
    expect(consolationMatch?.label).not.toContain("Toilet Bowl");
  });

  it("wires 28d cardio baselines, Ally rollover, member shift TZ dayResetHour, and syncTrust privacy", async () => {
    const { store, baseUrl, setNow } = await startLeagueServer("2026-04-04T12:00:00.000Z");

    // 4-member league testing 28d cardio baseline, shift TZ dayResetHour, autoRolloverAllyFlex & syncTrust
    const testLgRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Rollover & Baseline League",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 2,
      }),
    });
    const { league: bLeague } = (await testLgRes.json()) as {
      league: { leagueId: string; consolationBracketName: string };
    };
    expect(bLeague.consolationBracketName).toBe("Redemption Cup");
    const bInv = (await (
      await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 5 }),
      })
    ).json()) as { inviteCode: string };
    for (const tok of ["tok-bob", "tok-carol", "tok-dave"]) {
      await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: bInv.inviteCode }),
      });
    }

    // Invalid dayResetHour rejected (400), valid shift prefs accepted
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/members/me`, {
          method: "PATCH",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ dayResetHour: 13 }),
        })
      ).status,
    ).toBe(400);
    const prefOk = await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/members/me`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ timeZone: "America/Los_Angeles", dayResetHour: 5 }),
    });
    expect(prefOk.status).toBe(200);

    // Pre-season Week 1 Ally Flex pick for Alice (targetBobOrNonOpp)
    const schedView = (await (
      await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      schedule: {
        weekNumber: number;
        matchups: { homeUserId: string; awayUserId: string }[];
      }[];
    };
    const w1Opp = schedView.schedule[0]?.matchups
      .map((m) =>
        m.homeUserId === "u-alice"
          ? m.awayUserId
          : m.awayUserId === "u-alice"
            ? m.homeUserId
            : null,
      )
      .find(Boolean);
    const w1Ally = ["u-bob", "u-carol", "u-dave"].find((u) => u !== w1Opp) as string;
    await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/weeks/1/ally-pick`, {
      method: "PUT",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ targetUserId: w1Ally, metricCategory: "steps" }),
    });

    // Seed 28d trailing cardio baseline snapshot + improved Week 1 snapshot + OAuth/manual hybrid for Bob
    await store.upsertDailySnapshot({
      idempotencyKey: "a".repeat(64),
      userId: "u-alice",
      source: "strava",
      localDate: "2026-03-25",
      steps: 5000,
      sleepMinutes: 420,
      zone2Minutes: 0,
      activeMinutes: 30,
      workoutCount: 0,
      vo2Max: 44,
      restingHr: 60,
      provenance: "oauth",
    });
    await store.upsertDailySnapshot({
      idempotencyKey: "b".repeat(64),
      userId: "u-alice",
      source: "strava",
      localDate: "2026-04-07",
      steps: 5000,
      sleepMinutes: 420,
      zone2Minutes: 0,
      activeMinutes: 30,
      workoutCount: 1,
      vo2Max: 46,
      restingHr: 57,
      provenance: "oauth",
    });
    await store.upsertDailySnapshot({
      idempotencyKey: "c".repeat(64),
      userId: "u-bob",
      source: "strava",
      localDate: "2026-04-07",
      steps: 8000,
      sleepMinutes: 0,
      zone2Minutes: 20,
      activeMinutes: 30,
      workoutCount: 1,
      provenance: "oauth",
    });

    // Shift worker workout at 09:00Z = 02:00 AM LA (before dayResetHour 5) belongs to prior week 2026-04-05, NOT Week 1!
    // Workout at 13:00Z = 06:00 AM LA belongs to Monday 2026-04-06 (Week 1).
    await store.upsertWorkout({
      idempotencyKey: "d".repeat(64),
      userId: "u-alice",
      source: "strava",
      externalId: "night-shift-sunday",
      type: "Run",
      startedAt: "2026-04-06T09:00:00.000Z",
      durationSec: 1800,
      provenance: "oauth",
    });
    await store.upsertWorkout({
      idempotencyKey: "e".repeat(64),
      userId: "u-alice",
      source: "strava",
      externalId: "monday-post-reset",
      type: "Run",
      startedAt: "2026-04-06T13:00:00.000Z",
      durationSec: 1800,
      provenance: "oauth",
    });

    // Advance into Week 1 (2026-04-08): Bob fills manual sleep on top of Strava steps -> patched hybrid
    setNow("2026-04-08T12:00:00.000Z");
    await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-07", sleepMinutes: 430 }),
    });

    const w1Check = (await (
      await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/weeks/1/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      matchups: {
        home: {
          userId: string;
          ownBreakdown: {
            cardioTrendPoints: number;
            dailyBreakdowns: { localDate: string; qualifyingWorkoutCount: number }[];
            syncTrust?: { tier: string; patchedDays: number };
          };
        };
        away: {
          userId: string;
          ownBreakdown: {
            cardioTrendPoints: number;
            dailyBreakdowns: { localDate: string; qualifyingWorkoutCount: number }[];
            syncTrust?: { tier: string; patchedDays: number };
          };
        };
      }[];
    };
    const aliceSide = w1Check.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-alice");
    const bobSide = w1Check.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-bob");
    expect(aliceSide?.ownBreakdown.cardioTrendPoints).toBe(4);
    expect(
      aliceSide?.ownBreakdown.dailyBreakdowns.find((d) => d.localDate === "2026-04-06")
        ?.qualifyingWorkoutCount,
    ).toBe(1);
    expect(bobSide?.ownBreakdown.dailyBreakdowns).toEqual([]); // Raw breakdowns stay redacted
    expect(bobSide?.ownBreakdown.syncTrust).toMatchObject({ tier: "hybrid", patchedDays: 1 });

    // Night-shift lock check: Mon 04:30 AM LA (11:30Z) still allows Alice manual ingest for Week 1; 05:30 AM LA (12:30Z) blocks 409 MANUAL_WINDOW_CLOSED!
    setNow("2026-04-13T11:30:00.000Z");
    expect(
      (
        await fetch(`${baseUrl}/api/ingest/metrics`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ localDate: "2026-04-10", steps: 7000 }),
        })
      ).status,
    ).toBe(200);
    setNow("2026-04-13T12:30:00.000Z");
    const closedShiftIngest = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-10", steps: 7500 }),
    });
    expect(closedShiftIngest.status).toBe(409);
    await expect(closedShiftIngest.json()).resolves.toMatchObject({
      code: "MANUAL_WINDOW_CLOSED",
    });

    // Mid-season TZ/dayResetHour edits reject (409 SEASON_ALREADY_STARTED), while displayName updates succeed (200)
    const tzMidSeasonRes = await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/members/me`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ timeZone: "UTC" }),
    });
    expect(tzMidSeasonRes.status).toBe(409);
    await expect(tzMidSeasonRes.json()).resolves.toMatchObject({ code: "SEASON_ALREADY_STARTED" });

    const resetMidSeasonRes = await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/members/me`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ dayResetHour: 2 }),
    });
    expect(resetMidSeasonRes.status).toBe(409);
    await expect(resetMidSeasonRes.json()).resolves.toMatchObject({
      code: "SEASON_ALREADY_STARTED",
    });

    const nameMidSeasonRes = await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/members/me`, {
      method: "PATCH",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Alice Shift" }),
    });
    expect(nameMidSeasonRes.status).toBe(200);
    const nameMidSeasonJson = (await nameMidSeasonRes.json()) as {
      league: { memberProfiles: Record<string, { displayName: string }> };
    };
    expect(nameMidSeasonJson.league.memberProfiles["u-alice"]?.displayName).toBe("Alice Shift");

    // Once league rawWindow hits "final" (2026-04-14 13:00Z > 12:00Z after 36h UTC correction), LA+5h memberWindow (< 2026-04-15 00:00Z) is STILL locked
    setNow("2026-04-14T13:00:00.000Z");
    const rawFinalIngest = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-10", steps: 7600 }),
    });
    expect(rawFinalIngest.status).toBe(409);
    await expect(rawFinalIngest.json()).resolves.toMatchObject({
      code: "FINALIZED_WEEK_LOCKED",
    });

    const rawFinalIr = await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/weeks/1/ir-pass`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(rawFinalIr.status).toBe(409);
    await expect(rawFinalIr.json()).resolves.toMatchObject({ code: "WEEK_FINALIZED" });

    const rawFinalPreview = (await (
      await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/ir-preview?week=1`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { windowStatus: string; canApply: boolean };
    expect(rawFinalPreview).toMatchObject({ windowStatus: "final", canApply: false });

    // Advance into locked Week 2 without placing an explicit Week 2 Ally pick -> Alice's pick auto-rolls over avoiding W2 opponent
    setNow("2026-04-14T15:00:00.000Z");
    const w2Check = (await (
      await fetch(`${baseUrl}/api/leagues/${bLeague.leagueId}/weeks/2/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      matchups: {
        home: {
          userId: string;
          allyFlex: {
            valid: boolean;
            targetUserId: string | null;
            isAutoRolledOver?: boolean;
          };
        };
        away: {
          userId: string;
          allyFlex: {
            valid: boolean;
            targetUserId: string | null;
            isAutoRolledOver?: boolean;
          };
        };
      }[];
    };
    const aliceW2Match = w2Check.matchups.find(
      (m) => m.home.userId === "u-alice" || m.away.userId === "u-alice",
    );
    const aliceW2Side =
      aliceW2Match?.home.userId === "u-alice" ? aliceW2Match.home : aliceW2Match?.away;
    const aliceW2Opp =
      aliceW2Match?.home.userId === "u-alice"
        ? aliceW2Match.away.userId
        : aliceW2Match?.home.userId;
    expect(aliceW2Side?.allyFlex.valid).toBe(true);
    expect(aliceW2Side?.allyFlex.isAutoRolledOver).toBe(true);
    expect(aliceW2Side?.allyFlex.targetUserId).not.toBe(aliceW2Opp);
    expect(aliceW2Side?.allyFlex.targetUserId).not.toBe("u-alice");
  });

  it("supports mid-season commissioner drop preserving past box scores/standings and private Locker Room chat & reactions", async () => {
    const { baseUrl, setNow } = await startLeagueServer("2026-04-04T12:00:00.000Z");

    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Locker Room & Dropout League",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 2,
        statCorrectionHours: 0,
      }),
    });
    expect(createRes.status).toBe(201);
    const { league } = (await createRes.json()) as { league: { leagueId: string } };
    const otherLeague = (await (
      await fetch(`${baseUrl}/api/leagues`, {
        method: "POST",
        headers: { authorization: "Bearer tok-eve", "content-type": "application/json" },
        body: JSON.stringify({ name: "Eve Cross League", timezone: "UTC" }),
      })
    ).json()) as { league: { leagueId: string } };

    const inv = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 10 }),
      })
    ).json()) as { inviteCode: string };
    for (const tok of ["tok-bob", "tok-carol", "tok-dave"]) {
      await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: inv.inviteCode }),
      });
    }

    // Mint personal sync token to confirm social routes reject sync tokens (403 FORBIDDEN_TOKEN_SCOPE)
    const tokRes = (await (
      await fetch(`${baseUrl}/api/tokens/ingest`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ label: "Scope Guard" }),
      })
    ).json()) as { token: string };
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages`, {
          headers: { authorization: `Bearer ${tokRes.token}` },
        })
      ).status,
    ).toBe(403);

    // Pre-season Week 1: deterministically pick a manager NOT facing Bob so picker ALWAYS drafts Bob as Ally Flex
    const w1View = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { matchups: { home: { userId: string }; away: { userId: string } }[] };
    const bobW1Opp = w1View.matchups
      .map((m) =>
        m.home.userId === "u-bob"
          ? m.away.userId
          : m.away.userId === "u-bob"
            ? m.home.userId
            : null,
      )
      .find(Boolean) as string;
    const pickerUid = (["u-alice", "u-carol", "u-dave"] as const).find(
      (u) => u !== bobW1Opp,
    ) as string;
    const pickerTok = `tok-${pickerUid.slice(2)}`;
    const preAllyRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/ally-pick`, {
      method: "PUT",
      headers: { authorization: `Bearer ${pickerTok}`, "content-type": "application/json" },
      body: JSON.stringify({ targetUserId: "u-bob", metricCategory: "steps" }),
    });
    expect(preAllyRes.status).toBe(200);

    // Week 1 ingest & social chat
    setNow("2026-04-08T12:00:00.000Z");
    await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-07", steps: 10000 }),
    });
    await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ localDate: "2026-04-07", steps: 8000 }),
    });

    // Validation & IDOR guards on Locker Room Chat
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages`, {
          method: "POST",
          headers: { authorization: "Bearer tok-eve", "content-type": "application/json" },
          body: JSON.stringify({ body: "Crasher" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ body: "x".repeat(281) }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ body: "bad\u0000msg" }),
        })
      ).status,
    ).toBe(400);

    const postDave = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages`, {
      method: "POST",
      headers: { authorization: "Bearer tok-dave", "content-type": "application/json" },
      body: JSON.stringify({ body: "Week 1 push!", weekNumber: 1 }),
    });
    expect(postDave.status).toBe(201);
    const { message: daveMsg } = (await postDave.json()) as {
      message: { messageId: string; reactions: Record<string, string[]> };
    };

    const postCarol = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({ body: "Lets go team", weekNumber: 1 }),
    });
    const { message: carolMsg } = (await postCarol.json()) as {
      message: { messageId: string };
    };

    // Reaction validation, non-member 403, cross-league 404 IDOR, and toggle on -> toggle off
    expect(
      (
        await fetch(
          `${baseUrl}/api/leagues/${league.leagueId}/messages/${daveMsg.messageId}/reactions`,
          {
            method: "POST",
            headers: { authorization: "Bearer tok-eve", "content-type": "application/json" },
            body: JSON.stringify({ emoji: "🔥" }),
          },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(
          `${baseUrl}/api/leagues/${otherLeague.league.leagueId}/messages/${daveMsg.messageId}/reactions`,
          {
            method: "POST",
            headers: { authorization: "Bearer tok-eve", "content-type": "application/json" },
            body: JSON.stringify({ emoji: "🔥" }),
          },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(
          `${baseUrl}/api/leagues/${league.leagueId}/messages/${daveMsg.messageId}/reactions`,
          {
            method: "POST",
            headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
            body: JSON.stringify({ emoji: "🤡" }),
          },
        )
      ).status,
    ).toBe(400);
    const reactOn = (await (
      await fetch(
        `${baseUrl}/api/leagues/${league.leagueId}/messages/${daveMsg.messageId}/reactions`,
        {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ emoji: "🔥" }),
        },
      )
    ).json()) as { message: { reactions: Record<string, string[]> } };
    expect(reactOn.message.reactions["🔥"]).toEqual(["u-alice"]);

    const reactOff = (await (
      await fetch(
        `${baseUrl}/api/leagues/${league.leagueId}/messages/${daveMsg.messageId}/reactions`,
        {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ emoji: "🔥" }),
        },
      )
    ).json()) as { message: { reactions: Record<string, string[]> } };
    expect(reactOff.message.reactions["🔥"]).toBeUndefined();

    // Non-author non-commissioner Dave cannot delete Carol's message (403); cross-league delete -> 404; commissioner Alice can delete
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages/${carolMsg.messageId}`, {
          method: "DELETE",
          headers: { authorization: "Bearer tok-dave" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(
          `${baseUrl}/api/leagues/${otherLeague.league.leagueId}/messages/${daveMsg.messageId}`,
          {
            method: "DELETE",
            headers: { authorization: "Bearer tok-eve" },
          },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages/${carolMsg.messageId}`, {
          method: "DELETE",
          headers: { authorization: "Bearer tok-alice" },
        })
      ).status,
    ).toBe(200);

    // Advance into Week 2 (Week 1 finalized) and test mid-season drop of Bob
    setNow("2026-04-14T12:00:00.000Z");
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/members/u-bob/drop`, {
          method: "POST",
          headers: { authorization: "Bearer tok-carol" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/members/u-alice/drop`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice" },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/members/u-bob/drop`, {
          method: "POST",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ fromWeekNumber: 1 }),
        })
      ).status,
    ).toBe(409);

    const dropBobRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/members/u-bob/drop`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ reason: "Injury pause" }),
    });
    expect(dropBobRes.status).toBe(200);
    const dropped = (await dropBobRes.json()) as {
      fromWeekNumber: number;
      league: { memberUids: string[]; departedMembers: Record<string, { displayName: string }> };
      schedule: {
        weekNumber: number;
        matchups: { homeUserId: string; awayUserId: string }[];
      }[];
    };
    expect(dropped.fromWeekNumber).toBe(2);
    expect(dropped.league.memberUids).not.toContain("u-bob");
    expect(dropped.league.departedMembers["u-bob"]?.displayName).toBe("Bob");

    // Week 1 preserves Bob; Week 2 replaces Bob with LEAGUE_MEDIAN on awayUserId
    expect(
      dropped.schedule[0]?.matchups.some(
        (m) => m.homeUserId === "u-bob" || m.awayUserId === "u-bob",
      ),
    ).toBe(true);
    const w2MedianMatch = dropped.schedule[1]?.matchups.find(
      (m) => m.awayUserId === "LEAGUE_MEDIAN",
    );
    expect(w2MedianMatch).toBeDefined();
    expect(
      dropped.schedule[1]?.matchups.some(
        (m) => m.homeUserId === "u-bob" || m.awayUserId === "u-bob",
      ),
    ).toBe(false);

    // Bob immediately loses ACL access to league & chat
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages`, {
          headers: { authorization: "Bearer tok-bob" },
        })
      ).status,
    ).toBe(403);

    // Historical Week 1 box score still reflects Bob's Week 1 score, departed label & pickerUid's 10 Ally Flex pts!
    const w1PostDrop = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/1/matchups`, {
        headers: { authorization: "Bearer tok-carol" },
      })
    ).json()) as {
      memberProfiles: Record<string, { displayName: string }>;
      matchups: {
        home: {
          userId: string;
          ownBreakdown: { ownTotalPoints: number } | null;
          allyFlex: { valid: boolean; targetUserId: string | null; points: number };
        };
        away: {
          userId: string;
          ownBreakdown: { ownTotalPoints: number } | null;
          allyFlex: { valid: boolean; targetUserId: string | null; points: number };
        };
      }[];
    };
    expect(w1PostDrop.memberProfiles["u-bob"]?.displayName).toContain("Departed");
    const bobHist = w1PostDrop.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-bob");
    expect(bobHist?.ownBreakdown?.ownTotalPoints).toBe(10);
    const pickerHist = w1PostDrop.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === pickerUid);
    expect(pickerHist?.allyFlex).toMatchObject({
      valid: true,
      targetUserId: "u-bob",
      points: 10,
    });

    // Post-drop standings retain 3 active teams & preserve Week 1 records/points against Bob
    const standingsPostDrop = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/standings`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      standings: {
        userId: string;
        wins: number;
        losses: number;
        pointsFor: number;
        pointsAgainst: number;
      }[];
    };
    expect(standingsPostDrop.standings.map((s) => s.userId).sort()).toEqual([
      "u-alice",
      "u-carol",
      "u-dave",
    ]);
    const bobW1OppRow = standingsPostDrop.standings.find((s) => s.userId === bobW1Opp);
    expect(bobW1OppRow).toMatchObject({ losses: 1, pointsAgainst: 10 });
    const alicePostDropRow = standingsPostDrop.standings.find((s) => s.userId === "u-alice");
    expect(alicePostDropRow).toMatchObject({
      pointsFor: pickerUid === "u-alice" ? 18 : 8,
      wins: bobW1Opp === "u-alice" ? 0 : 1,
    });

    // Live Week 2 matchup endpoint pairs active manager against LEAGUE_MEDIAN with zero u-bob sides
    const w2PostDrop = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/2/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      matchups: { home: { userId: string }; away: { userId: string } }[];
    };
    const w2MedianView = w2PostDrop.matchups.find((m) => m.away.userId === "LEAGUE_MEDIAN");
    expect(w2MedianView?.home.userId).toBe(w2MedianMatch?.homeUserId);
    expect(
      w2PostDrop.matchups.some((m) => m.home.userId === "u-bob" || m.away.userId === "u-bob"),
    ).toBe(false);

    // Carol can view filtered message history cleanly
    const msgList = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/messages?week=1&limit=10`, {
        headers: { authorization: "Bearer tok-carol" },
      })
    ).json()) as { messages: { messageId: string; body: string }[] };
    expect(msgList.messages.map((m) => m.messageId)).toEqual([daveMsg.messageId]);
  });

  it("preserves Week 3 playoff bracket and scores when dropping a finalist mid-playoffs effective Week 4", async () => {
    const { baseUrl, setNow } = await startLeagueServer("2026-04-04T12:00:00.000Z");

    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Playoff Drop League",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 2,
        statCorrectionHours: 0,
      }),
    });
    expect(createRes.status).toBe(201);
    const { league } = (await createRes.json()) as { league: { leagueId: string } };

    const inv = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 10 }),
      })
    ).json()) as { inviteCode: string };
    for (const tok of ["tok-bob", "tok-carol", "tok-dave"]) {
      await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: inv.inviteCode }),
      });
    }

    // Seed regular season Week 1 & Week 2 so Alice (1) and Bob (2) win top-2 seeds
    const ingestSteps = async (tok: string, localDate: string, steps: number) => {
      const r = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ localDate, steps }),
      });
      expect(r.status).toBe(200);
    };

    setNow("2026-04-08T12:00:00.000Z");
    await ingestSteps("tok-alice", "2026-04-07", 20000);
    await ingestSteps("tok-bob", "2026-04-07", 18000);
    await ingestSteps("tok-carol", "2026-04-07", 6000);
    await ingestSteps("tok-dave", "2026-04-07", 4000);

    setNow("2026-04-15T12:00:00.000Z");
    await ingestSteps("tok-alice", "2026-04-14", 20000);
    await ingestSteps("tok-bob", "2026-04-14", 18000);
    await ingestSteps("tok-carol", "2026-04-14", 6000);
    await ingestSteps("tok-dave", "2026-04-14", 4000);

    // Week 3 Semifinals: Alice (15) & Bob (13) advance to Week 4 Championship Final
    setNow("2026-04-21T12:00:00.000Z");
    await ingestSteps("tok-alice", "2026-04-21", 20000);
    await ingestSteps("tok-bob", "2026-04-21", 16000);
    await ingestSteps("tok-carol", "2026-04-21", 6000);
    await ingestSteps("tok-dave", "2026-04-21", 4000);

    // Advance into Week 4 (Week 3 finalized): confirm Alice vs Bob in Week 4 bracket BEFORE drop
    setNow("2026-04-27T12:00:00.000Z");
    const preDropStandings = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/standings`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      playoffBracket: {
        matchups: { weekNumber: number; homeUserId: string | null; awayUserId: string | null }[];
      } | null;
    };
    const w4PreBracket =
      preDropStandings.playoffBracket?.matchups.filter((m) => m.weekNumber === 4) ?? [];
    expect(w4PreBracket.some((m) => m.homeUserId === "u-bob" || m.awayUserId === "u-bob")).toBe(
      true,
    );

    // Drop Bob effective Week 4 (after Week 3 Semifinals finalized)
    const dropRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/members/u-bob/drop`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ fromWeekNumber: 4, reason: "Playoff travel" }),
    });
    expect(dropRes.status).toBe(200);

    // Week 3 historical playoff box scores keep Bob's 13-pt Week 3 score intact
    const w3PostDrop = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/3/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      matchups: {
        home: { userId: string; ownBreakdown: { ownTotalPoints: number } | null };
        away: { userId: string; ownBreakdown: { ownTotalPoints: number } | null };
      }[];
    };
    const bobW3Side = w3PostDrop.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === "u-bob");
    expect(bobW3Side?.ownBreakdown?.ownTotalPoints).toBe(13);

    // Standings playoffBracket keeps Week 3 Bob intact and replaces Bob with LEAGUE_MEDIAN in Week 4
    const postDropStandings = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/standings`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      standings: { userId: string }[];
      playoffBracket: {
        matchups: { weekNumber: number; homeUserId: string | null; awayUserId: string | null }[];
      } | null;
    };
    expect(postDropStandings.standings.map((s) => s.userId).sort()).toEqual([
      "u-alice",
      "u-carol",
      "u-dave",
    ]);
    const w3BracketAfter =
      postDropStandings.playoffBracket?.matchups.filter((m) => m.weekNumber === 3) ?? [];
    const w4BracketAfter =
      postDropStandings.playoffBracket?.matchups.filter((m) => m.weekNumber === 4) ?? [];
    expect(w3BracketAfter.some((m) => m.homeUserId === "u-bob" || m.awayUserId === "u-bob")).toBe(
      true,
    );
    expect(w4BracketAfter.some((m) => m.homeUserId === "u-bob" || m.awayUserId === "u-bob")).toBe(
      false,
    );
    expect(
      w4BracketAfter.some((m) => m.homeUserId === "u-alice" && m.awayUserId === "LEAGUE_MEDIAN"),
    ).toBe(true);

    // Week 4 matchup view renders Alice vs LEAGUE_MEDIAN with zero u-bob sides
    const w4Matchups = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/4/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      matchups: { home: { userId: string }; away: { userId: string } }[];
    };
    expect(
      w4Matchups.matchups.some(
        (m) => m.home.userId === "u-alice" && m.away.userId === "LEAGUE_MEDIAN",
      ),
    ).toBe(true);
    expect(
      w4Matchups.matchups.some((m) => m.home.userId === "u-bob" || m.away.userId === "u-bob"),
    ).toBe(false);
  });

  it("allows east-timezone Week N+1 workouts during Week N rawWindow and clamps /ir-preview locksAtUtc", async () => {
    const { baseUrl, setNow } = await startLeagueServer("2026-04-04T12:00:00.000Z");

    const laRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Cross TZ Guard League",
        timezone: "America/Los_Angeles",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 2,
        statCorrectionHours: 0,
      }),
    });
    expect(laRes.status).toBe(201);
    const { league } = (await laRes.json()) as { league: { leagueId: string } };

    const inv = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 10 }),
      })
    ).json()) as { inviteCode: string };
    for (const tok of ["tok-bob", "tok-carol", "tok-dave"]) {
      await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: inv.inviteCode }),
      });
    }

    // Alice plays on East Coast (New York); Bob plays in LA with +5h night-shift reset (12:00Z > 07:00Z raw end)
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/members/me`, {
          method: "PATCH",
          headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
          body: JSON.stringify({ timeZone: "America/New_York" }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/leagues/${league.leagueId}/members/me`, {
          method: "PATCH",
          headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
          body: JSON.stringify({ timeZone: "America/Los_Angeles", dayResetHour: 5 }),
        })
      ).status,
    ).toBe(200);

    // During live Week 1, Bob's /ir-preview locksAtUtc must clamp to rawWeek1 end/final (2026-04-13T07:00:00.000Z), not 12:00Z
    setNow("2026-04-08T12:00:00.000Z");
    const bobPreview = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/ir-preview?week=1`, {
        headers: { authorization: "Bearer tok-bob" },
      })
    ).json()) as { locksAtUtc: string };
    expect(bobPreview.locksAtUtc).toBe("2026-04-13T07:00:00.000Z");

    // Once Week 1 rawWindow is final (Monday 15:00Z > 07:00Z), Alice's Monday 1:00 AM EDT (05:00Z) Week 2 workout MUST NOT be blocked
    setNow("2026-04-13T15:00:00.000Z");
    const earlyMondayRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        source: "simulator",
        workouts: [
          {
            externalId: "ny-early-mon-w2",
            type: "Run",
            startedAt: "2026-04-13T05:00:00.000Z",
            durationSec: 1800,
          },
        ],
      }),
    });
    expect(earlyMondayRes.status).toBe(200);
  });

  it("handles 6-team playoff BYE drops while QF is live and LEAGUE_MEDIAN semifinal advancement without crashes", async () => {
    const { baseUrl, setNow } = await startLeagueServer("2026-04-04T12:00:00.000Z");

    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Six-Team Playoff Edge League",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 5,
        regularSeasonWeeks: 2,
        statCorrectionHours: 0,
      }),
    });
    expect(createRes.status).toBe(201);
    const { league } = (await createRes.json()) as { league: { leagueId: string } };

    const inv = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/invites`, {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ maxUses: 12 }),
      })
    ).json()) as { inviteCode: string };
    const extraToks = ["tok-bob", "tok-carol", "tok-dave", "tok-eve", "tok-u1", "tok-u2", "tok-u3"];
    for (const tok of extraToks) {
      const jr = await fetch(`${baseUrl}/api/leagues/join`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ inviteCode: inv.inviteCode }),
      });
      expect(jr.status).toBe(200);
    }

    const ingestMetrics = async (
      tok: string,
      localDate: string,
      metrics: { steps: number; sleepMinutes?: number; activeMinutes?: number },
    ) => {
      const r = await fetch(`${baseUrl}/api/ingest/metrics`, {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ localDate, ...metrics }),
      });
      expect(r.status).toBe(200);
    };

    // Regular season Weeks 1 & 2: u-alice dominates cleanly for #1 seed (33 pts/wk); all others have distinct step scores below 16k cap
    const weekRegularMetrics: [
      string,
      { steps: number; sleepMinutes?: number; activeMinutes?: number },
    ][] = [
      ["tok-alice", { steps: 16000, sleepMinutes: 450, activeMinutes: 60 }],
      ["tok-bob", { steps: 15000 }],
      ["tok-carol", { steps: 13000 }],
      ["tok-dave", { steps: 11000 }],
      ["tok-eve", { steps: 9000 }],
      ["tok-u1", { steps: 7000 }],
      ["tok-u2", { steps: 5000 }],
      ["tok-u3", { steps: 3000 }],
    ];
    setNow("2026-04-08T12:00:00.000Z");
    for (const [tok, m] of weekRegularMetrics) await ingestMetrics(tok, "2026-04-07", m);
    setNow("2026-04-15T12:00:00.000Z");
    for (const [tok, m] of weekRegularMetrics) await ingestMetrics(tok, "2026-04-14", m);

    // Advance into Week 3 QF (live), confirm u-alice holds #1 BYE and a non-commissioner holds #2 BYE, then drop #2 BYE effective Week 4
    setNow("2026-04-21T12:00:00.000Z");
    const preByeDrop = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/standings`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as {
      playoffBracket: {
        playoffTeams: number;
        matchups: {
          weekNumber: number;
          bracket: string;
          homeSeed?: number | null;
          homeUserId: string | null;
          awayUserId: string | null;
          byeUserId?: string | null;
        }[];
      } | null;
    };
    expect(preByeDrop.playoffBracket?.playoffTeams).toBe(6);
    const sf1Pre = preByeDrop.playoffBracket?.matchups.find(
      (m) => m.weekNumber === 4 && m.homeSeed === 1,
    );
    expect(sf1Pre?.byeUserId).toBe("u-alice");
    const sf2Pre = preByeDrop.playoffBracket?.matchups.find(
      (m) => m.weekNumber === 4 && m.homeSeed === 2,
    );
    expect(sf2Pre).toBeDefined();
    expect(sf2Pre?.awayUserId).toBeNull();
    const droppedByeUid = sf2Pre?.byeUserId ?? "";
    expect(droppedByeUid).toBeTruthy();
    expect(droppedByeUid).not.toBe("u-alice");

    const dropByeRes = await fetch(
      `${baseUrl}/api/leagues/${league.leagueId}/members/${encodeURIComponent(droppedByeUid)}/drop`,
      {
        method: "POST",
        headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
        body: JSON.stringify({ fromWeekNumber: 4, reason: "Out before SF" }),
      },
    );
    expect(dropByeRes.status).toBe(200);

    // While QF Week 3 is still live, Week 4 SF MUST NOT pair departed #2 seed vs LEAGUE_MEDIAN
    const liveQfStandings = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/standings`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as typeof preByeDrop;
    expect(
      liveQfStandings.playoffBracket?.matchups.some(
        (m) =>
          m.weekNumber === 4 &&
          (m.homeUserId === droppedByeUid ||
            m.awayUserId === droppedByeUid ||
            m.byeUserId === droppedByeUid),
      ),
    ).toBe(false);

    const w4WhileLiveQf = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/4/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { matchups: { home: { userId: string }; away: { userId: string } }[] };
    expect(
      w4WhileLiveQf.matchups.some(
        (m) => m.home.userId === droppedByeUid || m.away.userId === droppedByeUid,
      ),
    ).toBe(false);

    const uidToTok: Record<string, string> = {
      "u-alice": "tok-alice",
      "u-bob": "tok-bob",
      "u-carol": "tok-carol",
      "u-dave": "tok-dave",
      "u-eve": "tok-eve",
      u1: "tok-u1",
      u2: "tok-u2",
      u3: "tok-u3",
    };

    // Finalize Week 3 QFs deterministically so each QF homeUserId advances cleanly to Week 4 SF
    setNow("2026-04-21T12:00:00.000Z");
    const qfMatchups =
      preByeDrop.playoffBracket?.matchups.filter(
        (m) => m.weekNumber === 3 && m.bracket === "championship",
      ) ?? [];
    expect(qfMatchups).toHaveLength(2);
    for (const qf of qfMatchups) {
      if (qf.homeUserId && uidToTok[qf.homeUserId]) {
        await ingestMetrics(uidToTok[qf.homeUserId] as string, "2026-04-21", { steps: 14000 });
      }
      if (qf.awayUserId && uidToTok[qf.awayUserId]) {
        await ingestMetrics(uidToTok[qf.awayUserId] as string, "2026-04-21", { steps: 4000 });
      }
    }

    // Determine actual Week 4 SF opponents so Alice and 4 bystanders score 16k steps (Median = 13) while medianChallenger & aliceSemiOpp score 0
    setNow("2026-04-28T12:00:00.000Z");
    const w4BeforeIngest = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/4/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { matchups: { home: { userId: string }; away: { userId: string } }[] };
    const medianMatchPre = w4BeforeIngest.matchups.find((m) => m.away.userId === "LEAGUE_MEDIAN");
    expect(medianMatchPre).toBeDefined();
    const medianChallenger = medianMatchPre?.home.userId;
    const aliceSemiMatch = w4BeforeIngest.matchups.find(
      (m) => m.home.userId === "u-alice" || m.away.userId === "u-alice",
    );
    const aliceSemiOpp =
      aliceSemiMatch?.home.userId === "u-alice"
        ? aliceSemiMatch.away.userId
        : aliceSemiMatch?.home.userId;

    for (const [uid, tok] of Object.entries(uidToTok)) {
      if (uid === droppedByeUid || uid === medianChallenger || uid === aliceSemiOpp) continue;
      await ingestMetrics(tok, "2026-04-28", { steps: 16000 });
    }

    const w4ActiveSf = (await (
      await fetch(`${baseUrl}/api/leagues/${league.leagueId}/weeks/4/matchups`, {
        headers: { authorization: "Bearer tok-alice" },
      })
    ).json()) as { matchups: { home: { userId: string }; away: { userId: string } }[] };
    expect(
      w4ActiveSf.matchups.some(
        (m) => m.away.userId === "LEAGUE_MEDIAN" && m.home.userId !== "LEAGUE_MEDIAN",
      ),
    ).toBe(true);

    // Advance into Week 5 Championship (Week 4 SF finalized: LEAGUE_MEDIAN won Semi 2!) -> MUST return 200 with Alice home vs LEAGUE_MEDIAN away
    setNow("2026-05-05T12:00:00.000Z");
    const champStandingsRes = await fetch(`${baseUrl}/api/leagues/${league.leagueId}/standings`, {
      headers: { authorization: "Bearer tok-alice" },
    });
    expect(champStandingsRes.status).toBe(200);
    const champMatchupsRes = await fetch(
      `${baseUrl}/api/leagues/${league.leagueId}/weeks/5/matchups`,
      { headers: { authorization: "Bearer tok-alice" } },
    );
    expect(champMatchupsRes.status).toBe(200);
    const champMatchups = (await champMatchupsRes.json()) as {
      matchups: { home: { userId: string }; away: { userId: string } }[];
    };
    expect(
      champMatchups.matchups.some(
        (m) => m.home.userId === "u-alice" && m.away.userId === "LEAGUE_MEDIAN",
      ),
    ).toBe(true);
  });

  it("blocks POST /api/leagues and POST /api/leagues/join with 403 SYNC_VERIFICATION_REQUIRED until user verifies data sync", async () => {
    const { baseUrl } = await startLeagueServer("2026-04-21T12:00:00.000Z", {
      preverifyTestUsers: false,
    });

    // Unverified Alice cannot create a non-demo league
    const blockedAliceCreate = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Sync Gate Club",
        timezone: "America/Los_Angeles",
        seasonStartDate: "2026-04-20",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
      }),
    });
    expect(blockedAliceCreate.status).toBe(403);
    await expect(blockedAliceCreate.json()).resolves.toMatchObject({
      code: "SYNC_VERIFICATION_REQUIRED",
    });

    // Alice syncs one real snapshot -> allowed to create a league
    const aliceSnapRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ source: "manual", localDate: "2026-04-21", steps: 8100 }),
    });
    expect(aliceSnapRes.status).toBe(200);

    const createRes = await fetch(`${baseUrl}/api/leagues`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Sync Gate Club",
        timezone: "America/Los_Angeles",
        seasonStartDate: "2026-04-20",
        totalWeeks: 6,
        regularSeasonWeeks: 4,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { league: { leagueId: string } };

    const invRes = await fetch(`${baseUrl}/api/leagues/${created.league.leagueId}/invites`, {
      method: "POST",
      headers: { authorization: "Bearer tok-alice", "content-type": "application/json" },
      body: JSON.stringify({ maxUses: 5 }),
    });
    const { inviteCode } = (await invRes.json()) as { inviteCode: string };

    // Bob is unverified -> 403 SYNC_VERIFICATION_REQUIRED
    const blockedBob = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode }),
    });
    expect(blockedBob.status).toBe(403);
    await expect(blockedBob.json()).resolves.toMatchObject({
      code: "SYNC_VERIFICATION_REQUIRED",
    });

    // Simulator-only data does NOT unlock joining
    await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ source: "simulator", localDate: "2026-04-21", steps: 10000 }),
    });
    const blockedSimBob = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode }),
    });
    expect(blockedSimBob.status).toBe(403);

    // Bob syncs one real snapshot -> allowed to join
    const snapRes = await fetch(`${baseUrl}/api/ingest/metrics`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ source: "manual", localDate: "2026-04-21", steps: 7200 }),
    });
    expect(snapRes.status).toBe(200);

    const joinedBob = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode }),
    });
    expect(joinedBob.status).toBe(200);

    // Existing member who purges data still gets idempotent alreadyMember: true on retry
    const purgeBob = await fetch(`${baseUrl}/api/me/data`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ confirm: "DELETE_MY_DATA" }),
    });
    expect(purgeBob.status).toBe(200);
    const repeatBob = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-bob", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode }),
    });
    expect(repeatBob.status).toBe(200);
    await expect(repeatBob.json()).resolves.toMatchObject({ ok: true, alreadyMember: true });

    // Carol: minted-but-unused watch token stays 403; verified token unlocks 200
    const mintRes = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({ label: "Carol Watch" }),
    });
    const { token: carolSyncToken, tokenId: carolTokenId } = (await mintRes.json()) as {
      token: string;
      tokenId: string;
    };
    const blockedUnusedCarol = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode }),
    });
    expect(blockedUnusedCarol.status).toBe(403);

    const testTokRes = await fetch(`${baseUrl}/api/ingest/test`, {
      method: "POST",
      headers: { authorization: `Bearer ${carolSyncToken}` },
    });
    expect(testTokRes.status).toBe(200);

    // Revoking Carol's only verified token re-locks joining (403)
    const revokeCarol = await fetch(`${baseUrl}/api/tokens/ingest/${carolTokenId}`, {
      method: "DELETE",
      headers: { authorization: "Bearer tok-carol" },
    });
    expect(revokeCarol.status).toBe(200);
    const blockedRevokedCarol = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode }),
    });
    expect(blockedRevokedCarol.status).toBe(403);

    // Re-minting and testing unlocks Carol to join (200)
    const mint2Res = await fetch(`${baseUrl}/api/tokens/ingest`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({ label: "Carol Watch 2" }),
    });
    const { token: carolSyncToken2 } = (await mint2Res.json()) as { token: string };
    await fetch(`${baseUrl}/api/ingest/test`, {
      method: "POST",
      headers: { authorization: `Bearer ${carolSyncToken2}` },
    });

    const joinedCarol = await fetch(`${baseUrl}/api/leagues/join`, {
      method: "POST",
      headers: { authorization: "Bearer tok-carol", "content-type": "application/json" },
      body: JSON.stringify({ inviteCode }),
    });
    expect(joinedCarol.status).toBe(200);
  });
});
