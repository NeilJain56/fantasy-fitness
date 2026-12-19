import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App.js";

const MARKETING_ROOT = resolve(import.meta.dirname, "..");
const REPO_ROOT = resolve(MARKETING_ROOT, "../..");
const APP_BASE = "https://fantasy-fitness.cloud.run";

function collectFiles(dir: string, exts: readonly string[]): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith(".")) {
      continue;
    }
    const full = join(dir, entry);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) {
      continue;
    }
    if (stat.isDirectory()) {
      results.push(...collectFiles(full, exts));
    } else if (stat.isFile() && exts.some((ext) => entry.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

function stripTagsToVisibleText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&apos;", "'")
    .replace(/\s+/g, " ")
    .trim();
}

function parseHexColor(hex: string): [number, number, number] {
  const cleaned = hex.replace("#", "").trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : cleaned;
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractCssTokens(css: string): Record<string, string> {
  const rootMatch = css.match(/:root\s*\{([\s\S]*?)\}/);
  expect(rootMatch, "expected :root block in styles.css").not.toBeNull();
  const tokens: Record<string, string> = {};
  for (const match of (rootMatch?.[1] ?? "").matchAll(
    /(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g,
  )) {
    const name = match[1];
    const value = match[2];
    if (name && value) {
      tokens[name] = value;
    }
  }
  return tokens;
}

function findCssRuleBodies(css: string, selectorRegex: RegExp): string[] {
  const bodies: string[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (match[1] ?? "").trim();
    const body = match[2] ?? "";
    if (selectorRegex.test(selector)) {
      bodies.push(body);
    }
  }
  return bodies;
}

function extractMediaBlock(css: string, minWidthPx: number): string {
  const header = `@media (min-width: ${minWidthPx}px)`;
  const startIdx = css.indexOf(header);
  expect(startIdx, `expected ${header} block in styles.css`).toBeGreaterThan(-1);
  const openBrace = css.indexOf("{", startIdx);
  let depth = 0;
  for (let i = openBrace; i < css.length; i++) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return css.slice(openBrace + 1, i);
      }
    }
  }
  throw new Error(`Unclosed ${header} block`);
}

