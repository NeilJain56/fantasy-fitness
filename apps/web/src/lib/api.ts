import type { MetricCategory, ScoringRuleset } from "@fantasy-fitness/scoring-engine";
import type {
  AllyPickRecord,
  CreateLeagueResponse,
  IngestTokenSummary,
  InviteSummary,
  LeagueDetailResponse,
  LeagueRecord,
  LeagueRulesetRecord,
  MatchupsResponse,
  PublicServerConfig,
  StandingsResponse,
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
    seasonStartDate?: string;
    totalWeeks: number;
    regularSeasonWeeks: number;
    statCorrectionHours: number;
    irPassesPerSeason: number;
    useLeagueMedian: boolean;
    isDemo?: boolean;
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

export function ingestDailyMetrics(
  token: string,
  body: {
    localDate: string;
    source: "manual" | "simulator";
    steps?: number;
    sleepMinutes?: number;
    zone2Minutes?: number;
    activeMinutes?: number;
    workouts?: {
      externalId: string;
      type: string;
      startedAt: string;
      durationSec: number;
      zone2Minutes?: number;
    }[];
  },
): Promise<{
  ok: boolean;
  source: string;
  provenance: string;
  snapshotsUpserted: number;
  workoutsUpserted: number;
}> {
  return requestJson("/api/ingest/metrics", { method: "POST", token, body });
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
