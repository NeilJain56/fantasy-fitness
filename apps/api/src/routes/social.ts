import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type AuthVerifier, type RequestAuth, resolveRequestAuth } from "../auth.js";
import { HttpError, readJsonBody, sendJson } from "../http.js";
import {
  ALLOWED_MESSAGE_REACTIONS,
  type AllowedMessageReaction,
  type AppStore,
  type LeagueMessageRecord,
  type LeagueRecord,
} from "../store.js";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertUserSession(
  auth: RequestAuth,
): asserts auth is Extract<RequestAuth, { kind: "user" }> {
  if (auth.kind !== "user") {
    throw new HttpError(
      403,
      "FORBIDDEN_TOKEN_SCOPE",
      "Personal sync tokens are restricted to metric ingestion.",
    );
  }
}

function decodeSegment(raw: string | undefined, label: string): string {
  if (!raw) {
    throw new HttpError(400, "INVALID_PARAMETER", `Missing ${label}.`);
  }
  try {
    const decoded = decodeURIComponent(raw);
    if (!/^[a-zA-Z0-9_-]+$/.test(decoded)) {
      throw new HttpError(400, "INVALID_PARAMETER", `Invalid ${label}.`);
    }
    return decoded;
  } catch (err) {
    if (err instanceof HttpError) {
      throw err;
    }
    throw new HttpError(400, "INVALID_PARAMETER", `Malformed ${label} encoding.`);
  }
}

function hasUnsafeControlChars(input: string): boolean {
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 127 || (code < 32 && code !== 10 && code !== 13)) {
      return true;
    }
  }
  return false;
}

async function requireMember(
  store: AppStore,
  leagueId: string,
  userId: string,
): Promise<LeagueRecord> {
  const league = await store.getLeagueById(leagueId);
  if (!league) {
    throw new HttpError(404, "LEAGUE_NOT_FOUND", "League not found.");
  }
  if (!league.memberUids.includes(userId)) {
    throw new HttpError(
      403,
      "FORBIDDEN",
      "Access is restricted to members of this private league.",
    );
  }
  return league;
}

export interface SocialRouteDeps {
  store: AppStore;
  authVerifier?: AuthVerifier | undefined;
  now: () => Date;
}

