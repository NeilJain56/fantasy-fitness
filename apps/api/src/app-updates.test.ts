import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appUpdateResponseBody,
  decideAppUpdate,
  loadOtaManifest,
  type OtaManifest,
  parseOtaVersion,
} from "./app-updates.js";
import { createAppServer } from "./server.js";

const BUNDLE = "web-L1-1800000000-abc1234";
const OLDER = "web-L1-1799999000-0dd0000";
const NEWER = "web-L1-1800000500-feed123";
const manifest: OtaManifest = {
  version: BUNDLE,
  nativeLevel: 1,
  builtAt: 1800000000,
  sha256: "a".repeat(64),
  size: 10,
  zipPath: "/nowhere/bundle.zip",
};
const on = { enabled: true, bundleBaseUrl: "https://app.playscrimmage.com" };

function device(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    platform: "ios",
    app_id: "com.playscrimmage.app",
    version_build: OLDER,
    version_name: "builtin",
    device_id: "ignored",
    ...overrides,
  };
}

describe("parseOtaVersion", () => {
  it("reads the native level and commit time", () => {
    expect(parseOtaVersion(BUNDLE)).toEqual({ nativeLevel: 1, builtAt: 1800000000 });
    expect(parseOtaVersion("web-L2-0-dev")).toEqual({ nativeLevel: 2, builtAt: 0 });
  });

  it.each(["builtin", "1.0.0", "", null, 7, "web-L1-1800000000-XYZ", "web-L-1-a"])(
    "rejects %j",
    (raw) => {
      expect(parseOtaVersion(raw)).toBeNull();
    },
  );
});

describe("decideAppUpdate", () => {
  it("offers a newer bundle with the same native level", () => {
    expect(decideAppUpdate(device(), manifest, on)).toEqual({
      kind: "update",
      version: BUNDLE,
      url: `https://app.playscrimmage.com/api/app-updates/bundles/${BUNDLE}.zip`,
      checksum: "a".repeat(64),
    });
    // Also when the app already runs an older downloaded bundle.
    expect(decideAppUpdate(device({ version_name: OLDER }), manifest, on).kind).toBe("update");
  });

  it("offers nothing while updates are switched off or there is no bundle", () => {
    expect(decideAppUpdate(device(), manifest, { ...on, enabled: false }).kind).toBe("up_to_date");
    expect(decideAppUpdate(device(), null, on).kind).toBe("up_to_date");
  });

  it("never sends a bundle to an app with a different native level", () => {
    const older = device({ version_build: "web-L0-1700000000-abc1234" });
    const newer = device({ version_build: "web-L2-1700000000-abc1234" });
    expect(decideAppUpdate(older, manifest, on)).toEqual({
      kind: "up_to_date",
      reason: "native_level",
    });
    expect(decideAppUpdate(newer, manifest, on)).toEqual({
      kind: "up_to_date",
      reason: "native_level",
    });
  });

  it("never downgrades: not to an app whose built-in or running bundle is as new or newer", () => {
    expect(decideAppUpdate(device({ version_build: NEWER }), manifest, on).kind).toBe("up_to_date");
    expect(decideAppUpdate(device({ version_build: BUNDLE }), manifest, on).kind).toBe(
      "up_to_date",
    );
    expect(decideAppUpdate(device({ version_name: NEWER }), manifest, on).kind).toBe("up_to_date");
    expect(decideAppUpdate(device({ version_name: BUNDLE }), manifest, on)).toEqual({
      kind: "up_to_date",
      reason: "current",
    });
  });

  it("ignores apps it can't place: other app ids, platforms, or builds without a stamp", () => {
    for (const body of [
      device({ app_id: "com.example.other" }),
      device({ platform: "web" }),
      device({ version_build: "1.0.0" }),
      null,
      "nope",
    ]) {
      expect(decideAppUpdate(body, manifest, on).kind).toBe("up_to_date");
    }
  });

  it("answers in the shape the updater plugin reads", () => {
    expect(appUpdateResponseBody({ kind: "up_to_date", reason: "x" })).toEqual({
      kind: "up_to_date",
      error: "no_new_version_available",
      message: "No new version available.",
    });
    expect(
      appUpdateResponseBody({ kind: "update", version: BUNDLE, url: "u", checksum: "c" }),
    ).toEqual({ version: BUNDLE, url: "u", checksum: "c" });
  });
});

