import { randomInt } from "node:crypto";
import { hashSecretToken } from "@fantasy-fitness/connectors";

/** No 0/O, 1/I/L: codes are read aloud and typed by hand. */
const SHARE_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const SHARE_CODE_LENGTH = 8;
const LEGACY_INVITE_PREFIX = "ff_inv_";

/** A fresh shared league invite code, normalized (no hyphen), e.g. "K7QX2MXP". */
export function generateShareCode(): string {
  let code = "";
  for (let i = 0; i < SHARE_CODE_LENGTH; i += 1) {
    code += SHARE_CODE_ALPHABET[randomInt(SHARE_CODE_ALPHABET.length)];
  }
  return code;
}

/** "K7QX2MXP" -> "K7QX-2MXP". */
export function formatShareCode(code: string): string {
  return code.length === SHARE_CODE_LENGTH ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/**
 * Turns whatever a person pasted (a short code in any case or spacing, a full invite link, or a
 * legacy `ff_inv_` code) into the exact string whose hash is stored for the invite.
 */
export function normalizeInviteInput(input: string): string {
  let value = input.trim();
  const joinParam = /[?&]join=([^&#\s]+)/.exec(value);
  if (joinParam?.[1]) {
    try {
      value = decodeURIComponent(joinParam[1]).trim();
    } catch {
      value = joinParam[1].trim();
    }
  }
  if (value.startsWith(LEGACY_INVITE_PREFIX)) {
    return value;
  }
  return value.toUpperCase().replace(/[\s-]+/g, "");
}

export function hashInviteInput(input: string): string {
  return hashSecretToken(normalizeInviteInput(input));
}
