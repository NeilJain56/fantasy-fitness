import type {
  MetricCategory,
  ScoringPresetId,
  ScoringRuleset,
} from "@fantasy-fitness/scoring-engine";
import { getApiBaseUrl } from "./native-platform.js";
import type {
  AllowedMessageReaction,
  AllyPickRecord,
  BlockedUserRecord,
  CreateLeagueResponse,
  IngestTokenSummary,
  InvitePreviewResponse,
  InviteSummary,
  IrPreviewResponse,
  LeagueDetailResponse,
  LeagueMessageRecord,
  LeagueRecord,
  LeagueRulesetRecord,
  MatchupsResponse,
  MemberPreferencesPatch,
  MemberPreferencesRecord,
  MemberProfile,
  PersonalMetricsResponse,
  PublicServerConfig,
  StandingsResponse,
  SyncVerificationStatus,
  UpdateLeagueSettingsPayload,
  UpdateUserProfileResponse,
  UserProfilePatch,
  UserProfileRecord,
} from "./types.js";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }

  const baseUrl = path.startsWith("/") && !path.startsWith("//") ? getApiBaseUrl() : "";
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    throw new ApiClientError(
      res.status,
      payload.code ?? "REQUEST_FAILED",
      payload.error ?? `Request failed (${res.status})`,
    );
  }
  return payload as T;
}

export function fetchPublicConfig(): Promise<PublicServerConfig> {
  return requestJson<PublicServerConfig>("/api/config/public");
}

/** Staging/local only (404 unless the server sets ENABLE_MOCK_WATCH=true). */
export function postMockWatchSync(
  token: string,
  body: { timeZone?: string; archetype?: "runner" | "sleeper" | "balanced" | "lifter" } = {},
): Promise<{ ok: true; mock: true; snapshotsUpserted: number; workoutsUpserted: number }> {
  return requestJson("/api/dev/mock-watch-sync", { method: "POST", token, body });
}

export function fetchMySyncStatus(token: string): Promise<SyncVerificationStatus> {
  return requestJson<SyncVerificationStatus>("/api/me/sync-status", { token });
}

export function fetchMyProfile(token: string): Promise<{ profile: UserProfileRecord }> {
  return requestJson<{ profile: UserProfileRecord }>("/api/me/profile", { token });
}

export function updateMyProfile(
  token: string,
  body: UserProfilePatch,
): Promise<UpdateUserProfileResponse> {
  return requestJson<UpdateUserProfileResponse>("/api/me/profile", {
    method: "PATCH",
    token,
    body,
  });
}

export function listMyLeagues(token: string): Promise<{ leagues: LeagueRecord[] }> {
  return requestJson<{ leagues: LeagueRecord[] }>("/api/leagues", { token });
}

export function createPrivateLeague(
  token: string,
  body: {
    name: string;
    timezone: string;
    seasonStartDate?: string | undefined;
    totalWeeks: number;
    regularSeasonWeeks: number;
    statCorrectionHours: number;
    irPassesPerSeason: number;
    useLeagueMedian: boolean;
    scoringPreset?: ScoringPresetId | undefined;
    maxMembers?: number | undefined;
    consolationBracketName?: string | undefined;
    autoRolloverAllyFlex?: boolean | undefined;
    isDemo?: boolean | undefined;
  },
): Promise<CreateLeagueResponse> {
  return requestJson<CreateLeagueResponse>("/api/leagues", { method: "POST", token, body });
}

export function joinPrivateLeague(
  token: string,
  inviteCode: string,
  displayName?: string,
): Promise<{ ok: boolean; alreadyMember: boolean; league: LeagueRecord }> {
  return requestJson("/api/leagues/join", {
    method: "POST",
    token,
    body: { inviteCode, ...(displayName ? { displayName } : {}) },
  });
}

export function fetchLeagueDetail(token: string, leagueId: string): Promise<LeagueDetailResponse> {
  return requestJson<LeagueDetailResponse>(`/api/leagues/${encodeURIComponent(leagueId)}`, {
    token,
  });
}

export function fetchWeekMatchups(
  token: string,
  leagueId: string,
  weekNumber: number,
): Promise<MatchupsResponse> {
  return requestJson<MatchupsResponse>(
    `/api/leagues/${encodeURIComponent(leagueId)}/weeks/${weekNumber}/matchups`,
    { token },
  );
}

export function fetchStandings(
  token: string,
  leagueId: string,
  includeProvisional: boolean,
): Promise<StandingsResponse> {
  return requestJson<StandingsResponse>(
    `/api/leagues/${encodeURIComponent(leagueId)}/standings?includeProvisional=${String(includeProvisional)}`,
    { token },
  );
}

