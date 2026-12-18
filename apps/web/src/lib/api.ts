import type { MetricCategory, ScoringRuleset } from "@fantasy-fitness/scoring-engine";
import type {
  AllyPickRecord,
  CreateLeagueResponse,
  IngestTokenSummary,
  InvitePreviewResponse,
  InviteSummary,
  LeagueDetailResponse,
  LeagueRecord,
  LeagueRulesetRecord,
  MatchupsResponse,
  MemberProfile,
  PersonalMetricsResponse,
  PublicServerConfig,
  StandingsResponse,
  UpdateLeagueSettingsPayload,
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

  const res = await fetch(path, {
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
  body: { effectiveFromWeek: number; ruleset: Partial<ScoringRuleset> },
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

export function updateMyTeamName(
  token: string,
  leagueId: string,
  displayName: string,
): Promise<{ league: LeagueRecord; profile: MemberProfile }> {
  return requestJson(`/api/leagues/${encodeURIComponent(leagueId)}/members/me`, {
    method: "PATCH",
    token,
    body: { displayName },
  });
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

export function ingestDailyMetrics(
  token: string,
  body: {
    localDate?: string | undefined;
    source: "manual" | "simulator";
    steps?: number | undefined;
    sleepMinutes?: number | undefined;
    zone2Minutes?: number | undefined;
    activeMinutes?: number | undefined;
    vo2Max?: number | undefined;
    restingHr?: number | undefined;
    clearManualWorkoutDates?: string[] | undefined;
    days?:
      | {
          localDate: string;
          steps?: number | undefined;
          sleepMinutes?: number | undefined;
          zone2Minutes?: number | undefined;
          activeMinutes?: number | undefined;
          workoutCount?: number | undefined;
          vo2Max?: number | undefined;
          restingHr?: number | undefined;
        }[]
      | undefined;
    workouts?:
      | {
          externalId: string;
          type: string;
          startedAt: string;
          durationSec: number;
          zone2Minutes?: number | undefined;
          activeKcal?: number | undefined;
          avgHr?: number | undefined;
        }[]
      | undefined;
  },
): Promise<{
  ok: boolean;
  source: string;
  provenance: string;
  snapshotsUpserted: number;
  workoutsUpserted: number;
  workoutsDeleted?: number | undefined;
}> {
  return requestJson("/api/ingest/metrics", { method: "POST", token, body });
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

export function testIngestToken(syncToken: string): Promise<{
  ok: boolean;
  authKind: "user" | "ingest_token";
  userId: string;
  verifiedAt: string;
  tokenId?: string | undefined;
}> {
  return requestJson("/api/ingest/test", {
    method: "POST",
    token: syncToken,
  });
}

export function listSyncTokens(token: string): Promise<{ tokens: IngestTokenSummary[] }> {
  return requestJson("/api/tokens/ingest", { token });
}

export function mintSyncToken(
  token: string,
  label: string,
): Promise<{
  tokenId: string;
  token: string;
  label: string;
  createdAt: string;
  shortcutGuide: { endpoint: string };
}> {
  return requestJson("/api/tokens/ingest", { method: "POST", token, body: { label } });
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
