/**
 * A small filter for objectionable league, team and display names, the only user-written text other
 * people see in Scrimmage (App Store guideline 1.2 asks apps with user-generated content to filter
 * it). It is deliberately simple: whole words from a short list, after undoing common character
 * swaps, plus a few slurs that are rejected even inside longer words.
 */

const LEET: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "8": "b",
  "@": "a",
  $: "s",
  "!": "i",
};

/** Rejected as whole words (so "Scunthorpe" or "Essex" stay fine). */
const BLOCKED_WORDS = new Set([
  "fuck",
  "fucker",
  "fuckers",
  "fucking",
  "motherfucker",
  "shit",
  "shitty",
  "bullshit",
  "cunt",
  "cunts",
  "bitch",
  "bitches",
  "whore",
  "slut",
  "dick",
  "dickhead",
  "cock",
  "pussy",
  "asshole",
  "bastard",
  "twat",
  "wanker",
  "porn",
  "rape",
  "rapist",
  "nazi",
  "hitler",
  "kkk",
  "retard",
  "retarded",
  "kike",
  "chink",
  "spic",
]);

/** Rejected anywhere in the name, even run together with other letters. */
const BLOCKED_ANYWHERE = ["nigger", "nigga", "faggot", "tranny"];

function deLeet(input: string): string {
  let out = "";
  for (const ch of input.toLowerCase()) out += LEET[ch] ?? ch;
  return out;
}

/** True when the name contains a blocked word. */
export function isObjectionableName(name: string): boolean {
  const normalized = deLeet(name.normalize("NFKD").replace(/[\u0300-\u036f]/g, ""));
  const words = normalized.split(/[^a-z]+/).filter(Boolean);
  if (words.some((w) => BLOCKED_WORDS.has(w))) return true;
  // Also catch words spelled out letter by letter ("f.u.c.k", "Team S H I T").
  const spelled = normalized.match(/\b[a-z](?:[^a-z]+[a-z]\b)+/g) ?? [];
  if (spelled.some((run) => BLOCKED_WORDS.has(run.replace(/[^a-z]/g, "")))) return true;
  const joined = words.join("");
  if (BLOCKED_WORDS.has(joined)) return true;
  return BLOCKED_ANYWHERE.some((slur) => joined.includes(slur));
}
