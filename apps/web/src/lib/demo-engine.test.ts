import { getLocalDateInTimeZone } from "@fantasy-fitness/scoring-engine";
import { describe, expect, it } from "vitest";
import {
  applyDemoManualMetrics,
  applyDemoWatchSim,
  DEMO_USER_ID,
  getDemoLeagueDetail,
  getDemoMatchups,
  getDemoStandings,
  loadDemoState,
  saveDemoAllyPick,
} from "./demo-engine.js";
import { getCanonicalLocalhostUrl } from "./firebase.js";

describe("Frontend Demo Engine & Auth Helpers", () => {
  it("toggles live provisional week scores cleanly in standings", () => {
    const state = loadDemoState();
    const finalizedOnly = getDemoStandings(state, false);
    const withLiveWeek = getDemoStandings(state, true);

    expect(finalizedOnly.standings).toHaveLength(6);
    expect(withLiveWeek.standings).toHaveLength(6);

    const myFinal = finalizedOnly.standings.find((s) => s.userId === DEMO_USER_ID);
    const myLive = withLiveWeek.standings.find((s) => s.userId === DEMO_USER_ID);
    expect(myFinal).toBeDefined();
    expect(myLive).toBeDefined();
    if (myFinal && myLive) {
      expect(myLive.gamesPlayed).toBeGreaterThan(myFinal.gamesPlayed);
      expect(myLive.pointsFor).toBeGreaterThan(myFinal.pointsFor);
    }
  });

  it("blocks picking Week 4 opponent via Ally Flex and persists a valid non-opponent pick across Week 4 matchups", () => {
    const state = loadDemoState();
    const detail = getDemoLeagueDetail(state);
    const w4Sched = detail.schedule.find((s) => s.weekNumber === 4);
    const myMatch = w4Sched?.matchups.find(
      (m) => m.homeUserId === DEMO_USER_ID || m.awayUserId === DEMO_USER_ID,
    );
    expect(myMatch).toBeDefined();
    const oppUid =
      myMatch?.homeUserId === DEMO_USER_ID ? myMatch.awayUserId : (myMatch?.homeUserId ?? "");
    expect(oppUid).toBeTruthy();

    expect(() => saveDemoAllyPick(state, 4, oppUid, "steps")).toThrow(/opponent/i);

    const validAlly =
      detail.league.memberUids.find((uid) => uid !== DEMO_USER_ID && uid !== oppUid) ?? "";
    expect(validAlly).toBeTruthy();

    const { nextState, pick } = saveDemoAllyPick(state, 4, validAlly, "zone2Minutes");
    expect(pick.targetUserId).toBe(validAlly);
    expect(pick.metricCategory).toBe("zone2Minutes");

    const w4Matchups = getDemoMatchups(nextState, 4);
    const mySide = w4Matchups.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === DEMO_USER_ID);
    expect(mySide?.allyFlex.valid).toBe(true);
    expect(mySide?.allyFlex.targetUserId).toBe(validAlly);
    expect(mySide?.allyFlex.metricCategory).toBe("zone2Minutes");
  });

  it("updates Week 3 ownTotalPoints and records manual provenance badge on manual entry", () => {
    const state = loadDemoState();
    const detail = getDemoLeagueDetail(state);
    const w3StartDate = detail.weeks.find((w) => w.weekNumber === 3)?.localDates[0] ?? "2026-12-14";

    const beforeMatchups = getDemoMatchups(state, 3);
    const beforeSide = beforeMatchups.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === DEMO_USER_ID);

    const updated = applyDemoManualMetrics(state, {
      localDate: w3StartDate,
      steps: 16000,
      sleepMinutes: 460,
      zone2Minutes: 45,
      activeMinutes: 60,
      workoutMinutes: 40,
    });

    const afterMatchups = getDemoMatchups(updated, 3);
    const afterSide = afterMatchups.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === DEMO_USER_ID);

    const loggedRow = afterSide?.ownBreakdown?.dailyBreakdowns.find(
      (d) => d.localDate === w3StartDate,
    );
    expect(loggedRow?.provenance).toBe("manual");
    expect(loggedRow?.steps).toBe(16000);
    expect(afterSide?.ownBreakdown?.ownTotalPoints ?? 0).toBeGreaterThan(0);
    expect(afterSide?.ownBreakdown?.ownTotalPoints).not.toBe(
      beforeSide?.ownBreakdown?.ownTotalPoints,
    );
  });

  it("normalizes 127.0.0.1 URLs to localhost for Google Sign-In", () => {
    expect(getCanonicalLocalhostUrl("http://127.0.0.1:8080/standings?x=1")).toBe(
      "http://localhost:8080/standings?x=1",
    );
    expect(getCanonicalLocalhostUrl("http://localhost:8080/")).toBeNull();
  });

  it("redacts teammates raw daily biometrics in playoff weeks and overrides manual workouts on demo Watch sim", () => {
    const state = loadDemoState();
    const detail = getDemoLeagueDetail(state);
    const playoffStart = detail.league.regularSeasonWeeks + 1;
    const w14Matchups = getDemoMatchups(state, playoffStart);
    expect(w14Matchups.matchups.length).toBeGreaterThan(0);
    for (const m of w14Matchups.matchups) {
      for (const side of [m.home, m.away]) {
        if (side.userId !== DEMO_USER_ID && side.ownBreakdown) {
          expect(side.ownBreakdown.dailyBreakdowns).toEqual([]);
        }
      }
    }

    const w3Window = detail.weeks.find((w) => w.weekNumber === 3);
    const todayLocal = getLocalDateInTimeZone(new Date().toISOString(), detail.league.timezone);
    const targetDate =
      w3Window?.localDates.find((d) => d === todayLocal) ?? w3Window?.localDates[0] ?? todayLocal;
    const afterManual = applyDemoManualMetrics(state, {
      localDate: targetDate,
      steps: 4000,
      sleepMinutes: 400,
      zone2Minutes: 10,
      activeMinutes: 20,
      workoutMinutes: 30,
    });
    const afterSim = applyDemoWatchSim(afterManual, 3);
    expect(
      afterSim.workouts.some((w) => w.idempotencyKey === `manual-wo:${DEMO_USER_ID}:${targetDate}`),
    ).toBe(false);
    const w3Matchups = getDemoMatchups(afterSim, 3);
    const mySide = w3Matchups.matchups
      .flatMap((m) => [m.home, m.away])
      .find((s) => s.userId === DEMO_USER_ID);
    const row = mySide?.ownBreakdown?.dailyBreakdowns.find((d) => d.localDate === targetDate);
    expect(row?.provenance).toBe("simulator");
  });
});