export async function handleSocialRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: SocialRouteDeps,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const pathname = url.pathname;

  const messagesMatch = /^\/api\/leagues\/([^/]+)\/messages$/.exec(pathname);
  if (messagesMatch && (method === "GET" || method === "POST")) {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(messagesMatch[1], "leagueId");
    const league = await requireMember(deps.store, leagueId, auth.uid);

    if (method === "GET") {
      const rawWeek = url.searchParams.get("week");
      let weekNumber: number | undefined;
      if (rawWeek !== null && rawWeek !== "") {
        const parsedWeek = Number(rawWeek);
        if (!Number.isInteger(parsedWeek) || parsedWeek < 1 || parsedWeek > league.totalWeeks) {
          throw new HttpError(400, "INVALID_WEEK", `Invalid week filter "${rawWeek}".`);
        }
        weekNumber = parsedWeek;
      }

      const rawLimit = url.searchParams.get("limit");
      let limit = 50;
      if (rawLimit !== null && rawLimit !== "") {
        const parsedLimit = Number(rawLimit);
        if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
          throw new HttpError(
            400,
            "INVALID_PAYLOAD",
            "limit must be an integer between 1 and 100.",
          );
        }
        limit = parsedLimit;
      }

      const messages = await deps.store.listLeagueMessages(league.leagueId, {
        ...(weekNumber !== undefined ? { weekNumber } : {}),
        limit,
      });

      sendJson(res, 200, {
        leagueId: league.leagueId,
        weekNumber: weekNumber ?? null,
        allowedReactions: [...ALLOWED_MESSAGE_REACTIONS],
        messages,
      });
      return true;
    }

    const body = await readJsonBody(req);
    if (!isPlainRecord(body) || typeof body.body !== "string") {
      throw new HttpError(400, "INVALID_MESSAGE", "Message body must be a non-empty string.");
    }
    if (hasUnsafeControlChars(body.body)) {
      throw new HttpError(
        400,
        "INVALID_MESSAGE",
        "Message cannot contain control characters or null bytes.",
      );
    }
    const normalizedBody = body.body.replace(/\r\n?/g, "\n").trim();
    if (normalizedBody.length < 1 || normalizedBody.length > 280) {
      throw new HttpError(
        400,
        "INVALID_MESSAGE",
        "Message body must be between 1 and 280 characters.",
      );
    }

    let weekNumber: number | undefined;
    if (body.weekNumber !== undefined && body.weekNumber !== null) {
      if (
        typeof body.weekNumber !== "number" ||
        !Number.isInteger(body.weekNumber) ||
        body.weekNumber < 1 ||
        body.weekNumber > league.totalWeeks
      ) {
        throw new HttpError(
          400,
          "INVALID_WEEK",
          `weekNumber must be an integer between 1 and ${league.totalWeeks}.`,
        );
      }
      weekNumber = body.weekNumber;
    }

    const authorName =
      league.memberProfiles[auth.uid]?.displayName ?? auth.displayName ?? "Manager";
    const record: LeagueMessageRecord = {
      messageId: `msg_${randomUUID()}`,
      leagueId: league.leagueId,
      memberUids: [...league.memberUids],
      authorUid: auth.uid,
      authorName,
      ...(weekNumber !== undefined ? { weekNumber } : {}),
      body: normalizedBody,
      reactions: {},
      createdAt: deps.now().toISOString(),
    };

    const saved = await deps.store.createLeagueMessage(record);
    if (!saved) {
      throw new HttpError(
        403,
        "FORBIDDEN",
        "Access is restricted to members of this private league.",
      );
    }

    sendJson(res, 201, { message: saved });
    return true;
  }

  const reactionMatch = /^\/api\/leagues\/([^/]+)\/messages\/([^/]+)\/reactions$/.exec(pathname);
  if (reactionMatch && method === "POST") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(reactionMatch[1], "leagueId");
    const messageId = decodeSegment(reactionMatch[2], "messageId");
    const league = await requireMember(deps.store, leagueId, auth.uid);

    const body = await readJsonBody(req);
    if (!isPlainRecord(body) || typeof body.emoji !== "string") {
      throw new HttpError(400, "INVALID_REACTION", "emoji must be one of the allowed reactions.");
    }
    const allowedSet: readonly string[] = ALLOWED_MESSAGE_REACTIONS;
    if (!allowedSet.includes(body.emoji)) {
      throw new HttpError(
        400,
        "INVALID_REACTION",
        `Reaction must be one of: ${ALLOWED_MESSAGE_REACTIONS.join(" ")}.`,
      );
    }

    const updated = await deps.store.toggleLeagueMessageReaction({
      leagueId: league.leagueId,
      messageId,
      userId: auth.uid,
      emoji: body.emoji as AllowedMessageReaction,
    });
    if (!updated) {
      throw new HttpError(404, "MESSAGE_NOT_FOUND", "League message not found.");
    }

    sendJson(res, 200, { message: updated });
    return true;
  }

  const messageDeleteMatch = /^\/api\/leagues\/([^/]+)\/messages\/([^/]+)$/.exec(pathname);
  if (messageDeleteMatch && method === "DELETE") {
    const auth = await resolveRequestAuth({
      authHeader: req.headers.authorization,
      store: deps.store,
      authVerifier: deps.authVerifier,
    });
    assertUserSession(auth);

    const leagueId = decodeSegment(messageDeleteMatch[1], "leagueId");
    const messageId = decodeSegment(messageDeleteMatch[2], "messageId");
    const league = await requireMember(deps.store, leagueId, auth.uid);

    const outcome = await deps.store.deleteLeagueMessage({
      leagueId: league.leagueId,
      messageId,
      actorUid: auth.uid,
    });
    if (outcome === "not_found") {
      throw new HttpError(404, "MESSAGE_NOT_FOUND", "League message not found.");
    }
    if (outcome === "forbidden") {
      throw new HttpError(
        403,
        "FORBIDDEN",
        "Only the message author or league commissioner can delete messages.",
      );
    }

    sendJson(res, 200, { ok: true, deleted: true, messageId });
    return true;
  }

  return false;
}
