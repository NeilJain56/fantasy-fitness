import { describe, expect, it } from "vitest";
import {
  assignWeeklyAlly,
  LEAGUE_MEDIAN_OPPONENT_ID,
  type MetricCategory,
  resolveWeeklyAllyPick,
  validateAllyFlexPick,
} from "./index.js";

describe("validateAllyFlexPick", () => {
  const leagueMembers = ["u-alice", "u-bob", "u-carol", "u-dave"];

  it("allows picking a non-opponent teammate metric before week lock", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-alice",
      targetUserId: "u-carol",
      opponentUserId: "u-bob",
      metricCategory: "sleep",
      leagueMemberIds: leagueMembers,
      isWeekLocked: false,
    });

    expect(res).toEqual({
      ok: true,
      pick: {
        pickerId: "u-alice",
        targetUserId: "u-carol",
        opponentUserId: "u-bob",
        metricCategory: "sleep",
      },
    });
  });

  it("allows picking an ally in the minimum 3-player league", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-alice",
      targetUserId: "u-carol",
      opponentUserId: "u-bob",
      metricCategory: "steps",
      leagueMemberIds: ["u-alice", "u-bob", "u-carol"],
      isWeekLocked: false,
    });

    expect(res).toEqual({
      ok: true,
      pick: {
        pickerId: "u-alice",
        targetUserId: "u-carol",
        opponentUserId: "u-bob",
        metricCategory: "steps",
      },
    });
  });

  it("allows picking a teammate during a League Median / bye week (opponentUserId = null)", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-alice",
      targetUserId: "u-dave",
      opponentUserId: null,
      metricCategory: "zone2Minutes",
      leagueMemberIds: leagueMembers,
      isWeekLocked: false,
    });

    expect(res).toEqual({
      ok: true,
      pick: {
        pickerId: "u-alice",
        targetUserId: "u-dave",
        opponentUserId: null,
        metricCategory: "zone2Minutes",
      },
    });
  });

  it("rejects picking yourself", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-alice",
      targetUserId: "u-alice",
      opponentUserId: "u-bob",
      metricCategory: "steps",
      leagueMemberIds: leagueMembers,
      isWeekLocked: false,
    });

    expect(res).toMatchObject({ ok: false, code: "CANNOT_PICK_SELF" });
  });

  it("rejects picking your current week head-to-head opponent (anti-manipulation)", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-alice",
      targetUserId: "u-bob",
      opponentUserId: "u-bob",
      metricCategory: "activeMinutes",
      leagueMemberIds: leagueMembers,
      isWeekLocked: false,
    });

    expect(res).toMatchObject({ ok: false, code: "CANNOT_PICK_OPPONENT" });
  });

  it("disables Ally Flex in 2-player leagues where no non-opponent ally exists", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-alice",
      targetUserId: "u-bob",
      opponentUserId: "u-bob",
      metricCategory: "sleep",
      leagueMemberIds: ["u-alice", "u-bob"],
      isWeekLocked: false,
    });

    expect(res).toMatchObject({ ok: false, code: "TWO_PLAYER_LEAGUE_DISABLED" });
  });

  it("deduplicates member IDs so duplicate entries cannot bypass the 2-player guard", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-alice",
      targetUserId: "u-bob",
      opponentUserId: "u-bob",
      metricCategory: "sleep",
      leagueMemberIds: ["u-alice", "u-bob", "u-bob"],
      isWeekLocked: false,
    });

    expect(res).toMatchObject({ ok: false, code: "TWO_PLAYER_LEAGUE_DISABLED" });
  });

  it("rejects picking someone outside the private league", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-alice",
      targetUserId: "u-outsider",
      opponentUserId: "u-bob",
      metricCategory: "steps",
      leagueMemberIds: leagueMembers,
      isWeekLocked: false,
    });

    expect(res).toMatchObject({ ok: false, code: "TARGET_NOT_IN_LEAGUE" });
  });

  it("rejects picks when picker is not in the league", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-outsider",
      targetUserId: "u-carol",
      opponentUserId: "u-bob",
      metricCategory: "steps",
      leagueMemberIds: leagueMembers,
      isWeekLocked: false,
    });

    expect(res).toMatchObject({ ok: false, code: "PICKER_NOT_IN_LEAGUE" });
  });

  it("rejects changes once the week is locked", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-alice",
      targetUserId: "u-carol",
      opponentUserId: "u-bob",
      metricCategory: "steps",
      leagueMemberIds: leagueMembers,
      isWeekLocked: true,
    });

    expect(res).toMatchObject({ ok: false, code: "WEEK_LOCKED" });
  });

  it("rejects unsupported metric categories", () => {
    const res = validateAllyFlexPick({
      pickerId: "u-alice",
      targetUserId: "u-carol",
      opponentUserId: "u-bob",
      metricCategory: "vo2Max" as unknown as MetricCategory,
      leagueMemberIds: leagueMembers,
      isWeekLocked: false,
    });

    expect(res).toMatchObject({ ok: false, code: "INVALID_METRIC" });
  });
});