describe("apps/marketing SSR contract", () => {
  const DEMO_BASE = "https://demo.fantasyfitness.club";
  const html = renderToStaticMarkup(
    createElement(App, { appBaseUrl: APP_BASE, demoBaseUrl: DEMO_BASE }),
  );
  const visibleText = stripTagsToVisibleText(html);

  it("renders semantic landmarks, exactly one h1, text-scoped CTA hrefs, and invite code jumper", () => {
    const h1Matches = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi) ?? [];
    expect(h1Matches).toHaveLength(1);
    expect(stripTagsToVisibleText(h1Matches[0] ?? "")).toBe("Fantasy football for your workouts.");

    expect(html).toMatch(/<header\b/);
    expect(html).toMatch(/<main\b/);
    expect(html).toMatch(/<footer\b/);

    const anchorMatches = [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
    const startLeagueAnchors = anchorMatches.filter(
      (m) => stripTagsToVisibleText(m[2] ?? "") === "Start a League",
    );
    const liveDemoAnchors = anchorMatches.filter(
      (m) => stripTagsToVisibleText(m[2] ?? "") === "Try Live Demo",
    );
    const privacyAnchors = anchorMatches.filter((m) =>
      /Privacy Policy/i.test(stripTagsToVisibleText(m[2] ?? "")),
    );
    expect(startLeagueAnchors.length).toBeGreaterThanOrEqual(2);
    for (const anchor of startLeagueAnchors) {
      expect(anchor[1]).toBe(`${APP_BASE}/?tab=leagues`);
    }
    expect(liveDemoAnchors.length).toBeGreaterThanOrEqual(2);
    for (const anchor of liveDemoAnchors) {
      expect(anchor[1]).toBe(`${DEMO_BASE}/`);
    }
    expect(privacyAnchors.length).toBeGreaterThanOrEqual(2);
    for (const anchor of privacyAnchors) {
      expect(anchor[1]).toBe(`${APP_BASE}/privacy`);
    }

    expect(html).toContain('id="invite-code-box"');
    expect(html).toContain('id="invite-code-input"');
    expect(html).toContain('href="#invite-code-box"');
    expect(visibleText).toContain("Have a code?");
    expect(visibleText).toContain("Free during beta.");
    expect(visibleText).toContain(
      "Paste just the code or the whole text message from your commissioner.",
    );
    expect(visibleText).toContain("PLAY IN BROWSER");
  });

  it("renders coherent live Week 3 Matchup with YT/WATCH vs CASEY B./HYBRID and balanced sections", () => {
    expect(visibleText).toContain("Week 3 Matchup");
    expect(html).toContain(">YT<");
    expect(visibleText).toContain("YOUR TEAM");
    expect(visibleText).toContain("CASEY B.");
    expect(visibleText).toContain("WATCH");
    expect(visibleText).toContain("HYBRID");
    expect(visibleText).toContain("POINT SHARE 49%");
    expect(visibleText).toContain("198.5");
    expect(visibleText).toContain("210.5");
    expect(visibleText).toContain("8,500 steps × 6d");
    expect(visibleText).toContain("35m × 6d · 4 workouts");
    expect(visibleText).toContain("Sample matchup.");
    expect(visibleText).toContain("Pick: Sam (Zone 2)");
    expect(visibleText).toContain("Pick: Devon (Steps)");
    expect(visibleText).toContain("Mon–Sun Sync");
    expect(visibleText).toContain("Tuesday correction window (default 36h)");
    expect(visibleText).toContain("Mirror one league mate's slot each week");
    expect(visibleText).toContain("Supported watches & private leagues");
    expect(visibleText).toContain("Data & Deletion");
    expect(visibleText).toContain("standard columns (date, steps, sleep, active min)");
    expect(visibleText).toContain("ODD TEAMS");
    expect(visibleText).toContain("SICK OR INJURED");
    expect(visibleText).toContain("POSTSEASON");
    expect(visibleText).toContain("0–4 commissioner-set passes per season (default 1)");

    // Realistic Desk Walker default (<= 9,000 steps/day).
    const stepsInputMatch = html.match(/id="calc-steps"[^>]*value="(\d+)"/i);
    expect(stepsInputMatch).not.toBeNull();
    expect(Number(stepsInputMatch?.[1])).toBeLessThanOrEqual(9000);

    const boxScoreTable = html.match(/<table\b[^>]*class="box-score-table"[\s\S]*?<\/table>/i);
    expect(boxScoreTable).not.toBeNull();
    const tfootMatch = (boxScoreTable?.[0] ?? "").match(/<tfoot\b[^>]*>([\s\S]*?)<\/tfoot>/i);
    const tfootHtml = tfootMatch?.[1] ?? "";
    expect(tfootHtml).toContain("LIVE");
    expect(tfootHtml).not.toContain("FINAL");
    expect(tfootHtml).not.toMatch(/Points only/i);
    const tfootCells = [...tfootHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
    expect(tfootCells).toHaveLength(5);
    expect(stripTagsToVisibleText(tfootCells[1]?.[1] ?? "")).toMatch(/^\d+\.\d$/);
    expect(stripTagsToVisibleText(tfootCells[3]?.[1] ?? "")).toMatch(/^\d+\.\d$/);
    expect(stripTagsToVisibleText(tfootCells[4]?.[1] ?? "")).toBe("");
  });

  it("lists each supported wearable with its exact honest sync stamp, beta note, and 8 FAQ items (only Q1 open)", () => {
    const expectedGearStamps: Record<string, string> = {
      "Apple Watch": "SHORTCUT / EXPORT",
      Garmin: "CSV / BRIDGE",
      "Pixel Watch": "FITBIT / EXPORT",
      Strava: "LINK OR CSV",
      Fitbit: "LINK OR CSV",
      "Studio Check-In": "MANUAL",
    };
    const gearItems = [
      ...html.matchAll(/<li\b[^>]*class="gear-item[^"]*"[^>]*>([\s\S]*?)<\/li>/gi),
    ];
    expect(gearItems).toHaveLength(Object.keys(expectedGearStamps).length);
    for (const [provider, expectedStamp] of Object.entries(expectedGearStamps)) {
      const matchedItem = gearItems.find((item) =>
        stripTagsToVisibleText(item[1] ?? "").startsWith(provider),
      );
      expect(matchedItem, `missing gear-item for ${provider}`).toBeDefined();
      const itemText = stripTagsToVisibleText(matchedItem?.[1] ?? "");
      expect(itemText, `${provider} stamp mismatch`).toContain(expectedStamp);
    }

    expect(visibleText).toMatch(/iOS/i);
    expect(visibleText).toMatch(/Android/i);
    expect(visibleText).toMatch(/beta/i);
    expect(visibleText).toContain("Google Sign-In");
    expect(visibleText).not.toMatch(/Download on the App Store/i);
    expect(visibleText).not.toMatch(/Get it on Google Play/i);

    const faqMatches = [...html.matchAll(/<details\b([^>]*)class="faq-item"([^>]*)>/gi)];
    expect(faqMatches).toHaveLength(8);
    const openFaqMatches = faqMatches.filter((m) => /\bopen(?:="[^"]*")?(?=\s|$|>)/i.test(m[0]));
    expect(openFaqMatches).toHaveLength(1);
    expect(/\bopen(?:="[^"]*")?/i.test(faqMatches[0]?.[0] ?? "")).toBe(true);
  });

  it("renders accurate live scoring rules and avoids stale PRD claims", () => {
    expect(visibleText).toContain("4–24");
    expect(visibleText).toContain("Redemption Cup");
    expect(visibleText).toContain("288.0");
    expect(visibleText).toMatch(/7h\+\s*=\s*full\s*5\.0\s*pts\/day/i);
    expect(visibleText).toMatch(/6,000\s*steps\s*OR\s*≥\s*20\s*active\s*min/i);
    expect(visibleText).toContain("70%");
    expect(visibleText).toContain("4 active days/wk");
    expect(visibleText).toContain("0.5 pt / 1k (10k–16k)");
    expect(visibleText).toContain("0.75/1k to 8k, 0.25/1k (8k–12k)");
    expect(visibleText).toContain("5–<7h = 2");
    expect(visibleText).toContain("Improves or holds");
    expect(visibleText).toContain("Below baseline or not tracked");
    expect(visibleText).toContain("Up to 126.0");

    // Stale PRD text must never return.
    expect(visibleText).not.toMatch(/\b4[–-]12\b/);
    expect(visibleText).not.toMatch(/>\s*9h\s*=\s*3/i);
    expect(visibleText).not.toMatch(/toilet bowl/i);
  });

  it("enforces strict per-row Points-Only Opponent Privacy across all 14 opponent cells", () => {
    const boxScoreTable = html.match(/<table\b[^>]*class="box-score-table"[\s\S]*?<\/table>/i);
    const tbodyMatch = (boxScoreTable?.[0] ?? "").match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i);
    const rows = [...(tbodyMatch?.[1] ?? "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
    expect(rows).toHaveLength(7);

    const privateSlots = new Set(["STEP", "SLP", "Z2", "ACT"]);
    for (const row of rows) {
      const cells = [...(row[1] ?? "").matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
      const slot = stripTagsToVisibleText(cells[2]?.[1] ?? "");
      const oppLabel = stripTagsToVisibleText(cells[4]?.[1] ?? "");
      if (privateSlots.has(slot)) {
        expect(oppLabel, `${slot} opponent cell must be exactly "Private"`).toBe("Private");
      }
    }

    const oppCells = [...html.matchAll(/<td\b[^>]*data-side="opponent"[^>]*>([\s\S]*?)<\/td>/gi)];
    expect(oppCells).toHaveLength(14);

    const oppText = oppCells.map((m) => stripTagsToVisibleText(m[1] ?? "")).join(" | ");
    expect(oppText).toContain("Private");
    expect(oppText).toContain("6-day streak");
    expect(oppText).toContain("Unchanged");
    expect(oppText).toContain("Pick: Devon (Steps)");
    expect(oppText).not.toMatch(/Hidden/i);
    expect(oppText).not.toMatch(/Points only/i);

    // Raw biometric units/values must never leak into opponent cells.
    expect(oppText).not.toMatch(/\b\d+[a-z]*\s*steps\b/i);
    expect(oppText).not.toMatch(/\b\d+\s*k\b/i);
    expect(oppText).not.toMatch(/\d+\s*h\b/i);
    expect(oppText).not.toMatch(/\b\d+\s*m(?:in)?(?=\/|\s|$)/i);
    expect(oppText).not.toMatch(/\bmin\/(wk|d)\b/i);
    expect(oppText).not.toMatch(/\bbpm\b/i);
    expect(oppText).not.toMatch(/\bvo2\b/i);
    expect(oppText).not.toMatch(/\bwkt\b/i);
    expect(oppText).not.toMatch(/workouts?/i);
    expect(oppText).not.toMatch(/\b\d{4,5}\b/);
    expect(oppText).not.toMatch(/\b\d{1,3},\d{3}\b/);
  });

  it("contains zero spaced em-dashes, banned tech-stack leaks, internal token leaks, or AI-slop clichés", () => {
    const spacedEmDashes = visibleText.match(/ — /g) ?? [];
    expect(spacedEmDashes).toHaveLength(0);

    const bannedInternalAndSpecLeaks = [
      /Flag Gold/i,
      /RULES V1/i,
      /ruleset\s*\(v1\)/i,
      /\?join=/i,
      /\bProvenance\b/i,
      /Field-level protection/i,
      /JORDAN M\./i,
      /TUE[–-]SAT/i,
      /WIN 53%/i,
      /4\/7d recovery cadence/i,
      /\bactive d\b/i,
      /to peek\?/i,
      /bare code/i,
      /turned on by your league host/i,
      /2-team test leagues/i,
      /heavy lifting\/HIIT volume/i,
      /locker-room privacy/i,
    ];
    for (const pattern of bannedInternalAndSpecLeaks) {
      expect(visibleText, `internal/editorial leak matched ${pattern}`).not.toMatch(pattern);
    }

    const bannedTech = [
      /\bFirestore\b/i,
      /\bCloud Run\b/i,
      /\bFirebase\b/i,
      /\bCapacitor\b/i,
      /\bPKCE\b/i,
      /\bAES-256\b/i,
      /\bSHA-256\b/i,
      /\bOAuth2?\b/i,
      /\bREST API\b/i,
      /\bPWA\b/,
      /\bBearer token\b/i,
      /\bwebhook\b/i,
      /\bJSON\b/,
      /\bVite\b/,
      /\bReact\b/,
      /\bTypeScript\b/,
      /\bIANA\b/,
      /\bCORS\b/,
      /\bHealthKit\b/i,
    ];
    for (const pattern of bannedTech) {
      expect(visibleText, `tech-stack leak matched ${pattern}`).not.toMatch(pattern);
    }

    const bannedCliches = [
      /Supercharge/i,
      /Elevate your/i,
      /Reimagine/i,
      /Revolutionize/i,
      /Unleash/i,
      /Gamify/i,
      /Seamless/i,
      /Next-gen/i,
      /Game-changer/i,
      /Turn sweat into/i,
      /Privacy-first platform/i,
      /Effortless tracking/i,
      /Level up your/i,
      /Track\.\s*Compete\.\s*Win\./i,
      /No guesswork\.\s*No gimmicks\./i,
      /Lorem ipsum/i,
    ];
    for (const pattern of bannedCliches) {
      expect(visibleText, `AI-slop cliché matched ${pattern}`).not.toMatch(pattern);
    }
  });
});

describe("apps/marketing source, CSS, WCAG contrast, CSP, and asset hygiene audit", () => {
  const sourceFiles = collectFiles(join(MARKETING_ROOT, "src"), [".ts", ".tsx", ".css"]).filter(
    (file) => !file.endsWith(".test.ts") && !file.endsWith(".test.tsx"),
  );
  const indexHtml = readFileSync(join(MARKETING_ROOT, "index.html"), "utf8");
  const faviconSvg = readFileSync(join(MARKETING_ROOT, "public/favicon.svg"), "utf8");
  const css = readFileSync(join(MARKETING_ROOT, "src/styles.css"), "utf8");

  it("loads /app-config.js and avoids inline scripts, style=, on*=, SVG hazards, and third-party URLs", () => {
    expect(indexHtml).toContain('<script src="/app-config.js"></script>');
    expect(indexHtml).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
    expect(indexHtml).toContain('property="og:title"');
    expect(indexHtml).toContain('property="og:description"');
    expect(indexHtml).toContain('property="og:type"');

    // No inline scripts, style=, or on*= event handlers in index.html.
    const scripts = [...indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    for (const [, attrs = "", body = ""] of scripts) {
      expect(attrs).toMatch(/\bsrc=/i);
      expect(body.trim()).toBe("");
    }
    expect(indexHtml).not.toMatch(/\bstyle\s*=/i);
    expect(indexHtml).not.toMatch(/\bon[a-z]+\s*=/i);
    expect(indexHtml).not.toMatch(/https?:\/\//i);

    // Safe static favicon.svg (zero script, handlers, foreignObject, or external href).
    expect(faviconSvg).not.toMatch(/<script\b/i);
    expect(faviconSvg).not.toMatch(/\bon[a-z]+\s*=/i);
    expect(faviconSvg).not.toMatch(/<foreignObject\b/i);
    expect(faviconSvg).not.toMatch(/\b(?:xlink:)?href\s*=\s*["']https?:/i);

    for (const file of sourceFiles) {
      const content = readFileSync(file, "utf8");
      const label = file.slice(MARKETING_ROOT.length + 1);

      expect(content, `${label} must not use inline style={{`).not.toMatch(/style=\{\{/);
      expect(content, `${label} must not use dangerouslySetInnerHTML`).not.toContain(
        "dangerouslySetInnerHTML",
      );

      if (label !== "src/lib/marketing-helpers.ts") {
        expect(content, `${label} must not contain external https:// URLs`).not.toMatch(
          /https?:\/\//i,
        );
      } else {
        const codeOnly = content
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .split(/\r?\n/)
          .filter((line) => !line.trimStart().startsWith("//"))
          .join("\n");
        const urls = codeOnly.match(/https?:\/\/[^\s"'`)>]+/gi) ?? [];
        expect(urls.length).toBeGreaterThanOrEqual(1);
        for (const url of urls) {
          expect(["https://app.fantasyfitness.club", "https://demo.fantasyfitness.club"]).toContain(
            url,
          );
        }
      }
    }
  });

  it("passes WCAG 2.1 AA contrast math on :root token pairs and enforces selector-scoped CSS rules", () => {
    const tokens = extractCssTokens(css);
    const getTok = (name: string): string => {
      const value = tokens[name];
      expect(value, `missing token ${name}`).toBeDefined();
      return value ?? "#000000";
    };

    const pairs: readonly [string, string, string][] = [
      ["--ink-primary", "--bg-canvas", "primary ink on canvas"],
      ["--ink-primary", "--bg-surface", "primary ink on surface"],
      ["--ink-secondary", "--bg-canvas", "secondary ink on canvas"],
      ["--ink-secondary", "--bg-col-header", "secondary ink on column header"],
      ["--ink-secondary", "--bg-surface", "secondary ink on surface"],
      ["--ink-muted", "--bg-surface", "muted ink on surface"],
      ["--ink-muted", "--bg-zebra", "muted ink on zebra"],
      ["--ink-on-dark", "--bg-obsidian", "on-dark ink on obsidian"],
      ["--ink-on-dark", "--bg-module-bar", "on-dark ink on module bar"],
      ["--ink-on-dark-muted", "--bg-obsidian", "muted on-dark on obsidian"],
      ["--ink-on-dark-muted", "--bg-charcoal", "muted on-dark on charcoal"],
      ["--ink-on-dark", "--navy", "white on navy"],
      ["--navy", "--bg-surface", "navy on surface"],
      ["--turf-green", "--bg-surface", "turf on surface"],
      ["--turf-green", "--turf-tint", "turf on turf tint"],
      ["--broadcast-red", "--bg-surface", "red on surface"],
      ["--broadcast-red", "--broadcast-red-tint", "red on red tint"],
      ["--flag-gold", "--bg-surface", "gold on surface"],
      ["--flag-gold", "--flag-gold-tint", "gold on gold tint"],
    ];
    for (const [fg, bg, desc] of pairs) {
      expect(
        contrastRatio(getTok(fg), getTok(bg)),
        `WCAG AA failed for ${desc}`,
      ).toBeGreaterThanOrEqual(4.5);
    }

    // Muted ink (#6B7280) must never be paired directly with --bg-col-header or --bg-canvas.
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = (match[1] ?? "").trim();
      const body = match[2] ?? "";
      if (body.includes("var(--ink-muted)")) {
        expect(body, `${selector} must not pair --ink-muted with --bg-col-header`).not.toContain(
          "var(--bg-col-header)",
        );
        expect(body, `${selector} must not pair --ink-muted with --bg-canvas`).not.toContain(
          "var(--bg-canvas)",
        );
      }
    }

    expect(css).not.toMatch(/border-radius\s*:\s*9999px/i);
    expect(css).not.toMatch(/background-clip\s*:\s*text/i);
    expect(css).not.toMatch(
      /#(8b5cf6|7c3aed|a855f7|9333ea|6366f1|4f46e5|818cf8|c084fc|e879f9|d946ef)\b/i,
    );
    expect(css).not.toMatch(/animate-pulse|pulse/i);
    expect(css).toContain(":focus-visible");

    // Selector-scoped layout guards.
    expect(findCssRuleBodies(css, /^\.page-section$/).join("\n")).toContain(
      "scroll-margin-top: 108px",
    );
    expect(findCssRuleBodies(css, /^\.calc-select$/).join("\n")).toContain("padding-right: 28px");
    expect(findCssRuleBodies(css, /^\.bs-sublabel$/).join("\n")).toContain(
      "font-variant-numeric: tabular-nums",
    );

    const desktop1024 = extractMediaBlock(css, 1024);
    expect(findCssRuleBodies(desktop1024, /^\.split-2-grid$/).join("\n")).toContain(
      "align-items: start",
    );

    const desktop961 = extractMediaBlock(css, 961);
    expect(findCssRuleBodies(desktop961, /^\.footer-inner$/).join("\n")).toContain(
      "flex-wrap: wrap",
    );
    expect(findCssRuleBodies(desktop961, /^\.footer-inner$/).join("\n")).not.toContain(
      "flex-wrap: nowrap",
    );

    const desktop1200 = extractMediaBlock(css, 1200);
    expect(findCssRuleBodies(desktop1200, /^\.footer-inner$/).join("\n")).toContain(
      "flex-wrap: nowrap",
    );
  });
});

describe("apps/marketing packaging & isolation audit", () => {
  it("keeps zero runtime/optional/peer/bundle dependencies, strict Vite CSP build flags, and two-way .gcloudignore isolation", () => {
    const pkg = JSON.parse(readFileSync(join(MARKETING_ROOT, "package.json"), "utf8")) as Record<
      string,
      unknown
    >;
    for (const forbidden of [
      "dependencies",
      "optionalDependencies",
      "peerDependencies",
      "bundleDependencies",
    ]) {
      expect(forbidden in pkg, `${forbidden} must not be present`).toBe(false);
    }

    const viteConfig = readFileSync(join(MARKETING_ROOT, "vite.config.ts"), "utf8");
    expect(viteConfig).toMatch(/assetsInlineLimit\s*:\s*0\b/);
    expect(viteConfig).toMatch(/sourcemap\s*:\s*false\b/);

    const marketingIgnore = readFileSync(join(MARKETING_ROOT, ".gcloudignore"), "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    expect(marketingIgnore[0]).toBe("*");
    expect(marketingIgnore).toContain("!package.json");
    expect(marketingIgnore).toContain("!server.mjs");
    expect(marketingIgnore).toContain("!dist/");
    expect(marketingIgnore).toContain("!dist/**");
    expect(marketingIgnore).toContain("dist/**/*.map");
    expect(marketingIgnore).toContain("**/*.test.*");
    expect(marketingIgnore).toContain("dist/.*");
    expect(marketingIgnore).toContain("dist/**/.*");
    expect(marketingIgnore).toContain("dist/.*/**");
    expect(marketingIgnore).toContain("dist/**/.*/**");

    const rootIgnore = readFileSync(join(REPO_ROOT, ".gcloudignore"), "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim());
    expect(rootIgnore).toContain("apps/marketing/*");
    expect(rootIgnore).toContain("!apps/marketing/dist");
    expect(rootIgnore).toContain("apps/marketing/dist/**/*.map");
  });
});