export function saveAllyPick(
  token: string,
  leagueId: string,
  weekNumber: number,
  body: { targetUserId: string; metricCategory: MetricCategory },
): Promise<{ pick: AllyPickRecord }> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/weeks/${weekNumber}/ally-pick`, {
    method: "PUT",
    token,
    body,
  });
}

export function fetchIrPreview(
  token: string,
  leagueId: string,
  weekNumber: number,
): Promise<IrPreviewResponse> {
  return requestJson<IrPreviewResponse>(
    `/api/leagues/${encodeURIComponent(leagueId)}/ir-preview?week=${weekNumber}`,
    { token },
  );
}

export function triggerIrPass(
  token: string,
  leagueId: string,
  weekNumber: number,
): Promise<{ ok: boolean; weekNumber: number; irUsage: number[] }> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/weeks/${weekNumber}/ir-pass`, {
    method: "POST",
    token,
  });
}

export function listInvites(
  token: string,
  leagueId: string,
): Promise<{ invites: InviteSummary[] }> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/invites`, { token });
}

export function mintInvite(
  token: string,
  leagueId: string,
  body: { maxUses: number; expiresInHours: number },
): Promise<{ inviteId: string; inviteCode: string; expiresAt: string; maxUses: number }> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/invites`, {
    method: "POST",
    token,
    body,
  });
}

export function revokeInvite(
  token: string,
  leagueId: string,
  inviteId: string,
): Promise<{ ok: boolean; revoked: boolean }> {
  return requestJson(
    `/api/leagues/${encodeURIComponent(leagueId)}/invites/${encodeURIComponent(inviteId)}`,
    { method: "DELETE", token },
  );
}

export function publishNextRuleset(
  token: string,
  leagueId: string,
  body: {
    effectiveFromWeek: number;
    presetId?: ScoringPresetId | undefined;
    ruleset?: Partial<ScoringRuleset> | undefined;
  },
): Promise<{ ruleset: LeagueRulesetRecord }> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/rulesets`, {
    method: "POST",
    token,
    body,
  });
}

export function previewLeagueInvite(inviteCode: string): Promise<InvitePreviewResponse> {
  return requestJson("/api/leagues/invites/preview", {
    method: "POST",
    body: { inviteCode },
  });
}

export function updateMemberSelfPreferences(
  token: string,
  leagueId: string,
  body: MemberPreferencesPatch,
): Promise<{
  league: LeagueRecord;
  profile: MemberProfile;
  preferences: MemberPreferencesRecord | null;
}> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/members/me`, {
    method: "PATCH",
    token,
    body,
  });
}

export function updateMyTeamName(
  token: string,
  leagueId: string,
  displayName: string,
): Promise<{ league: LeagueRecord; profile: MemberProfile }> {
  return updateMemberSelfPreferences(token, leagueId, { displayName });
}

export function updateLeagueSettings(
  token: string,
  leagueId: string,
  body: UpdateLeagueSettingsPayload,
): Promise<{
  league: LeagueRecord;
  weeks: CreateLeagueResponse["weeks"];
  schedule: CreateLeagueResponse["schedule"];
}> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}`, {
    method: "PATCH",
    token,
    body,
  });
}

export function lockLeagueSchedule(
  token: string,
  leagueId: string,
): Promise<{
  league: LeagueRecord;
  schedule: CreateLeagueResponse["schedule"];
}> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/lock-schedule`, {
    method: "POST",
    token,
  });
}

export function dropLeagueMember(
  token: string,
  leagueId: string,
  targetUid: string,
  body: { fromWeekNumber?: number | undefined; reason?: string | undefined } = {},
): Promise<{
  ok: boolean;
  droppedUid: string;
  preSeasonRemoved: boolean;
  fromWeekNumber: number;
  league: LeagueRecord;
}> {
  return requestJson(
    `/api/leagues/${encodeURIComponent(leagueId)}/members/${encodeURIComponent(targetUid)}/drop`,
    {
      method: "POST",
      token,
      body,
    },
  );
}

export function leaveLeague(
  token: string,
  leagueId: string,
): Promise<{ ok: boolean; leagueId: string }> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/leave`, {
    method: "POST",
    token,
  });
}

export function deleteLeague(
  token: string,
  leagueId: string,
): Promise<{ ok: boolean; deleted: boolean; leagueId: string }> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}`, {
    method: "DELETE",
    token,
  });
}

export function listLeagueMessages(
  token: string,
  leagueId: string,
  options: { weekNumber?: number | undefined; limit?: number | undefined } = {},
): Promise<{
  leagueId: string;
  weekNumber: number | null;
  allowedReactions: AllowedMessageReaction[];
  messages: LeagueMessageRecord[];
}> {
  const query = new URLSearchParams();
  if (options.weekNumber !== undefined) query.set("week", String(options.weekNumber));
  if (options.limit !== undefined) query.set("limit", String(options.limit));
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/messages${suffix}`, {
    token,
  });
}

export function postLeagueMessage(
  token: string,
  leagueId: string,
  body: { body: string; weekNumber?: number | undefined },
): Promise<{ message: LeagueMessageRecord }> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/messages`, {
    method: "POST",
    token,
    body,
  });
}

