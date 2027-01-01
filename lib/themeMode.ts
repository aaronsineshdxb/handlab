/* Lightweight light/dark mode contract shared by ThemeToggle and lib/theme.ts.
 * Kept separate from ACCENTS / SCENE_THEMES so routes like /teacher can toggle
 * dark mode without pulling 3D scene chrome and accent presets into their eager
 * JS bundle. */

export type ThemeName = "light" | "dark";

export const THEME_KEY = "handlab-theme";
export const SCHEME_KEY = "handlab-scheme";
export const CUSTOM_ACCENT_KEY = "handlab-accent-custom";
export const DEFAULT_CUSTOM_HEX = "#2563eb";

/** Minimum contrast ratio for non-text focus indicators (WCAG 2.2 SC 1.4.11). */
export const FOCUS_MIN_CONTRAST = 3;

const THEME_SURFACE_HEX: Record<ThemeName, string> = {
  light: "#FEFEFD",
  dark: "#1B1A17",
};

const THEME_INK_HEX: Record<ThemeName, string> = {
  light: "#27251E",
  dark: "#ECEBE6",
};

export function isValidCustomHex(v: string | null): v is string {
  return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
}

function srgbLuminance(hex: string): number | null {
  if (!isValidCustomHex(hex)) return null;
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) =>
    c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return (
    0.2126 * lin(((n >> 16) & 255) / 255) +
    0.7152 * lin(((n >> 8) & 255) / 255) +
    0.0722 * lin((n & 255) / 255)
  );
}

function focusFallbackFor(hex: string, theme: ThemeName): string {
  const lumA = srgbLuminance(hex);
  const lumB = srgbLuminance(THEME_SURFACE_HEX[theme]);
  if (lumA == null || lumB == null) return THEME_INK_HEX[theme];
  const ratio = (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
  return ratio >= FOCUS_MIN_CONTRAST ? hex : THEME_INK_HEX[theme];
}

export function currentTheme(): ThemeName {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function currentCustomHex(): string | null {
  if (typeof document === "undefined") return null;
  const inline = document.documentElement.style
    .getPropertyValue("--color-accent")
    .trim();
  if (isValidCustomHex(inline)) return inline;
  try {
    const stored = localStorage.getItem(CUSTOM_ACCENT_KEY);
    return isValidCustomHex(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function applyTheme(theme: ThemeName): void {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  el.dataset.theme = theme;
  let isCustom = el.dataset.accent === "custom";
  if (!isCustom && !el.dataset.accent) {
    try {
      isCustom = localStorage.getItem(SCHEME_KEY) === "custom";
    } catch {
      /* private mode */
    }
  }
  if (isCustom) {
    const custom = currentCustomHex() ?? DEFAULT_CUSTOM_HEX;
    el.style.setProperty("--color-focus", focusFallbackFor(custom, theme));
  }
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* private mode */
  }
}

export function observeThemeMode(cb: (t: ThemeName) => void): () => void {
  const el = document.documentElement;
  let last = currentTheme();
  const mo = new MutationObserver(() => {
    const next = currentTheme();
    if (next !== last) {
      last = next;
      cb(next);
    }
  });
  mo.observe(el, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => mo.disconnect();
}
