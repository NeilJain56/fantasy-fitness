import type { SyncTrustSummary } from "@fantasy-fitness/scoring-engine";
import { getTeamIdentity } from "../components/TeamShield.js";
import { describeSyncTrust } from "./mvp-helpers.js";
import type { SideScore } from "./types.js";

export const SHARE_CARD_FOOTER_TEXT = "fantasyfitness.club · Weekly Wearable Fantasy League";

export interface MatchupShareTeamPayload {
  userId: string;
  displayName: string;
  totalPoints: number;
  winProbPct: number;
  syncTrustLabel: string;
  irPassApplied: boolean;
  allyLabel: string;
  allyPoints: number;
  isLeagueMedian: boolean;
}

export interface MatchupSharePayload {
  leagueName: string;
  weekNumber: number;
  statusLabel: string;
  dateRangeLabel: string;
  myTeam: MatchupShareTeamPayload;
  oppTeam: MatchupShareTeamPayload;
}

function formatAllyLabel(side: SideScore, getName: (uid: string) => string): string {
  if (side.isLeagueMedian) return "Benchmark Lineup";
  if (side.allyFlex.valid && side.allyFlex.targetUserId) {
    return `${getName(side.allyFlex.targetUserId)} (+${side.allyFlex.points.toFixed(1)})`;
  }
  return "No FLEX Drafted";
}

export function buildMatchupSharePayload(params: {
  leagueName: string;
  weekNumber: number;
  status: string;
  dateRangeLabel: string;
  mySide: SideScore;
  oppSide: SideScore;
  myWinProbPct: number;
  getName: (uid: string) => string;
}): MatchupSharePayload {
  const mySyncTrust: SyncTrustSummary | undefined = params.mySide.ownBreakdown?.syncTrust;
  const oppSyncTrust: SyncTrustSummary | undefined = params.oppSide.ownBreakdown?.syncTrust;
  const oppProbPct = Math.max(0, Math.min(100, 100 - params.myWinProbPct));

  return {
    leagueName: params.leagueName,
    weekNumber: params.weekNumber,
    statusLabel: params.status.toUpperCase(),
    dateRangeLabel: params.dateRangeLabel,
    myTeam: {
      userId: params.mySide.userId,
      displayName: params.getName(params.mySide.userId),
      totalPoints: Number(params.mySide.totalPoints.toFixed(1)),
      winProbPct: Math.max(0, Math.min(100, Math.round(params.myWinProbPct))),
      syncTrustLabel: describeSyncTrust(mySyncTrust, params.mySide.isLeagueMedian).label,
      irPassApplied: params.mySide.irPassApplied,
      allyLabel: formatAllyLabel(params.mySide, params.getName),
      allyPoints: Number(params.mySide.allyFlex.points.toFixed(1)),
      isLeagueMedian: params.mySide.isLeagueMedian,
    },
    oppTeam: {
      userId: params.oppSide.userId,
      displayName: params.getName(params.oppSide.userId),
      totalPoints: Number(params.oppSide.totalPoints.toFixed(1)),
      winProbPct: Math.round(oppProbPct),
      syncTrustLabel: describeSyncTrust(oppSyncTrust, params.oppSide.isLeagueMedian).label,
      irPassApplied: params.oppSide.irPassApplied,
      allyLabel: formatAllyLabel(params.oppSide, params.getName),
      allyPoints: Number(params.oppSide.allyFlex.points.toFixed(1)),
      isLeagueMedian: params.oppSide.isLeagueMedian,
    },
  };
}

