/**
 * Per-user "last opened league" memory (see docs/specs/league-aware-navigation.md).
 *
 * Every read/write is wrapped so Safari private mode, quota errors, or SSR never throw.
 */

export interface LastLeagueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const DEMO_LEAGUE_ID = "lg_demo";

export function lastLeagueKey(uid: string): string {
  return `ff_last_league:${uid}`;
}

function defaultStorage(): LastLeagueStorage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

function resolveStorage(storage: LastLeagueStorage | null | undefined): LastLeagueStorage | null {
  return storage === undefined ? defaultStorage() : storage;
}

export function readLastLeague(uid: string, storage?: LastLeagueStorage | null): string | null {
  if (!uid) return null;
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const value = store.getItem(lastLeagueKey(uid));
    return value && value !== DEMO_LEAGUE_ID ? value : null;
  } catch {
    return null;
  }
}

export function writeLastLeague(
  uid: string,
  leagueId: string,
  storage?: LastLeagueStorage | null,
): void {
  if (!uid || !leagueId || leagueId === DEMO_LEAGUE_ID) return;
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(lastLeagueKey(uid), leagueId);
  } catch {
    // Ignore storage quota/privacy failures.
  }
}

export function clearLastLeague(uid: string, storage?: LastLeagueStorage | null): void {
  if (!uid) return;
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(lastLeagueKey(uid));
  } catch {
    // Ignore storage quota/privacy failures.
  }
}

/**
 * Picks the league to open: a member `target`, else a still-member `remembered`, else the first
 * league, else `undefined` (zero leagues).
 */
export function pickLeagueId(
  leagues: readonly { leagueId: string }[],
  target?: string | null,
  remembered?: string | null,
): string | undefined {
  const isMember = (id: string | null | undefined): id is string =>
    typeof id === "string" && id !== "" && leagues.some((l) => l.leagueId === id);
  if (isMember(target)) return target;
  if (isMember(remembered)) return remembered;
  return leagues[0]?.leagueId;
}
