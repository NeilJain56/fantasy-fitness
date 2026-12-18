import { LEAGUE_MEDIAN_OPPONENT_ID } from "@fantasy-fitness/scoring-engine";

export interface TeamIdentity {
  initials: string;
  bg: string;
  trim: string;
}

export interface LineupSlotDefinition {
  slot: "STEP" | "SLP" | "Z2" | "ACT" | "STRK" | "CRDO" | "FLEX";
  label: string;
  shortLabel: string;
  isFlex?: boolean | undefined;
}

export const LINEUP_SLOTS: readonly LineupSlotDefinition[] = [
  { slot: "STEP", label: "Daily Steps", shortLabel: "Steps" },
  { slot: "SLP", label: "Sleep Recovery", shortLabel: "Sleep" },
  { slot: "Z2", label: "Zone 2 Aerobic", shortLabel: "Zone 2" },
  { slot: "ACT", label: "Active + Workouts", shortLabel: "Active" },
  { slot: "STRK", label: "Consistency Streak", shortLabel: "Streak" },
  { slot: "CRDO", label: "Cardio Trend", shortLabel: "Cardio" },
  { slot: "FLEX", label: "Ally Flex", shortLabel: "Ally Flex", isFlex: true },
] as const;

const SHIELD_PALETTE: readonly { bg: string; trim: string }[] = [
  { bg: "#0052A5", trim: "#93C5FD" }, // Royal Navy
  { bg: "#CC0000", trim: "#FCA5A5" }, // Broadcast Red
  { bg: "#157347", trim: "#86EFAC" }, // Turf Green
  { bg: "#C2410C", trim: "#FDBA74" }, // Burnt Orange (>= 5.18:1 AA with white)
  { bg: "#334155", trim: "#CBD5E1" }, // Steel Charcoal
  { bg: "#7F1D1D", trim: "#FCA5A5" }, // Athletic Maroon
];

export function formatSleepDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs <= 0) {
    return `${mins}m`;
  }
  return `${hrs}h ${String(mins).padStart(2, "0")}m`;
}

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
    const first = words[0].toUpperCase();
    return first.slice(0, 2);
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
  xs: 20,
  sm: 26,
  md: 36,
  lg: 50,
};

interface TeamShieldProps {
  userId: string;
  displayName: string;
  size?: "xs" | "sm" | "md" | "lg" | undefined;
  isLeagueMedian?: boolean | undefined;
}

export function TeamShield({
  userId,
  displayName,
  size = "sm",
  isLeagueMedian = false,
}: TeamShieldProps) {
  const identity = getTeamIdentity(userId, displayName, isLeagueMedian);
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
        fill={identity.bg}
        stroke={identity.trim}
        strokeWidth="2"
      />
      <path d="M5 13L35 28V22L5 7V13Z" fill="#FFFFFF" fillOpacity="0.14" />
      <text
        x="20"
        y="25.5"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="14.5"
        fontWeight="800"
        fontFamily="Barlow Condensed, Arial Narrow, sans-serif"
        letterSpacing="0.5"
      >
        {identity.initials}
      </text>
    </svg>
  );
}
