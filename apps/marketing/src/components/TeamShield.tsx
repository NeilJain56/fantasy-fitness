import { LEAGUE_MEDIAN_OPPONENT_ID } from "@fantasy-fitness/scoring-engine";

export interface TeamIdentity {
  initials: string;
  bg: string;
  trim: string;
}

const SHIELD_PALETTE: readonly { bg: string; trim: string }[] = [
  { bg: "#0052A5", trim: "#93C5FD" },
  { bg: "#CC0000", trim: "#FCA5A5" },
  { bg: "#157347", trim: "#86EFAC" },
  { bg: "#C2410C", trim: "#FDBA74" },
  { bg: "#334155", trim: "#CBD5E1" },
  { bg: "#7F1D1D", trim: "#FCA5A5" },
];

export function extractShieldInitials(displayName: string, userId: string): string {
  const cleaned = displayName
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  }
  if (words.length === 1 && words[0]) {
    return words[0].toUpperCase().slice(0, 2);
  }
  const fallback = userId.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return fallback.slice(0, 2) || "FF";
}

export function getTeamIdentity(
  userId: string,
  displayName: string,
  isLeagueMedian = false,
): TeamIdentity {
  if (isLeagueMedian || userId === LEAGUE_MEDIAN_OPPONENT_ID) {
    return {
      initials: "LM",
      bg: "#374151",
      trim: "#9CA3AF",
    };
  }
  let hash = 2166136261;
  for (let i = 0; i < userId.length; i += 1) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const color = SHIELD_PALETTE[hash % SHIELD_PALETTE.length] ?? SHIELD_PALETTE[0];
  return {
    initials: extractShieldInitials(displayName, userId),
    bg: color?.bg ?? "#0052A5",
    trim: color?.trim ?? "#93C5FD",
  };
}

const SIZE_PX: Record<"xs" | "sm" | "md" | "lg", number> = {
  xs: 22,
  sm: 28,
  md: 36,
  lg: 46,
};

export interface TeamShieldProps {
  userId: string;
  displayName: string;
  size?: "xs" | "sm" | "md" | "lg" | undefined;
  isLeagueMedian?: boolean | undefined;
  initialsOverride?: string | undefined;
  bgOverride?: string | undefined;
  trimOverride?: string | undefined;
}

export function TeamShield({
  userId,
  displayName,
  size = "sm",
  isLeagueMedian = false,
  initialsOverride,
  bgOverride,
  trimOverride,
}: TeamShieldProps) {
  const identity = getTeamIdentity(userId, displayName, isLeagueMedian);
  const initials = initialsOverride ?? identity.initials;
  const bg = bgOverride ?? identity.bg;
  const trim = trimOverride ?? identity.trim;
  const px = SIZE_PX[size];
  return (
    <svg
      width={px}
      height={Math.round(px * 1.1)}
      viewBox="0 0 40 44"
      fill="none"
      aria-hidden="true"
      className="team-shield"
    >
      <path
        d="M20 2L37 8V21.5C37 32.1 29.5 39.4 20 42.5C10.5 39.4 3 32.1 3 21.5V8L20 2Z"
        fill={bg}
        stroke={trim}
        strokeWidth="2"
      />
      <path d="M5 13L35 28V22L5 7V13Z" fill="#FFFFFF" fillOpacity="0.14" />
      <text x="20" y="25.5" textAnchor="middle" fill="#FFFFFF" className="team-shield-initials">
        {initials}
      </text>
    </svg>
  );
}

export function LeagueEmblem() {
  return (
    <svg
      width={28}
      height={31}
      viewBox="0 0 40 44"
      fill="none"
      aria-hidden="true"
      className="league-emblem"
    >
      <path
        d="M20 2L37 8V21.5C37 32.1 29.5 39.4 20 42.5C10.5 39.4 3 32.1 3 21.5V8L20 2Z"
        fill="#1D2025"
        stroke="#CC0000"
        strokeWidth="2.5"
      />
      <path d="M5 12.5L35 27.5V21.5L5 6.5V12.5Z" fill="#FFFFFF" fillOpacity="0.14" />
      <path d="M12 16H28V19.5H16V22.5H25V26H16V32H12V16Z" fill="#FFFFFF" />
    </svg>
  );
}