export function buildShareSummaryText(payload: MatchupSharePayload): string {
  const diff = payload.myTeam.totalPoints - payload.oppTeam.totalPoints;
  const margin =
    Math.abs(diff) < 0.05
      ? "All squared up"
      : diff > 0
        ? `Leading by ${diff.toFixed(1)} pts`
        : `Chasing by ${Math.abs(diff).toFixed(1)} pts`;
  return `Fantasy Fitness · ${payload.leagueName} (Week ${payload.weekNumber}): ${payload.myTeam.displayName} ${payload.myTeam.totalPoints.toFixed(1)} vs ${payload.oppTeam.displayName} ${payload.oppTeam.totalPoints.toFixed(1)} (${margin}).`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

function drawShield(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  userId: string,
  displayName: string,
  isLeagueMedian: boolean,
): void {
  const identity = getTeamIdentity(userId, displayName, isLeagueMedian);
  const w = size;
  const h = size * 1.1;
  const x = cx - w / 2;
  const y = cy - h / 2;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, y + 2);
  ctx.lineTo(x + w - 4, y + h * 0.16);
  ctx.lineTo(x + w - 4, y + h * 0.49);
  ctx.bezierCurveTo(x + w - 4, y + h * 0.74, cx + w * 0.24, y + h * 0.9, cx, y + h - 3);
  ctx.bezierCurveTo(cx - w * 0.24, y + h * 0.9, x + 4, y + h * 0.74, x + 4, y + h * 0.49);
  ctx.lineTo(x + 4, y + h * 0.16);
  ctx.closePath();
  ctx.fillStyle = identity.bg;
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = identity.trim;
  ctx.stroke();

  ctx.fillStyle = "#FFFFFF";
  ctx.font = `800 ${Math.round(size * 0.36)}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(identity.initials, cx, cy + 2);
  ctx.restore();
}

function truncateLine(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  let clipped = text;
  while (clipped.length > 3 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}…`;
}

