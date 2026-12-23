import { hashSecretToken } from "@fantasy-fitness/connectors";
import { HttpError } from "./http.js";
import type { AppStore } from "./store.js";

export const INGEST_TOKEN_PREFIX = "ff_sync_";
/** `ff_sync_` + 32 random bytes in base64url (43 chars), exactly as the token route mints them. */
const INGEST_TOKEN_FORMAT = /^ff_sync_[A-Za-z0-9_-]{43}$/;

export function isWellFormedIngestToken(token: string): boolean {
  return INGEST_TOKEN_FORMAT.test(token);
}

export interface AuthenticatedUser {
  uid: string;
  email?: string | undefined;
  displayName?: string | undefined;
}

export type RequestAuth =
  | {
      kind: "user";
      uid: string;
      email?: string | undefined;
      displayName?: string | undefined;
    }
  | {
      kind: "ingest_token";
      uid: string;
      tokenId: string;
    };

export interface AuthVerifier {
  verifyUserToken(idToken: string): Promise<AuthenticatedUser | null>;
  deleteUser?(uid: string): Promise<void>;
}

export function extractBearerToken(authHeader: string | string[] | undefined): string | null {
  if (typeof authHeader !== "string") {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  return match?.[1] ?? null;
}

export async function resolveRequestAuth(params: {
  authHeader: string | string[] | undefined;
  store: AppStore;
  authVerifier?: AuthVerifier | undefined;
}): Promise<RequestAuth> {
  const token = extractBearerToken(params.authHeader);
  if (!token) {
    throw new HttpError(401, "UNAUTHORIZED", "Missing Bearer authentication token.");
  }

  if (token.startsWith(INGEST_TOKEN_PREFIX)) {
    // Reject junk by shape before touching the database.
    if (!isWellFormedIngestToken(token)) {
      throw new HttpError(401, "INVALID_SYNC_TOKEN", "Invalid or revoked personal sync token.");
    }
    const tokenHash = hashSecretToken(token);
    const record = await params.store.findActiveIngestTokenByHash(tokenHash);
    if (!record) {
      throw new HttpError(401, "INVALID_SYNC_TOKEN", "Invalid or revoked personal sync token.");
    }
    return {
      kind: "ingest_token",
      uid: record.userId,
      tokenId: record.tokenId,
    };
  }

  if (!params.authVerifier) {
    throw new HttpError(401, "UNAUTHORIZED", "User authentication is not configured.");
  }

  let user: AuthenticatedUser | null = null;
  try {
    user = await params.authVerifier.verifyUserToken(token);
  } catch (err: unknown) {
    const rawCode =
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      typeof (err as { code: unknown }).code === "string"
        ? (err as { code: string }).code
        : err instanceof Error
          ? err.name
          : "unknown";
    const safeCode = /^[a-zA-Z0-9/_-]{1,64}$/.test(rawCode) ? rawCode : "unknown";
    console.warn("[auth] verifyUserToken failed:", safeCode);
    throw new HttpError(401, "UNAUTHORIZED", "Invalid or expired user authentication token.");
  }
  if (!user?.uid) {
    throw new HttpError(401, "UNAUTHORIZED", "Invalid or expired user authentication token.");
  }

  return {
    kind: "user",
    uid: user.uid,
    ...(user.email !== undefined ? { email: user.email } : {}),
    ...(user.displayName !== undefined ? { displayName: user.displayName } : {}),
  };
}

export function assertUserSession(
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
