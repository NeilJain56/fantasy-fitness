import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export interface OAuthStatePayload {
  nonce: string;
  uid: string;
  provider: "strava" | "fitbit";
  codeVerifier: string;
  redirectUri: string;
  expMs: number;
}

const KEY_HEX_REGEX = /^[a-f0-9]{64}$/i;
const VERSION_PREFIX = "v1:";

export function parseEncryptionKey(raw?: string): Buffer | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (KEY_HEX_REGEX.test(trimmed)) {
    const buf = Buffer.from(trimmed, "hex");
    return buf.length === 32 ? buf : null;
  }

  // Try base64 / base64url 32-byte key strictly (43 base64 chars + optional '=' padding).
  const b64Normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]{43}=?$/.test(b64Normalized)) {
    return null;
  }
  const buf = Buffer.from(b64Normalized, "base64");
  if (buf.length === 32) {
    return buf;
  }

  return null;
}

export function encryptSecret(plaintext: string, key: Buffer): string {
  if (key.length !== 32) {
    throw new RangeError("Encryption key must be exactly 32 bytes.");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION_PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSecret(encoded: string, key: Buffer): string {
  if (key.length !== 32) {
    throw new RangeError("Encryption key must be exactly 32 bytes.");
  }
  if (!encoded.startsWith(VERSION_PREFIX)) {
    throw new Error("Unsupported secret encoding version.");
  }
  const body = encoded.slice(VERSION_PREFIX.length);
  const parts = body.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error("Malformed encrypted secret envelope.");
  }
  const iv = Buffer.from(parts[0], "base64url");
  const tag = Buffer.from(parts[1], "base64url");
  const ciphertext = Buffer.from(parts[2], "base64url");
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error("Malformed encrypted secret IV or auth tag.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString("utf8");
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function signOAuthState(payload: OAuthStatePayload, key: Buffer): string {
  return encryptSecret(JSON.stringify(payload), key);
}

export function verifyOAuthState(
  token: string,
  key: Buffer,
  nowMs: number,
): OAuthStatePayload | null {
  if (!token || token.length > 4096) {
    return null;
  }
  let parsed: unknown;
  try {
    const json = decryptSecret(token, key);
    parsed = JSON.parse(json) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const rec = parsed as Record<string, unknown>;
  if (
    typeof rec.nonce !== "string" ||
    rec.nonce.length < 16 ||
    typeof rec.uid !== "string" ||
    rec.uid.length === 0 ||
    (rec.provider !== "strava" && rec.provider !== "fitbit") ||
    typeof rec.codeVerifier !== "string" ||
    rec.codeVerifier.length < 32 ||
    typeof rec.redirectUri !== "string" ||
    rec.redirectUri.length === 0 ||
    typeof rec.expMs !== "number" ||
    !Number.isFinite(rec.expMs) ||
    nowMs >= rec.expMs
  ) {
    return null;
  }
  return {
    nonce: rec.nonce,
    uid: rec.uid,
    provider: rec.provider,
    codeVerifier: rec.codeVerifier,
    redirectUri: rec.redirectUri,
    expMs: rec.expMs,
  };
}
