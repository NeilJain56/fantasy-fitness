import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthVerifier } from "./auth.js";
import { InMemoryAppStore } from "./memory-store.js";
import { createAppServer } from "./server.js";

const TEST_USERS: Record<string, { uid: string; email: string; displayName: string }> = {
  "tok-alice": { uid: "u-alice", email: "alice@example.com", displayName: "Alice" },
  "tok-bob": { uid: "u-bob", email: "bob@example.com", displayName: "Bob" },
  "tok-carol": { uid: "u-carol", email: "carol@example.com", displayName: "Carol" },
};

const fakeAuthVerifier: AuthVerifier = {
  async verifyUserToken(idToken: string) {
    return TEST_USERS[idToken] ?? null;
  },
};

interface ProfileBody {
  profile: {
    uid: string;
    teamName: string | null;
    timeZone: string | null;
    dayResetHour: number | null;
    notifications: { allyReminder: boolean; weeklyResult: boolean; syncProblem: boolean };
    updatedAt: string;
  };
  leaguesUpdated?: number;
  lockedLeagueIds?: string[];
}

describe("Account-wide manager profile (/api/me/profile)", () => {
  const servers: ReturnType<typeof createAppServer>[] = [];

  afterEach(async () => {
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
    await store.upsertDailySnapshot({
      idempotencyKey: `${userId}|apple_healthkit|2020-01-01`,
      userId,
      source: "apple_healthkit",
      localDate: "2020-01-01",
      steps: 8000,
      sleepMinutes: 450,
      zone2Minutes: 25,
      activeMinutes: 40,
      workoutCount: 1,
      provenance: "watch",
    });
  }

  async function startServer(nowIso = "2026-04-04T12:00:00.000Z") {
    const store = new InMemoryAppStore();
    await Promise.all(
      ["u-alice", "u-bob", "u-carol"].map((uid) => seedVerifiedSync(store, uid, nowIso)),
    );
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
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const call = (token: string, method: string, path: string, body?: unknown) =>
      fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });

    const createLeague = async (
      token: string,
      overrides: Record<string, unknown> = {},
    ): Promise<{ leagueId: string; memberProfiles: Record<string, { displayName: string }> }> => {
      const res = await call(token, "POST", "/api/leagues", {
        name: "Profile League",
        timezone: "UTC",
        seasonStartDate: "2026-04-06",
        totalWeeks: 4,
        regularSeasonWeeks: 2,
        ...overrides,
      });
      expect(res.status).toBe(201);
      const json = (await res.json()) as {
        league: { leagueId: string; memberProfiles: Record<string, { displayName: string }> };
      };
      return json.league;
    };

    const joinLeague = async (commissionerToken: string, joinerToken: string, leagueId: string) => {
      const inv = await call(commissionerToken, "POST", `/api/leagues/${leagueId}/invites`, {
        maxUses: 5,
      });
      expect(inv.status).toBe(201);
      const { inviteCode } = (await inv.json()) as { inviteCode: string };
      const res = await call(joinerToken, "POST", "/api/leagues/join", { inviteCode });
      expect(res.status).toBe(200);
      return (await res.json()) as {
        league: {
          leagueId: string;
          memberProfiles: Record<string, { displayName: string }>;
          memberPreferences?: Record<string, { timeZone?: string; dayResetHour?: number }>;
        };
      };
    };

    return {
      store,
      baseUrl,
      call,
      createLeague,
      joinLeague,
      setNow: (iso: string) => {
        currentNow = new Date(iso);
      },
    };
  }

  it("returns an empty profile for a new user, validates PATCH input, and rejects sync-token auth", async () => {
    const { call, store, baseUrl } = await startServer();

    const getRes = await call("tok-alice", "GET", "/api/me/profile");
    expect(getRes.status).toBe(200);
    await expect(getRes.json()).resolves.toEqual({
      profile: {
        uid: "u-alice",
        teamName: null,
        timeZone: null,
        dayResetHour: null,
        notifications: { allyReminder: true, weeklyResult: true, syncProblem: true },
        updatedAt: "",
      },
    });

    // Unauthenticated
    expect((await fetch(`${baseUrl}/api/me/profile`)).status).toBe(401);

    for (const [body, code] of [
      [{ timeZone: "Not/AZone" }, "INVALID_TIMEZONE"],
      [{ timeZone: 42 }, "INVALID_TIMEZONE"],
      [{ dayResetHour: 13 }, "INVALID_PAYLOAD"],
      [{ dayResetHour: -1 }, "INVALID_PAYLOAD"],
      [{ dayResetHour: 2.5 }, "INVALID_PAYLOAD"],
      [{ dayResetHour: "5" }, "INVALID_PAYLOAD"],
      [{ teamName: "A" }, "INVALID_DISPLAY_NAME"],
      [{ teamName: "   " }, "INVALID_DISPLAY_NAME"],
      [{ teamName: "x".repeat(41) }, "INVALID_DISPLAY_NAME"],
      [{ teamName: "Admin" }, "INVALID_DISPLAY_NAME"],
      [{ teamName: "League Median" }, "INVALID_DISPLAY_NAME"],
      [{ teamName: null }, "INVALID_DISPLAY_NAME"],
      [{}, "INVALID_PAYLOAD"],
      [{ unrelated: true }, "INVALID_PAYLOAD"],
      [[], "INVALID_PAYLOAD"],
    ] as const) {
      const res = await call("tok-alice", "PATCH", "/api/me/profile", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      await expect(res.json()).resolves.toMatchObject({ code });
    }
    // Failed validation never persists a partial profile
    expect(await store.getUserProfile("u-alice")).toBeNull();

    // Valid PATCH persists and GET reflects it; partial PATCH keeps other fields
    const ok = await call("tok-alice", "PATCH", "/api/me/profile", {
      teamName: "  Alice's   Aces ",
      timeZone: "America/Chicago",
      dayResetHour: 4,
    });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as ProfileBody;
    expect(okBody.profile).toEqual({
      uid: "u-alice",
      teamName: "Alice's Aces",
      timeZone: "America/Chicago",
      dayResetHour: 4,
      notifications: { allyReminder: true, weeklyResult: true, syncProblem: true },
      updatedAt: "2026-04-04T12:00:00.000Z",
    });
    expect(okBody.leaguesUpdated).toBe(0);
    expect(okBody.lockedLeagueIds).toEqual([]);

    const partial = await call("tok-alice", "PATCH", "/api/me/profile", { dayResetHour: null });
    expect(partial.status).toBe(200);
    const fetched = (await (
      await call("tok-alice", "GET", "/api/me/profile")
    ).json()) as ProfileBody;
    expect(fetched.profile).toMatchObject({
      teamName: "Alice's Aces",
      timeZone: "America/Chicago",
      dayResetHour: null,
    });

    // Profiles are per-user: Bob still sees an empty profile
    const bobGet = (await (await call("tok-bob", "GET", "/api/me/profile")).json()) as ProfileBody;
    expect(bobGet.profile).toMatchObject({ uid: "u-bob", teamName: null });

    // Personal ff_sync_ ingest tokens are rejected like other /api/me routes
    const mint = await call("tok-alice", "POST", "/api/tokens/ingest", { label: "Watch" });
    expect(mint.status).toBe(201);
    const { token: ingestToken } = (await mint.json()) as { token: string };
    for (const [method, body] of [
      ["GET", undefined],
      ["PATCH", { teamName: "Hijacked" }],
    ] as const) {
      const scoped = await call(ingestToken, method, "/api/me/profile", body);
      expect(scoped.status).toBe(403);
      await expect(scoped.json()).resolves.toMatchObject({ code: "FORBIDDEN_TOKEN_SCOPE" });
    }
    expect((await store.getUserProfile("u-alice"))?.teamName).toBe("Alice's Aces");
  });

  it("PATCH teamName renames the user in every league they belong to without touching other members", async () => {
    const { call, store, createLeague, joinLeague } = await startServer();

    const owned = await createLeague("tok-alice", { name: "Alice Owned" });
    const joined = await createLeague("tok-bob", { name: "Bob Owned" });
    await joinLeague("tok-bob", "tok-alice", joined.leagueId);
    await joinLeague("tok-bob", "tok-carol", joined.leagueId);
    const unrelated = await createLeague("tok-carol", { name: "Carol Solo" });

    const res = await call("tok-alice", "PATCH", "/api/me/profile", { teamName: "Ace Squad" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ProfileBody;
    expect(body.leaguesUpdated).toBe(2);
    expect(body.lockedLeagueIds).toEqual([]);

    const ownedAfter = await store.getLeagueById(owned.leagueId);
    const joinedAfter = await store.getLeagueById(joined.leagueId);
    const unrelatedAfter = await store.getLeagueById(unrelated.leagueId);
    expect(ownedAfter?.memberProfiles["u-alice"]?.displayName).toBe("Ace Squad");
    expect(joinedAfter?.memberProfiles["u-alice"]?.displayName).toBe("Ace Squad");
    expect(joinedAfter?.memberProfiles["u-bob"]?.displayName).toBe("Bob");
    expect(joinedAfter?.memberProfiles["u-carol"]?.displayName).toBe("Carol");
    expect(unrelatedAfter?.memberProfiles["u-alice"]).toBeUndefined();

    // A teamName-only PATCH never touches timezone prefs, even in a started season
    expect(ownedAfter?.memberPreferences?.["u-alice"]).toBeUndefined();

    // League detail API exposes the new name to other members
    const detail = (await (
      await call("tok-bob", "GET", `/api/leagues/${joined.leagueId}`)
    ).json()) as { league: { memberProfiles: Record<string, { displayName: string }> } };
    expect(detail.league.memberProfiles["u-alice"]?.displayName).toBe("Ace Squad");
  });

  it("applies timezone/day reset only to pre-season leagues and reports started or schedule-locked leagues", async () => {
    const { call, store, createLeague, joinLeague, setNow } = await startServer(
      "2026-04-04T12:00:00.000Z",
    );

    const startsSoon = await createLeague("tok-alice", {
      name: "Starts Apr 6",
      seasonStartDate: "2026-04-06",
    });
    const startsLater = await createLeague("tok-alice", {
      name: "Starts May 4",
      seasonStartDate: "2026-05-04",
    });
    const lockedLater = await createLeague("tok-alice", {
      name: "Locked May 4",
      seasonStartDate: "2026-05-04",
    });

    // Existing per-league prefs on the soon-to-start league
    const seeded = await call(
      "tok-alice",
      "PATCH",
      `/api/leagues/${startsSoon.leagueId}/members/me`,
      {
        timeZone: "America/New_York",
        dayResetHour: 2,
      },
    );
    expect(seeded.status).toBe(200);
    await joinLeague("tok-alice", "tok-bob", lockedLater.leagueId);
    const locked = await store.lockLeagueSchedule(lockedLater.leagueId, "2026-04-04T12:00:00.000Z");
    expect(locked?.lockedSchedule?.length).toBeGreaterThan(0);

    // Fast-forward into Week 1 of the April league
    setNow("2026-04-08T12:00:00.000Z");
    const res = await call("tok-alice", "PATCH", "/api/me/profile", {
      teamName: "Night Owls",
      timeZone: "America/Los_Angeles",
      dayResetHour: 5,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ProfileBody;
    expect(body.leaguesUpdated).toBe(3);
    expect([...(body.lockedLeagueIds ?? [])].sort()).toEqual(
      [startsSoon.leagueId, lockedLater.leagueId].sort(),
    );

    const soonAfter = await store.getLeagueById(startsSoon.leagueId);
    const laterAfter = await store.getLeagueById(startsLater.leagueId);
    const lockedAfter = await store.getLeagueById(lockedLater.leagueId);

    // Started league: prefs unchanged, but team name still applied
    expect(soonAfter?.memberPreferences?.["u-alice"]).toEqual({
      timeZone: "America/New_York",
      dayResetHour: 2,
    });
    expect(soonAfter?.memberProfiles["u-alice"]?.displayName).toBe("Night Owls");
    // Schedule-locked league: prefs untouched
    expect(lockedAfter?.memberPreferences?.["u-alice"]).toBeUndefined();
    expect(lockedAfter?.memberProfiles["u-alice"]?.displayName).toBe("Night Owls");
    // Pre-season league: prefs applied
    expect(laterAfter?.memberPreferences?.["u-alice"]).toEqual({
      timeZone: "America/Los_Angeles",
      dayResetHour: 5,
    });

    // Clearing the profile timezone clears it in pre-season leagues only
    const cleared = await call("tok-alice", "PATCH", "/api/me/profile", {
      timeZone: null,
      dayResetHour: null,
    });
    expect(cleared.status).toBe(200);
    expect((await store.getLeagueById(startsLater.leagueId))?.memberPreferences?.["u-alice"]).toBe(
      undefined,
    );
    expect(
      (await store.getLeagueById(startsSoon.leagueId))?.memberPreferences?.["u-alice"],
    ).toEqual({ timeZone: "America/New_York", dayResetHour: 2 });
  });

  it("creating or joining a league defaults team name and timezone/day reset from the profile", async () => {
    const { call, createLeague, joinLeague } = await startServer();

    // Without a profile: falls back to auth display name, no prefs
    const plain = await createLeague("tok-carol", { name: "No Profile" });
    expect(plain.memberProfiles["u-carol"]?.displayName).toBe("Carol");

    expect(
      (
        await call("tok-alice", "PATCH", "/api/me/profile", {
          teamName: "Alice Aces",
          timeZone: "Europe/London",
          dayResetHour: 3,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("tok-bob", "PATCH", "/api/me/profile", {
          teamName: "Bob Bombers",
          timeZone: "Asia/Tokyo",
          dayResetHour: 6,
        })
      ).status,
    ).toBe(200);

    // Create: profile team name + prefs applied
    const createRes = await call("tok-alice", "POST", "/api/leagues", {
      name: "Profile Create",
      timezone: "UTC",
      seasonStartDate: "2026-04-06",
      totalWeeks: 4,
      regularSeasonWeeks: 2,
    });
    expect(createRes.status).toBe(201);
    const created = (
      (await createRes.json()) as {
        league: {
          leagueId: string;
          memberProfiles: Record<string, { displayName: string }>;
          memberPreferences?: Record<string, { timeZone?: string; dayResetHour?: number }>;
        };
      }
    ).league;
    expect(created.memberProfiles["u-alice"]?.displayName).toBe("Alice Aces");
    expect(created.memberPreferences?.["u-alice"]).toEqual({
      timeZone: "Europe/London",
      dayResetHour: 3,
    });

    // Explicit body.displayName wins over the profile team name
    const explicit = await createLeague("tok-alice", {
      name: "Explicit Name",
      displayName: "One-off Team",
    });
    expect(explicit.memberProfiles["u-alice"]?.displayName).toBe("One-off Team");

    // Join: profile team name + prefs applied
    const joined = await joinLeague("tok-alice", "tok-bob", created.leagueId);
    expect(joined.league.memberProfiles["u-bob"]?.displayName).toBe("Bob Bombers");
    expect(joined.league.memberPreferences?.["u-bob"]).toEqual({
      timeZone: "Asia/Tokyo",
      dayResetHour: 6,
    });
    // Joining did not clobber the commissioner's prefs
    expect(joined.league.memberPreferences?.["u-alice"]).toEqual({
      timeZone: "Europe/London",
      dayResetHour: 3,
    });

    // Joiner without a profile keeps auth display name and has no prefs
    const carolJoin = await joinLeague("tok-alice", "tok-carol", created.leagueId);
    expect(carolJoin.league.memberProfiles["u-carol"]?.displayName).toBe("Carol");
    expect(carolJoin.league.memberPreferences?.["u-carol"]).toBeUndefined();
  });

  it("notifications: default on, partial PATCH keeps other switches and fields, strict validation", async () => {
    const { call, store, createLeague } = await startServer();
    const league = await createLeague("tok-alice");

    const initial = (await (
      await call("tok-alice", "GET", "/api/me/profile")
    ).json()) as ProfileBody;
    expect(initial.profile.notifications).toEqual({
      allyReminder: true,
      weeklyResult: true,
      syncProblem: true,
    });

    for (const notifications of [
      null,
      true,
      "off",
      [],
      {},
      { allyReminder: "false" },
      { allyReminder: 0 },
      { weeklyResult: null },
      { marketing: true },
      { allyReminder: false, extra: false },
    ]) {
      const res = await call("tok-alice", "PATCH", "/api/me/profile", { notifications });
      expect(res.status, JSON.stringify(notifications)).toBe(400);
      await expect(res.json()).resolves.toMatchObject({ code: "INVALID_PAYLOAD" });
    }
    expect(await store.getUserProfile("u-alice")).toBeNull();

    // Partial patch: only the given switch changes
    const off = await call("tok-alice", "PATCH", "/api/me/profile", {
      notifications: { weeklyResult: false },
    });
    expect(off.status).toBe(200);
    const offBody = (await off.json()) as ProfileBody;
    expect(offBody.profile.notifications).toEqual({
      allyReminder: true,
      weeklyResult: false,
      syncProblem: true,
    });
    // Notification-only saves never touch leagues
    expect(offBody.leaguesUpdated).toBe(0);

    // Other fields keep the switches, and the switches keep other fields
    const named = await call("tok-alice", "PATCH", "/api/me/profile", { teamName: "Night Owls" });
    expect(named.status).toBe(200);
    const both = await call("tok-alice", "PATCH", "/api/me/profile", {
      notifications: { syncProblem: false, allyReminder: false },
    });
    expect(both.status).toBe(200);
    const fetched = (await (
      await call("tok-alice", "GET", "/api/me/profile")
    ).json()) as ProfileBody;
    expect(fetched.profile).toMatchObject({
      teamName: "Night Owls",
      notifications: { allyReminder: false, weeklyResult: false, syncProblem: false },
    });
    const stored = await store.getLeagueById(league.leagueId);
    expect(stored?.memberProfiles["u-alice"]?.displayName).toBe("Night Owls");

    // Profiles stored before notifications existed read back with the defaults
    await store.upsertUserProfile({
      uid: "u-bob",
      teamName: "Legacy",
      timeZone: null,
      dayResetHour: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    } as unknown as Parameters<typeof store.upsertUserProfile>[0]);
    const legacy = (await (await call("tok-bob", "GET", "/api/me/profile")).json()) as ProfileBody;
    expect(legacy.profile.notifications).toEqual({
      allyReminder: true,
      weeklyResult: true,
      syncProblem: true,
    });
  });

  it("DELETE /api/me/account removes the stored profile", async () => {
    const { call, store } = await startServer();

    expect(
      (await call("tok-alice", "PATCH", "/api/me/profile", { teamName: "Gone Soon" })).status,
    ).toBe(200);
    expect(
      (await call("tok-bob", "PATCH", "/api/me/profile", { teamName: "Staying Put" })).status,
    ).toBe(200);
    expect(await store.getUserProfile("u-alice")).not.toBeNull();

    const del = await call("tok-alice", "DELETE", "/api/me/account", {
      confirm: "DELETE_MY_ACCOUNT",
    });
    expect(del.status).toBe(200);

    expect(await store.getUserProfile("u-alice")).toBeNull();
    const after = (await (await call("tok-alice", "GET", "/api/me/profile")).json()) as ProfileBody;
    expect(after.profile).toEqual({
      uid: "u-alice",
      teamName: null,
      timeZone: null,
      dayResetHour: null,
      notifications: { allyReminder: true, weeklyResult: true, syncProblem: true },
      updatedAt: "",
    });
    // Other users' profiles are untouched
    expect((await store.getUserProfile("u-bob"))?.teamName).toBe("Staying Put");
  });
});
