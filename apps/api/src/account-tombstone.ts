import { randomBytes } from "node:crypto";
import {
  type AllyPickRecord,
  DELETED_USER_DISPLAY_NAME,
  DELETED_USER_ID_PREFIX,
  type DepartedMemberRecord,
  type LeagueInviteRecord,
  type LeagueRecord,
  type LeagueRulesetRecord,
  type StoredMatchupRecord,
} from "./store.js";

/** A fresh, unguessable stand-in id for one account deletion. */
export function createDeletedUserTombstone(): string {
  return `${DELETED_USER_ID_PREFIX}${randomBytes(9).toString("base64url")}`;
}

function swap(value: string, uid: string, tombstone: string): string {
  return value === uid ? tombstone : value;
}

/**
 * League fields that still name the user after they left: the departed-member entry (with their
 * team name), kept IR weeks, scoring-window preferences and the locked schedule. Returns the
 * rewritten fields, or null when the league never referenced the user.
 */
export function pseudonymizeLeagueFields(
  league: LeagueRecord,
  uid: string,
  tombstone: string,
): Pick<
  LeagueRecord,
  "irUsageByUser" | "departedMembers" | "lockedSchedule" | "memberPreferences"
> | null {
  let changed = false;

  let memberPreferences: LeagueRecord["memberPreferences"];
  if (league.memberPreferences) {
    memberPreferences = {};
    for (const [memberUid, pref] of Object.entries(league.memberPreferences)) {
      if (memberUid === uid) changed = true;
      memberPreferences[swap(memberUid, uid, tombstone)] = { ...pref };
    }
  }

  const irUsageByUser: Record<string, number[]> = {};
  for (const [memberUid, weeks] of Object.entries(league.irUsageByUser ?? {})) {
    if (memberUid === uid) changed = true;
    irUsageByUser[swap(memberUid, uid, tombstone)] = [...weeks];
  }

  let departedMembers: Record<string, DepartedMemberRecord> | undefined;
  if (league.departedMembers) {
    departedMembers = {};
    for (const [memberUid, dep] of Object.entries(league.departedMembers)) {
      if (memberUid === uid || dep.uid === uid) {
        changed = true;
        departedMembers[tombstone] = {
          uid: tombstone,
          displayName: DELETED_USER_DISPLAY_NAME,
          departedAt: dep.departedAt,
          departedFromWeek: dep.departedFromWeek,
        };
      } else {
        departedMembers[memberUid] = { ...dep };
      }
    }
  }

  const lockedSchedule = league.lockedSchedule?.map((week) => ({
    weekNumber: week.weekNumber,
    matchups: week.matchups.map((m) => {
      if (m.homeUserId === uid || m.awayUserId === uid) changed = true;
      return {
        ...m,
        homeUserId: swap(m.homeUserId, uid, tombstone),
        awayUserId: swap(m.awayUserId, uid, tombstone),
      };
    }),
  }));

  if (!changed) return null;
  return {
    irUsageByUser,
    ...(memberPreferences ? { memberPreferences } : {}),
    ...(departedMembers ? { departedMembers } : {}),
    ...(lockedSchedule ? { lockedSchedule } : {}),
  };
}

export function pseudonymizeAllyPick(
  pick: AllyPickRecord,
  uid: string,
  tombstone: string,
): AllyPickRecord | null {
  if (pick.pickerId !== uid && pick.targetUserId !== uid && pick.opponentUserId !== uid) {
    return null;
  }
  return {
    ...pick,
    pickerId: swap(pick.pickerId, uid, tombstone),
    targetUserId: swap(pick.targetUserId, uid, tombstone),
    opponentUserId: pick.opponentUserId === null ? null : swap(pick.opponentUserId, uid, tombstone),
    memberUids: pick.memberUids.filter((id) => id !== uid),
  };
}

export function pseudonymizeMatchup(
  matchup: StoredMatchupRecord,
  uid: string,
  tombstone: string,
): StoredMatchupRecord | null {
  if (matchup.homeUserId !== uid && matchup.awayUserId !== uid && matchup.finalWinnerId !== uid) {
    return null;
  }
  return {
    ...matchup,
    homeUserId: swap(matchup.homeUserId, uid, tombstone),
    awayUserId: swap(matchup.awayUserId, uid, tombstone),
    finalWinnerId:
      matchup.finalWinnerId === null ? null : swap(matchup.finalWinnerId, uid, tombstone),
    memberUids: matchup.memberUids.filter((id) => id !== uid),
  };
}

export function pseudonymizeInvite(
  invite: LeagueInviteRecord,
  uid: string,
  tombstone: string,
): LeagueInviteRecord | null {
  return invite.createdByUid === uid ? { ...invite, createdByUid: tombstone } : null;
}

export function pseudonymizeRuleset(
  ruleset: LeagueRulesetRecord,
  uid: string,
  tombstone: string,
): LeagueRulesetRecord | null {
  return ruleset.createdByUid === uid ? { ...ruleset, createdByUid: tombstone } : null;
}