describe("over-the-air bundles on disk and over HTTP", () => {
  const dirs: string[] = [];
  const servers: ReturnType<typeof createAppServer>[] = [];

  afterEach(async () => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    await Promise.all(
      servers.splice(0).map((s) => new Promise<void>((done) => s.close(() => done()))),
    );
  });

  function writeBundle(root: string, env: string, version: string, bytes: Buffer): void {
    const dir = join(root, env);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "bundle.zip"), bytes);
    const parsed = parseOtaVersion(version);
    writeFileSync(
      join(dir, "manifest.json"),
      JSON.stringify({
        version,
        nativeLevel: parsed?.nativeLevel,
        builtAt: parsed?.builtAt,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.length,
      }),
    );
  }

  function makeRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "ota-"));
    dirs.push(root);
    return root;
  }

  async function start(root: string, env: NodeJS.ProcessEnv): Promise<string> {
    const server = createAppServer({ appUpdatesRoot: root, env, rateLimits: false });
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it("rejects a manifest that doesn't match its zip", () => {
    const root = makeRoot();
    writeBundle(root, "prod", BUNDLE, Buffer.from("zip-bytes"));
    expect(loadOtaManifest(join(root, "prod"))?.version).toBe(BUNDLE);
    writeFileSync(join(root, "prod", "bundle.zip"), "different length");
    expect(loadOtaManifest(join(root, "prod"))).toBeNull();
    expect(loadOtaManifest(join(root, "missing"))).toBeNull();
    expect(loadOtaManifest(null)).toBeNull();
  });

  it("serves each environment its own bundle, and nothing while switched off", async () => {
    const root = makeRoot();
    const prodBytes = Buffer.from("prod-zip");
    writeBundle(root, "prod", BUNDLE, prodBytes);
    writeBundle(root, "staging", NEWER, Buffer.from("staging-zip"));

    const prod = await start(root, { APP_UPDATES_ENABLED: "true" });
    const answer = await fetch(`${prod}/api/app-updates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(device()),
    }).then((r) => r.json());
    expect(answer).toEqual({
      version: BUNDLE,
      url: `https://app.playscrimmage.com/api/app-updates/bundles/${BUNDLE}.zip`,
      checksum: createHash("sha256").update(prodBytes).digest("hex"),
    });
    const zip = await fetch(`${prod}/api/app-updates/bundles/${BUNDLE}.zip`);
    expect(zip.status).toBe(200);
    expect(zip.headers.get("content-type")).toBe("application/zip");
    expect(Buffer.from(await zip.arrayBuffer())).toEqual(prodBytes);
    expect((await fetch(`${prod}/api/app-updates/bundles/${OLDER}.zip`)).status).toBe(404);

    const staging = await start(root, {
      APP_UPDATES_ENABLED: "true",
      CANONICAL_SITE_DOMAIN: "fantasyfitness.club",
    });
    const stagingAnswer = await fetch(`${staging}/api/app-updates`, {
      method: "POST",
      body: JSON.stringify(device()),
    }).then((r) => r.json());
    expect(stagingAnswer.version).toBe(NEWER);
    expect(stagingAnswer.url).toBe(
      `https://app.fantasyfitness.club/api/app-updates/bundles/${NEWER}.zip`,
    );

    const off = await start(root, {});
    const offAnswer = await fetch(`${off}/api/app-updates`, {
      method: "POST",
      body: JSON.stringify(device()),
    }).then((r) => r.json());
    expect(offAnswer.error).toBe("no_new_version_available");
    expect((await fetch(`${off}/api/app-updates/bundles/${BUNDLE}.zip`)).status).toBe(404);
  });

  it("hands out plain-http bundle links only for a localhost test server", async () => {
    const root = makeRoot();
    writeBundle(root, "prod", BUNDLE, Buffer.from("zip"));
    const local = await start(root, {
      APP_UPDATES_ENABLED: "true",
      APP_UPDATES_BASE_URL: "http://localhost:8787",
    });
    const body = JSON.stringify(device());
    const a = await fetch(`${local}/api/app-updates`, { method: "POST", body }).then((r) =>
      r.json(),
    );
    expect(a.url).toBe(`http://localhost:8787/api/app-updates/bundles/${BUNDLE}.zip`);

    const spoofed = await start(root, {
      APP_UPDATES_ENABLED: "true",
      APP_UPDATES_BASE_URL: "http://evil.example",
    });
    const b = await fetch(`${spoofed}/api/app-updates`, { method: "POST", body }).then((r) =>
      r.json(),
    );
    expect(b.url.startsWith("https://app.playscrimmage.com/")).toBe(true);
  });
});

describe("apps/mobile/ota.json", () => {
  // A web bundle may only reach binaries with the same native plugins. When the app's native
  // dependencies change, raise nativeLevel so older binaries stop getting new web bundles, then
  // record the new hash here.
  it("nativeDependencyHash matches the app's native dependencies", () => {
    const repo = join(import.meta.dirname, "../../..");
    const pkg = JSON.parse(readFileSync(join(repo, "apps/mobile/package.json"), "utf8"));
    const lock = JSON.parse(readFileSync(join(repo, "apps/mobile/package-lock.json"), "utf8"));
    const ota = JSON.parse(readFileSync(join(repo, "apps/mobile/ota.json"), "utf8"));
    const resolved = Object.keys(pkg.dependencies)
      .sort()
      .map((name) => `${name}@${lock.packages[`node_modules/${name}`]?.version}`)
      .join("\n");
    const hash = createHash("sha256").update(resolved).digest("hex").slice(0, 16);
    expect(
      ota.nativeDependencyHash,
      `apps/mobile native dependencies changed. Raise nativeLevel in apps/mobile/ota.json (now ${ota.nativeLevel}) and set nativeDependencyHash to "${hash}".`,
    ).toBe(hash);
    expect(Number.isInteger(ota.nativeLevel) && ota.nativeLevel >= 1).toBe(true);
  });
});