describe("assignWeeklyAlly", () => {
  const members = ["u-alice", "u-bob", "u-carol", "u-dave", "u-erin", "u-fay"];

  it("draws a teammate who is never yourself or your opponent, the same on every call", () => {
    for (let week = 1; week <= 16; week++) {
      for (const picker of members) {
        const opponent = members[(members.indexOf(picker) + week) % members.length] as string;
        const opp = opponent === picker ? null : opponent;
        const input = {
          pickerId: picker,
          weekNumber: week,
          opponentUserId: opp,
          leagueMemberIds: members,
          seed: 42,
        };
        const ally = assignWeeklyAlly(input);
        expect(ally).not.toBeNull();
        expect(ally).not.toBe(picker);
        expect(ally).not.toBe(opp);
        expect(members).toContain(ally);
        expect(assignWeeklyAlly({ ...input, leagueMemberIds: [...members].reverse() })).toBe(ally);
      }
    }
  });

  it("spreads allies around instead of always landing on one teammate", () => {
    const drawn = new Map<string, number>();
    for (let week = 1; week <= 13; week++) {
      for (const picker of members) {
        const ally = assignWeeklyAlly({
          pickerId: picker,
          weekNumber: week,
          opponentUserId: null,
          leagueMemberIds: members,
          seed: 7,
        }) as string;
        drawn.set(ally, (drawn.get(ally) ?? 0) + 1);
      }
    }
    expect(drawn.size).toBe(members.length);
    // 78 draws over 6 teammates: nobody is anyone's ally more than about twice as often as average.
    expect(Math.max(...drawn.values())).toBeLessThanOrEqual(26);
  });

  it("returns null in 2-player leagues and for non-members, ignoring the League Median ghost", () => {
    const base = { weekNumber: 1, opponentUserId: null, seed: 1 };
    expect(
      assignWeeklyAlly({
        ...base,
        pickerId: "u-alice",
        leagueMemberIds: ["u-alice", "u-bob", LEAGUE_MEDIAN_OPPONENT_ID],
      }),
    ).toBeNull();
    expect(assignWeeklyAlly({ ...base, pickerId: "u-zed", leagueMemberIds: members })).toBeNull();
  });
});

describe("resolveWeeklyAllyPick", () => {
  const members = ["u-alice", "u-bob", "u-carol", "u-dave"];
  const base = {
    pickerId: "u-alice",
    weekNumber: 3,
    opponentUserId: "u-carol",
    leagueMemberIds: members,
    seed: 9,
  };

  it("uses this week's category, else the latest earlier one, else Steps", () => {
    const ally = assignWeeklyAlly(base);
    expect(resolveWeeklyAllyPick({ ...base, explicitCategory: "sleep", priorPicks: [] })).toEqual({
      pick: {
        pickerId: "u-alice",
        targetUserId: ally,
        opponentUserId: "u-carol",
        metricCategory: "sleep",
      },
      isAutoRolledOver: false,
    });
    const rolled = resolveWeeklyAllyPick({
      ...base,
      explicitCategory: null,
      priorPicks: [
        { weekNumber: 1, metricCategory: "zone2Minutes" },
        { weekNumber: 2, metricCategory: "activeMinutes" },
        { weekNumber: 3, metricCategory: "sleep" },
      ],
    });
    expect(rolled).toMatchObject({
      isAutoRolledOver: true,
      pick: { metricCategory: "activeMinutes" },
    });
    expect(
      resolveWeeklyAllyPick({ ...base, explicitCategory: undefined, priorPicks: [] }),
    ).toMatchObject({
      isAutoRolledOver: true,
      pick: { targetUserId: ally, metricCategory: "steps" },
    });
  });

  it("never hands out an ally in a 2-player league", () => {
    expect(
      resolveWeeklyAllyPick({
        ...base,
        leagueMemberIds: ["u-alice", "u-carol"],
        explicitCategory: "steps",
        priorPicks: [],
      }),
    ).toEqual({ pick: null, isAutoRolledOver: false });
  });
});