export function renderMatchupShareCardCanvas(payload: MatchupSharePayload): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable to render share card.");
  }

  // Stadium Light Canvas
  ctx.fillStyle = "#EDEFF2";
  ctx.fillRect(0, 0, 1080, 1920);

  // Obsidian Top Broadcast Masthead + 3px Broadcast Red Accent Stripe
  ctx.fillStyle = "#121316";
  ctx.fillRect(0, 0, 1080, 260);
  ctx.fillStyle = "#CC0000";
  ctx.fillRect(0, 0, 1080, 14);

  ctx.fillStyle = "#FFFFFF";
  ctx.font = '800 74px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.textAlign = "left";
  ctx.fillText("FANTASY FITNESS", 72, 128);

  ctx.fillStyle = "#C4C9D4";
  ctx.font = '600 36px "Inter", sans-serif';
  ctx.fillText(
    truncateLine(ctx, `${payload.leagueName} · WEEK ${payload.weekNumber}`, 720),
    72,
    190,
  );

  // Status Stamp top-right
  const statusBg =
    payload.statusLabel === "LIVE"
      ? "#CC0000"
      : payload.statusLabel === "FINAL"
        ? "#157347"
        : "#B45309";
  ctx.fillStyle = statusBg;
  drawRoundedRect(ctx, 840, 82, 168, 66, 8);
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.font = '800 34px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText(payload.statusLabel, 924, 126);

  // Main White Broadcast Card
  ctx.fillStyle = "#FFFFFF";
  drawRoundedRect(ctx, 56, 320, 968, 1240, 16);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#D5D9E0";
  ctx.stroke();

  // Dark Module Bar
  ctx.fillStyle = "#181A1F";
  drawRoundedRect(ctx, 56, 320, 968, 106, 16);
  ctx.fill();
  ctx.fillRect(56, 396, 968, 30);

  ctx.fillStyle = "#FFFFFF";
  ctx.font = '800 40px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.textAlign = "left";
  ctx.fillText(`HEAD-TO-HEAD BOX SCORE · WK ${payload.weekNumber}`, 96, 386);
  ctx.fillStyle = "#C4C9D4";
  ctx.textAlign = "right";
  ctx.font = '600 30px "Inter", sans-serif';
  ctx.fillText(payload.dateRangeLabel, 984, 385);

  // Team Columns
  const drawTeamBlock = (team: MatchupShareTeamPayload, cx: number, isHome: boolean) => {
    drawShield(ctx, cx, 570, 150, team.userId, team.displayName, team.isLeagueMedian);
    ctx.fillStyle = "#121417";
    ctx.textAlign = "center";
    ctx.font = '800 46px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillText(truncateLine(ctx, team.displayName, 360), cx, 710);

    ctx.fillStyle = isHome ? "#0052A5" : "#4B5563";
    ctx.font = '700 28px "Inter", sans-serif';
    ctx.fillText(team.syncTrustLabel, cx, 760);

    ctx.fillStyle = "#121417";
    ctx.font = '800 132px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillText(team.totalPoints.toFixed(1), cx, 912);

    if (team.irPassApplied) {
      ctx.fillStyle = "#B45309";
      ctx.font = '800 28px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText("IR FLOOR ACTIVE", cx, 960);
    }
  };

  drawTeamBlock(payload.myTeam, 290, true);
  drawTeamBlock(payload.oppTeam, 790, false);

  // Center VS & Diff
  ctx.fillStyle = "#F1F3F6";
  drawRoundedRect(ctx, 492, 690, 96, 62, 8);
  ctx.fill();
  ctx.strokeStyle = "#C5CBD6";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "#4B5563";
  ctx.font = '800 34px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("VS", 540, 732);

  // Win Probability Bar
  ctx.fillStyle = "#D5D9E0";
  ctx.fillRect(96, 1025, 888, 2);

  ctx.textAlign = "left";
  ctx.fillStyle = "#0052A5";
  ctx.font = '700 30px "Inter", sans-serif';
  ctx.fillText(`YOU WIN PROB ${payload.myTeam.winProbPct}%`, 96, 1095);

  ctx.textAlign = "right";
  ctx.fillStyle = "#CC0000";
  ctx.fillText(`OPP WIN PROB ${payload.oppTeam.winProbPct}%`, 984, 1095);

  const trackW = 888;
  const homeW = Math.max(24, Math.min(trackW - 24, (trackW * payload.myTeam.winProbPct) / 100));
  ctx.fillStyle = "#0052A5";
  drawRoundedRect(ctx, 96, 1126, homeW - 4, 28, 6);
  ctx.fill();
  ctx.fillStyle = "#CC0000";
  drawRoundedRect(ctx, 96 + homeW + 4, 1126, trackW - homeW - 4, 28, 6);
  ctx.fill();

  // Ally Flex Highlight Banner
  ctx.fillStyle = "#FEF9EC";
  drawRoundedRect(ctx, 96, 1210, 888, 175, 10);
  ctx.fill();
  ctx.fillStyle = "#B45309";
  ctx.fillRect(96, 1210, 12, 175);

  ctx.fillStyle = "#B45309";
  ctx.textAlign = "left";
  ctx.font = '800 32px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.fillText("WEEKLY ALLY FLEX SLOT", 136, 1268);

  ctx.fillStyle = "#121417";
  ctx.font = '700 34px "Inter", sans-serif';
  ctx.fillText(truncateLine(ctx, payload.myTeam.allyLabel, 810), 136, 1330);

  // Margin Callout
  const diff = payload.myTeam.totalPoints - payload.oppTeam.totalPoints;
  const verdictText =
    Math.abs(diff) < 0.05
      ? "DEAD EVEN MATCHUP"
      : diff > 0
        ? `LEADING BY +${diff.toFixed(1)} PTS`
        : `TRAILING BY ${Math.abs(diff).toFixed(1)} PTS`;
  ctx.fillStyle = diff >= 0 ? "#ECFDF3" : "#FDF2F2";
  drawRoundedRect(ctx, 96, 1420, 888, 92, 10);
  ctx.fill();
  ctx.fillStyle = diff >= 0 ? "#157347" : "#CC0000";
  ctx.textAlign = "center";
  ctx.font = '800 42px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.fillText(verdictText, 540, 1480);

  // Footer Wordmark
  ctx.fillStyle = "#4B5563";
  ctx.font = '600 30px "Inter", sans-serif';
  ctx.fillText(SHARE_CARD_FOOTER_TEXT, 540, 1720);

  return canvas;
}

export async function exportMatchupShareCard(
  payload: MatchupSharePayload,
): Promise<"shared" | "downloaded"> {
  const canvas = renderMatchupShareCardCanvas(payload);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((out) => {
      if (out) {
        resolve(out);
      } else {
        reject(new Error("Could not encode 9:16 PNG share card."));
      }
    }, "image/png");
  });

  const fileName = `fantasy-fitness-week-${payload.weekNumber}.png`;
  const summaryText = buildShareSummaryText(payload);

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const file = new File([blob], fileName, { type: "image/png" });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `Fantasy Fitness · Week ${payload.weekNumber}`,
          text: summaryText,
          files: [file],
        });
        return "shared";
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw err;
      }
    }
  }

  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  return "downloaded";
}
