import { createHash } from "node:crypto";
import { isValidLocalDate } from "@fantasy-fitness/scoring-engine";
import { ConnectorValidationError } from "./errors.js";

function assertSafeKeySegment(value: string, fieldName: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      `${fieldName} must be a non-empty string.`,
      fieldName,
    );
  }
  if (value.includes("\0")) {
    throw new ConnectorValidationError(
      "INVALID_PAYLOAD",
      `${fieldName} cannot contain null bytes.`,
      fieldName,
    );
  }
}

export function buildDailySnapshotKey(userId: string, source: string, localDate: string): string {
  assertSafeKeySegment(userId, "userId");
  assertSafeKeySegment(source, "source");
  if (!isValidLocalDate(localDate)) {
    throw new ConnectorValidationError(
      "INVALID_DATE",
      `Invalid localDate "${localDate}". Expected YYYY-MM-DD.`,
      "localDate",
    );
  }
  return createHash("sha256").update(`${userId}\0${source}\0${localDate}`, "utf8").digest("hex");
}

export function buildWorkoutKey(userId: string, source: string, externalId: string): string {
  assertSafeKeySegment(userId, "userId");
  assertSafeKeySegment(source, "source");
  assertSafeKeySegment(externalId, "externalId");
  return createHash("sha256").update(`${userId}\0${source}\0${externalId}`, "utf8").digest("hex");
}

export function hashSecretToken(rawToken: string): string {
  if (typeof rawToken !== "string" || rawToken.trim().length === 0) {
    throw new ConnectorValidationError("INVALID_PAYLOAD", "Token must be a non-empty string.");
  }
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}
