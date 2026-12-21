import { useCallback, useEffect, useState } from "react";

/**
 * App-wide appearance (Settings → Appearance). Stored per device, applied as
 * `<html data-theme="classic|dark|cute">`. index.html runs the same resolution inline before the
 * app loads so the first paint already uses the right theme. Keep the two in sync.
 */
export type ThemePreference = "auto" | "classic" | "dark" | "cute";
export type ResolvedTheme = "classic" | "dark" | "cute";

export const THEME_STORAGE_KEY = "ff_theme";
export const DEFAULT_THEME_PREFERENCE: ThemePreference = "classic";

export const THEME_OPTIONS: readonly {
  value: ThemePreference;
  label: string;
  description: string;
}[] = [
  { value: "auto", label: "Automatic", description: "Matches your device's light or dark mode" },
  { value: "classic", label: "Classic", description: "Light broadcast look" },
  { value: "dark", label: "Dark", description: "Easy on the eyes at night" },
  { value: "cute", label: "Cute", description: "Soft mint and lavender" },
];

/** Browser/status bar color per theme (`<meta name="theme-color">`): the page canvas, which the
 * translucent top bar sits on. */
export const THEME_META_COLORS: Record<ResolvedTheme, string> = {
  classic: "#edeff2",
  dark: "#0f1115",
  cute: "#f4fbf8",
};

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "auto" || value === "classic" || value === "dark" || value === "cute";
}

export function resolveTheme(pref: ThemePreference, prefersDark: boolean): ResolvedTheme {
  if (pref === "auto") return prefersDark ? "dark" : "classic";
  return pref;
}

type ThemeStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): ThemeStorage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readThemePreference(
  storage: ThemeStorage | null = defaultStorage(),
): ThemePreference {
  try {
    const raw = storage?.getItem(THEME_STORAGE_KEY);
    return isThemePreference(raw) ? raw : DEFAULT_THEME_PREFERENCE;
  } catch {
    return DEFAULT_THEME_PREFERENCE;
  }
}

export function writeThemePreference(
  pref: ThemePreference,
  storage: ThemeStorage | null = defaultStorage(),
): void {
  try {
    storage?.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Private mode / storage full: the choice still applies for this session.
  }
}

function systemPrefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

export function applyTheme(theme: ResolvedTheme, doc: Document | null = defaultDocument()): void {
  if (!doc) return;
  doc.documentElement.setAttribute("data-theme", theme);
  const meta = doc.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_META_COLORS[theme]);
}

function defaultDocument(): Document | null {
  return typeof document !== "undefined" ? document : null;
}

/** Holds the saved preference, applies it, and follows the device while on Automatic. */
export function useThemePreference(): [ThemePreference, (pref: ThemePreference) => void] {
  const [pref, setPref] = useState<ThemePreference>(() => readThemePreference());

  useEffect(() => {
    applyTheme(resolveTheme(pref, systemPrefersDark()));
    if (pref !== "auto" || typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme(resolveTheme("auto", query.matches));
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [pref]);

  const update = useCallback((next: ThemePreference) => {
    writeThemePreference(next);
    setPref(next);
  }, []);

  return [pref, update];
}
