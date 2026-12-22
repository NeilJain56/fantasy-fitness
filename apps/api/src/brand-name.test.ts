import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Guard: the product is called Scrimmage. The old name may survive only in
 * internal identifiers (bundle id, package names, storage keys), which are not
 * written as the capitalized "Fantasy Fitness".
 */
const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const OLD_NAME = ["Fantasy", "Fitness"].join(" ");
const OLD_NAME_UPPER = OLD_NAME.toUpperCase();

const SOURCE_DIRS = ["apps/web/src", "apps/marketing/src", "apps/api/src"];
const EXTRA_FILES = [
  "apps/web/index.html",
  "apps/web/public/manifest.webmanifest",
  "apps/web/public/icon.svg",
  "apps/marketing/index.html",
  "apps/marketing/public/favicon.svg",
  "apps/mobile/capacitor.config.ts",
  "apps/mobile/ios/App/App/Info.plist",
  "apps/mobile/android/app/src/main/res/values/strings.xml",
];
const SOURCE_EXTENSIONS = /\.(ts|tsx|js|mjs|html|css|svg|json)$/;

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if (SOURCE_EXTENSIONS.test(entry) && !/\.test\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe("brand name guard", () => {
  it(`no user-facing source file contains "${OLD_NAME}"`, () => {
    const files = [
      ...SOURCE_DIRS.flatMap((dir) => listSourceFiles(join(REPO_ROOT, dir))),
      ...EXTRA_FILES.map((file) => join(REPO_ROOT, file)),
    ];
    expect(files.length).toBeGreaterThan(20);
    const offenders = files
      .filter((file) => {
        const text = readFileSync(file, "utf8");
        return text.includes(OLD_NAME) || text.includes(OLD_NAME_UPPER);
      })
      .map((file) => relative(REPO_ROOT, file));
    expect(offenders).toEqual([]);
  });
});