export function toggleLeagueMessageReaction(
  token: string,
  leagueId: string,
  messageId: string,
  emoji: AllowedMessageReaction,
): Promise<{ message: LeagueMessageRecord }> {
  return requestJson(
    `/api/leagues/${encodeURIComponent(leagueId)}/messages/${encodeURIComponent(messageId)}/reactions`,
    {
      method: "POST",
      token,
      body: { emoji },
    },
  );
}

export function deleteLeagueMessage(
  token: string,
  leagueId: string,
  messageId: string,
): Promise<{ ok: boolean; deleted: boolean; messageId: string }> {
  return requestJson(
    `/api/leagues/${encodeURIComponent(leagueId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: "DELETE",
      token,
    },
  );
}

export function purgeAllMyHealthData(
  token: string,
): Promise<{ ok: boolean; deletedAt: string; deleted: Record<string, number> }> {
  return requestJson("/api/me/data", {
    method: "DELETE",
    token,
    body: { confirm: "DELETE_MY_DATA" },
  });
}

interface RawPersonalMetricsResponse {
  window?: PersonalMetricsResponse["window"];
  from?: string | undefined;
  to?: string | undefined;
  snapshots: PersonalMetricsResponse["snapshots"];
  workouts: PersonalMetricsResponse["workouts"];
}

export async function getMyMetrics(
  token: string,
  params: {
    timeZone?: string | undefined;
    weekStart?: string | undefined;
    isDemo?: boolean | undefined;
  } = {},
): Promise<PersonalMetricsResponse> {
  const query = new URLSearchParams();
  if (params.timeZone) query.set("timeZone", params.timeZone);
  if (params.weekStart) query.set("weekStart", params.weekStart);
  if (params.isDemo !== undefined) query.set("isDemo", String(params.isDemo));
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const raw = await requestJson<RawPersonalMetricsResponse>(`/api/me/metrics${suffix}`, { token });
  const dates = raw.window?.localDates ?? [];
  return {
    from: raw.from ?? dates[0] ?? "",
    to: raw.to ?? dates[dates.length - 1] ?? "",
    ...(raw.window ? { window: raw.window } : {}),
    snapshots: raw.snapshots,
    workouts: raw.workouts,
  };
}

export function listSyncTokens(token: string): Promise<{ tokens: IngestTokenSummary[] }> {
  return requestJson("/api/tokens/ingest", { token });
}

export function mintSyncToken(
  token: string,
  label: string,
  options?: { replaceExistingWithLabel?: boolean | undefined },
): Promise<{
  tokenId: string;
  token: string;
  label: string;
  createdAt: string;
  rotatedTokenIds?: string[] | undefined;
  shortcutGuide: { endpoint: string };
}> {
  return requestJson("/api/tokens/ingest", {
    method: "POST",
    token,
    body: {
      label,
      ...(options?.replaceExistingWithLabel !== undefined
        ? { replaceExistingWithLabel: options.replaceExistingWithLabel }
        : {}),
    },
  });
}

export function revokeSyncToken(
  token: string,
  tokenId: string,
): Promise<{ ok: boolean; revoked: boolean }> {
  return requestJson(`/api/tokens/ingest/${encodeURIComponent(tokenId)}`, {
    method: "DELETE",
    token,
  });
}

export function simulateDemoLeague(
  token: string,
  leagueId: string,
): Promise<{ ok: boolean; recordsWritten: number }> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/demo/simulate`, {
    method: "POST",
    token,
  });
}

export function deleteMyAccount(token: string): Promise<{
  ok: boolean;
  deletedAt: string;
  result: {
    leaguesDeleted: number;
    leaguesExited: number;
    messagesDeleted: number;
    blocksDeleted: number;
  };
}> {
  return requestJson("/api/me/account", {
    method: "DELETE",
    token,
    body: { confirm: "DELETE_MY_ACCOUNT" },
  });
}

export function reportLeagueMessage(
  token: string,
  leagueId: string,
  messageId: string,
  reason?: string,
): Promise<{ ok: boolean; reported: boolean; messageId: string }> {
  return requestJson(
    `/api/leagues/${encodeURIComponent(leagueId)}/messages/${encodeURIComponent(messageId)}/report`,
    {
      method: "POST",
      token,
      ...(reason ? { body: { reason } } : {}),
    },
  );
}

export function listBlockedUsers(token: string): Promise<{ blockedUsers: BlockedUserRecord[] }> {
  return requestJson("/api/me/blocked-users", { token });
}

export function blockUser(
  token: string,
  blockedUid: string,
  displayName?: string,
): Promise<{ ok: boolean; blockedUser: BlockedUserRecord }> {
  return requestJson("/api/me/blocked-users", {
    method: "POST",
    token,
    body: { blockedUid, ...(displayName ? { displayName } : {}) },
  });
}

export function unblockUser(
  token: string,
  blockedUid: string,
): Promise<{ ok: boolean; unblocked: boolean; blockedUid: string }> {
  return requestJson(`/api/me/blocked-users/${encodeURIComponent(blockedUid)}`, {
    method: "DELETE",
    token,
  });
}
