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
  const html = renderToStaticMarkup(createElement(App, { appBaseUrl: APP_BASE }));
  const visibleText = stripTagsToVisibleText(html);
  const anchorMatches = [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const anchorsWithText = (text: string) =>
    anchorMatches.filter((m) => stripTagsToVisibleText(m[2] ?? "") === text);

  it("renders semantic landmarks and exactly one h1", () => {
    const h1Matches = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi) ?? [];
    expect(h1Matches).toHaveLength(1);
    expect(stripTagsToVisibleText(h1Matches[0] ?? "")).toBe("Fantasy football for your workouts.");
    expect(html).toMatch(/<header\b/);
    expect(html).toMatch(/<main\b/);
    expect(html).toMatch(/<footer\b/);
  });

  it("drives mobile app download CTAs with beta fallback and keeps Open Web Scoreboard + Log in links", () => {
    const loginAnchors = anchorsWithText("Log in");
    expect(loginAnchors).toHaveLength(1);
    expect(loginAnchors[0]?.[1]).toBe(`${APP_BASE}/`);

    const webScoreboardAnchors = anchorsWithText("Open Web Scoreboard");
    expect(webScoreboardAnchors).toHaveLength(1);
    expect(webScoreboardAnchors[0]?.[1]).toBe(`${APP_BASE}/`);

    expect(visibleText).toContain("Download for iPhone");
    expect(visibleText).toContain("Get it on Android");
    expect(visibleText).not.toMatch(/Start a League/i);

    const configuredHtml = renderToStaticMarkup(
      createElement(App, {
        appBaseUrl: APP_BASE,
        iosAppUrl: "https://apps.apple.com/app/id1234567890",
        androidAppUrl: "https://play.google.com/store/apps/details?id=club.fantasyfitness.app",
      }),
    );
    expect(configuredHtml).toContain('href="https://apps.apple.com/app/id1234567890"');
    expect(configuredHtml).toContain(
      'href="https://play.google.com/store/apps/details?id=club.fantasyfitness.app"',
    );
    expect(configuredHtml).toContain('rel="noopener noreferrer"');
    expect(stripTagsToVisibleText(configuredHtml)).toContain("Download on the App Store");
    expect(stripTagsToVisibleText(configuredHtml)).toContain("Get it on Google Play");
  });

  it("links Privacy and Terms in the footer", () => {
    const footer = html.match(/<footer\b[\s\S]*?<\/footer>/i)?.[0] ?? "";
    expect(footer).toContain(`href="${APP_BASE}/privacy"`);
    expect(footer).toContain(`href="${APP_BASE}/terms"`);
    expect(stripTagsToVisibleText(footer)).toMatch(/Privacy.*Terms/);
  });

  it("has no invite code box or 'free during beta' wording", () => {
    expect(html).not.toContain("invite-code-box");
    expect(html).not.toContain("invite-code-input");
    expect(visibleText).not.toMatch(/invite code/i);
    expect(visibleText).not.toMatch(/free during beta/i);
    expect(visibleText).not.toMatch(/has an invite|have an invite/i);
  });

  it("renders the simple sections: how it works, scoring at a glance, watches, privacy, and 5 FAQs", () => {
    expect(html).toContain('id="how-it-works"');
    expect(html).toContain('id="scoring"');
    expect(html).toContain('id="faq"');

    const steps = [...html.matchAll(/<li\b[^>]*class="step"/gi)];
    expect(steps).toHaveLength(3);

    const chips = [...html.matchAll(/<li\b[^>]*class="category-chip"/gi)];
    expect(chips).toHaveLength(6);
    expect(visibleText).toContain("Ally Flex");

    for (const gear of ["Apple Watch", "Garmin", "Pixel Watch", "WHOOP"]) {
      expect(visibleText).toContain(gear);
    }
    for (const forbidden of ["Fitbit", "Strava", "CSV", "Manual check-in"]) {
      expect(visibleText).not.toMatch(new RegExp(forbidden, "i"));
    }
    expect(visibleText).toContain("Friends see scores, never your raw health data.");

    const faqMatches = [...html.matchAll(/<details\b[^>]*class="faq-item"[^>]*>/gi)];
    expect(faqMatches).toHaveLength(5);
  });

  it("leaves detailed rules and the score calculator out of the landing page", () => {
    expect(html).not.toContain('id="calc-steps"');
    expect(visibleText).not.toMatch(/Score Your Week/i);
    expect(visibleText).not.toMatch(/Weekly Max/i);
    expect(visibleText).not.toMatch(/pts\s*\/\s*day/i);
    expect(visibleText).not.toMatch(/\bpt\s*\/\s*1k\b/i);
    // No scrolling ticker bar.
    expect(html).not.toContain("ticker");
  });

  it("renders a sample matchup card that shows opponent points only", () => {
    expect(visibleText).toContain("Week 3");
    expect(visibleText).toContain("Sample");
    expect(visibleText).toContain("Casey B.");
    expect(visibleText).toContain("169.0");
    expect(visibleText).toContain("168.8");

    const oppCells = [...html.matchAll(/<td\b[^>]*data-side="opponent"[^>]*>([\s\S]*?)<\/td>/gi)];
    expect(oppCells).toHaveLength(6);
    for (const cell of oppCells) {
      expect(stripTagsToVisibleText(cell[1] ?? "")).toMatch(/^\d+\.\d$/);
    }
  });

  it("keeps league size claims accurate", () => {
    expect(visibleText).toContain("4 to 24");
    expect(visibleText).not.toMatch(/\b4[–-]12\b/);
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
          expect(url).toBe("https://app.playscrimmage.com");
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
      ["--ink-secondary", "--bg-surface", "secondary ink on surface"],
      ["--ink-muted", "--bg-surface", "muted ink on surface"],
      ["--ink-on-dark", "--bg-obsidian", "on-dark ink on obsidian"],
      ["--ink-on-dark", "--navy", "white on navy"],
      ["--navy", "--bg-surface", "navy on surface"],
      ["--navy", "--navy-tint", "navy on navy tint"],
      ["--broadcast-red", "--bg-surface", "red on surface"],
      ["--broadcast-red", "--bg-canvas", "red on canvas"],
      ["--flag-gold", "--bg-surface", "gold on surface"],
      ["--flag-gold", "--flag-gold-tint", "gold on gold tint"],
    ];
    for (const [fg, bg, desc] of pairs) {
      expect(
        contrastRatio(getTok(fg), getTok(bg)),
        `WCAG AA failed for ${desc}`,
      ).toBeGreaterThanOrEqual(4.5);
    }

    // Muted ink (#6B7280) must never be paired directly with --bg-canvas.
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = (match[1] ?? "").trim();
      const body = match[2] ?? "";
      if (body.includes("var(--ink-muted)")) {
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
    expect(css).toContain("prefers-reduced-motion");

    // Selector-scoped layout guards.
    expect(findCssRuleBodies(css, /(^|\s)\.section$/).join("\n")).toContain(
      "scroll-margin-top: var(--topbar-height)",
    );
    expect(findCssRuleBodies(css, /^\.tabular$/).join("\n")).toContain(
      "font-variant-numeric: tabular-nums",
    );

    const desktop900 = extractMediaBlock(css, 900);
    expect(findCssRuleBodies(desktop900, /^\.desktop-nav$/).join("\n")).toContain("display: flex");
    expect(findCssRuleBodies(desktop900, /^\.steps$/).join("\n")).toContain(
      "grid-template-columns: repeat(3, 1fr)",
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
    // firebase-admin needs @opentelemetry/api at runtime; only the browser OTel packages are dropped.
    expect(rootIgnore).toContain("node_modules/@opentelemetry/*");
    expect(rootIgnore).toContain("!node_modules/@opentelemetry/api/");
    expect(rootIgnore).not.toContain("node_modules/@google-cloud/");
    expect(rootIgnore).not.toContain("node_modules/firebase-admin/");
  });
});
