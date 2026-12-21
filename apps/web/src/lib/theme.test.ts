import { describe, expect, it } from "vitest";
import {
  applyTheme,
  DEFAULT_THEME_PREFERENCE,
  isThemePreference,
  readThemePreference,
  resolveTheme,
  THEME_META_COLORS,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  writeThemePreference,
} from "./theme.js";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    data,
  };
}

describe("resolveTheme", () => {
  it("follows the device only on Automatic", () => {
    expect(resolveTheme("auto", true)).toBe("dark");
    expect(resolveTheme("auto", false)).toBe("classic");
    for (const fixed of ["classic", "dark", "cute"] as const) {
      expect(resolveTheme(fixed, true)).toBe(fixed);
      expect(resolveTheme(fixed, false)).toBe(fixed);
    }
  });
});

describe("theme storage", () => {
  it("defaults to Classic when nothing (or junk) is stored", () => {
    expect(DEFAULT_THEME_PREFERENCE).toBe("classic");
    expect(readThemePreference(memoryStorage())).toBe("classic");
    expect(readThemePreference(memoryStorage({ [THEME_STORAGE_KEY]: "neon" }))).toBe("classic");
    expect(readThemePreference(null)).toBe("classic");
  });

  it("round-trips every option under ff_theme", () => {
    const storage = memoryStorage();
    for (const opt of THEME_OPTIONS) {
      writeThemePreference(opt.value, storage);
      expect(storage.data.get("ff_theme")).toBe(opt.value);
      expect(readThemePreference(storage)).toBe(opt.value);
    }
  });

  it("survives storage that throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readThemePreference(broken)).toBe("classic");
    expect(() => writeThemePreference("dark", broken)).not.toThrow();
  });

  it("validates preferences", () => {
    expect(THEME_OPTIONS.map((o) => o.value)).toEqual(["auto", "classic", "dark", "cute"]);
    expect(isThemePreference("cute")).toBe(true);
    expect(isThemePreference("light")).toBe(false);
    expect(isThemePreference(null)).toBe(false);
  });
});

describe("applyTheme", () => {
  it("sets data-theme on <html> and the theme-color meta", () => {
    const attrs: Record<string, string> = {};
    const meta: Record<string, string> = {};
    const doc = {
      documentElement: {
        setAttribute: (k: string, v: string) => {
          attrs[k] = v;
        },
      },
      querySelector: () => ({
        setAttribute: (k: string, v: string) => {
          meta[k] = v;
        },
      }),
    } as unknown as Document;
    applyTheme("cute", doc);
    expect(attrs["data-theme"]).toBe("cute");
    expect(meta.content).toBe(THEME_META_COLORS.cute);
    applyTheme("dark", doc);
    expect(attrs["data-theme"]).toBe("dark");
    expect(meta.content).toBe("#0f1115");
  });
});
