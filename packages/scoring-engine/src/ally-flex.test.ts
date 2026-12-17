import { describe, expect, it } from "vitest";
import { type MetricCategory, validateAllyFlexPick } from "./index.js";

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
