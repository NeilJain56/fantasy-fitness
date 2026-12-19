import { describe, expect, it } from "vitest";
import {
  clearLastLeague,
  type LastLeagueStorage,
  lastLeagueKey,
  pickLeagueId,
  readLastLeague,
  writeLastLeague,
} from "./last-league.js";

function memoryStorage(): LastLeagueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

const throwingStorage: LastLeagueStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};

const leagues = [{ leagueId: "lg_a" }, { leagueId: "lg_b" }, { leagueId: "lg_c" }];

describe("pickLeagueId", () => {
  it("picks the remembered league when the user is still a member", () => {
    expect(pickLeagueId(leagues, undefined, "lg_b")).toBe("lg_b");
  });

  it("falls back to the first league when the remembered league was left", () => {
    expect(pickLeagueId(leagues, undefined, "lg_gone")).toBe("lg_a");
  });

  it("prefers a member target over the remembered league", () => {
    expect(pickLeagueId(leagues, "lg_c", "lg_b")).toBe("lg_c");
  });

  it("ignores a non-member target and falls back to remembered, then first", () => {
    expect(pickLeagueId(leagues, "lg_other", "lg_b")).toBe("lg_b");
    expect(pickLeagueId(leagues, "lg_other", null)).toBe("lg_a");
    expect(pickLeagueId(leagues, "lg_demo", null)).toBe("lg_a");
  });

  it("returns undefined for an empty list", () => {
    expect(pickLeagueId([], "lg_a", "lg_b")).toBeUndefined();
  });
});

describe("remembered league storage", () => {
  it("round-trips per uid with isolated keys", () => {
    const store = memoryStorage();
    writeLastLeague("uid_1", "lg_a", store);
    writeLastLeague("uid_2", "lg_b", store);
    expect(readLastLeague("uid_1", store)).toBe("lg_a");
    expect(readLastLeague("uid_2", store)).toBe("lg_b");
    expect(readLastLeague("uid_3", store)).toBeNull();
    expect(store.data.get(lastLeagueKey("uid_1"))).toBe("lg_a");
    expect(lastLeagueKey("uid_1")).toBe("ff_last_league:uid_1");
  });

  it("clears only the given uid", () => {
    const store = memoryStorage();
    writeLastLeague("uid_1", "lg_a", store);
    writeLastLeague("uid_2", "lg_b", store);
    clearLastLeague("uid_1", store);
    expect(readLastLeague("uid_1", store)).toBeNull();
    expect(readLastLeague("uid_2", store)).toBe("lg_b");
  });

  it("returns null and never throws when storage throws", () => {
    expect(readLastLeague("uid_1", throwingStorage)).toBeNull();
    expect(() => writeLastLeague("uid_1", "lg_a", throwingStorage)).not.toThrow();
    expect(() => clearLastLeague("uid_1", throwingStorage)).not.toThrow();
  });

  it("is a safe no-op without storage (SSR)", () => {
    expect(readLastLeague("uid_1", null)).toBeNull();
    expect(() => writeLastLeague("uid_1", "lg_a", null)).not.toThrow();
    // Default storage in the node test env (no window) must not throw either.
    expect(readLastLeague("uid_1")).toBeNull();
  });

  it("never writes the demo league and ignores lg_demo or empty values on read", () => {
    const store = memoryStorage();
    writeLastLeague("uid_1", "lg_a", store);
    writeLastLeague("uid_1", "lg_demo", store);
    expect(readLastLeague("uid_1", store)).toBe("lg_a");
    const empty = memoryStorage();
    writeLastLeague("uid_1", "lg_demo", empty);
    expect(empty.data.size).toBe(0);

    store.data.set(lastLeagueKey("uid_demo"), "lg_demo");
    store.data.set(lastLeagueKey("uid_empty"), "");
    expect(readLastLeague("uid_demo", store)).toBeNull();
    expect(readLastLeague("uid_empty", store)).toBeNull();
  });

  it("treats empty uid as a safe no-op", () => {
    const store = memoryStorage();
    writeLastLeague("", "lg_a", store);
    expect(store.data.size).toBe(0);
    expect(readLastLeague("", store)).toBeNull();
    expect(() => clearLastLeague("", store)).not.toThrow();
  });
});
