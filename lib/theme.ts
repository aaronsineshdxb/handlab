/* Shared light/dark + accent-scheme contract. `data-theme` (light/dark)
 * and `data-accent` (colour scheme) on <html> are the single source of
 * truth; CSS tokens key off them and the 3D engines subscribe to them.
 * Stored choices win, else the OS preference / standard-blue default. */

export type ThemeName = "light" | "dark";

export const THEME_KEY = "handlab-theme";
export const SCHEME_KEY = "handlab-scheme";
export const CUSTOM_ACCENT_KEY = "handlab-accent-custom";

export type AccentName =
  "teal" | "violet" | "forest" | "amber" | "rose" | "blue" | "custom";

export interface AccentPreset {
  id: Exclude<AccentName, "custom">;
  label: string;
  /** swatch dot shown in the picker (works on both modes) */
  swatch: string;
  light: { accent: string; accent2: string; scene: number };
  dark: { accent: string; accent2: string; scene: number };
}

/** Preset colour schemes. Light values target ≥4.5:1 on cream, dark values
 *  target ≥4.5:1 on near-black; `scene` is the matching Three.js cursor/rim
 *  hex so the 3D chrome follows the CSS accent. */
export const ACCENTS: Record<Exclude<AccentName, "custom">, AccentPreset> = {
  teal: {
    id: "teal",
    label: "teal",
    swatch: "#016A71",
    light: {
      accent: "oklch(45% 0.075 202)",
      accent2: "oklch(62% 0.1 198)",
      scene: 0x016a71,
    },
    dark: {
      accent: "oklch(72% 0.09 205)",
      accent2: "oklch(76% 0.1 198)",
      scene: 0x34b4c4,
    },
  },
  violet: {
    id: "violet",
    label: "violet",
    swatch: "#6D4DE0",
    light: {
      accent: "oklch(48% 0.14 285)",
      accent2: "oklch(62% 0.15 285)",
      scene: 0x6d4de0,
    },
    dark: {
      accent: "oklch(75% 0.12 285)",
      accent2: "oklch(79% 0.11 285)",
      scene: 0xa48fff,
    },
  },
  forest: {
    id: "forest",
    label: "forest",
    swatch: "#2E7D46",
    light: {
      accent: "oklch(48% 0.11 155)",
      accent2: "oklch(60% 0.13 155)",
      scene: 0x2e7d46,
    },
    dark: {
      accent: "oklch(75% 0.14 155)",
      accent2: "oklch(79% 0.13 155)",
      scene: 0x3ddc84,
    },
  },
  amber: {
    id: "amber",
    label: "amber",
    swatch: "#9A5B00",
    light: {
      accent: "oklch(48% 0.12 75)",
      accent2: "oklch(62% 0.13 75)",
      scene: 0x9a5b00,
    },
    dark: {
      accent: "oklch(76% 0.12 75)",
      accent2: "oklch(80% 0.11 75)",
      scene: 0xe8a33d,
    },
  },
  rose: {
    id: "rose",
    label: "rose",
    swatch: "#A23544",
    light: {
      accent: "oklch(48% 0.13 20)",
      accent2: "oklch(60% 0.14 20)",
      scene: 0xa23544,
    },
    dark: {
      accent: "oklch(70% 0.13 20)",
      accent2: "oklch(75% 0.12 20)",
      scene: 0xe86a7a,
    },
  },
  blue: {
    id: "blue",
    label: "blue",
    swatch: "#2563eb",
    light: {
      accent: "oklch(54.6% 0.215 263)",
      accent2: "oklch(62% 0.2 258)",
      scene: 0x2563eb,
    },
    dark: {
      accent: "oklch(70.9% 0.165 254.6)",
      accent2: "oklch(78.9% 0.14 255)",
      scene: 0x60a5fa,
    },
  },
};

export const ACCENT_IDS = Object.keys(ACCENTS) as (keyof typeof ACCENTS)[];

/** Returns the active theme's swatch hex for an accent preset so dots match the UI accent. */
export function accentSwatchFor(
  id: Exclude<AccentName, "custom">,
  theme: ThemeName,
): string {
  return `#${ACCENTS[id][theme].scene.toString(16).padStart(6, "0")}`;
}

export const DEFAULT_SCHEME: AccentName = "blue";
export const DEFAULT_CUSTOM_HEX = "#2563eb";

export function resolveTheme(
  stored: string | null,
  prefersDark: boolean,
): ThemeName {
  if (stored === "dark" || stored === "light") return stored;
  return prefersDark ? "dark" : "light";
}

// NOTE: the scheme allow-list is triplicated — here, the `ok` array in
// THEME_INIT (app/layout.tsx, cannot import TS), and the keys of ACCENTS
// plus tokens.css blocks. Adding a preset must touch all four.
export function isAccentName(v: string | null): v is AccentName {
  return (
    v === "teal" ||
    v === "violet" ||
    v === "forest" ||
    v === "amber" ||
    v === "rose" ||
    v === "blue" ||
    v === "custom"
  );
}

export function resolveScheme(stored: string | null): AccentName {
  return isAccentName(stored) ? stored : DEFAULT_SCHEME;
}

export function isValidCustomHex(v: string | null): v is string {
  return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
}

export function resolveCustomHex(stored: string | null): string | null {
  return isValidCustomHex(stored) ? stored : null;
}

export function currentTheme(): ThemeName {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function currentScheme(): AccentName {
  if (typeof document === "undefined") return DEFAULT_SCHEME;
  const v = document.documentElement.dataset.accent ?? null;
  if (isAccentName(v)) return v;
  try {
    return resolveScheme(localStorage.getItem(SCHEME_KEY));
  } catch {
    return DEFAULT_SCHEME;
  }
}

export function currentCustomHex(): string | null {
  if (typeof document === "undefined") return null;
  const inline = document.documentElement.style
    .getPropertyValue("--color-accent")
    .trim();
  if (isValidCustomHex(inline)) return inline;
  try {
    return resolveCustomHex(localStorage.getItem(CUSTOM_ACCENT_KEY));
  } catch {
    return null;
  }
}

export function hexToNumber(hex: string): number | null {
  if (!isValidCustomHex(hex)) return null;
  return parseInt(hex.slice(1), 16);
}

/** Three.js cursor/rim hex for the effective scheme. Placed-object colors
 *  are user data and never flow through here. */
export function sceneAccentFor(
  theme: ThemeName,
  scheme: AccentName,
  customHex: string | null,
): number {
  if (scheme === "custom" && isValidCustomHex(customHex)) {
    return hexToNumber(customHex) ?? ACCENTS.blue[theme].scene;
  }
  if (scheme === "custom") return ACCENTS.blue[theme].scene;
  return ACCENTS[scheme][theme].scene;
}

/** Luminance threshold for picking readable text on an accent fill.
 *  Equal-contrast crossover between #000000 and #FFFFFF (≥4.58:1 for all sRGB).
 *  Keep in sync with the duplicated inline logic in THEME_INIT
 *  (app/layout.tsx) — the blocking script cannot import this module. */
export const ACCENT_INK_THRESHOLD = 0.1791;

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

/** WCAG 2.2 relative luminance for a #rrggbb hex color, or null if invalid. */
export function relativeLuminance(hex: string): number | null {
  const n = hexToNumber(hex);
  if (n == null) return null;
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const lin = (c: number) =>
    c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG 2.2 contrast ratio between two #rrggbb hex colors, or 1 if either is invalid. */
export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  if (lumA == null || lumB == null) return 1;
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Readable text on top of an accent fill. Picks pure black vs pure white by
 *  relative luminance of the accent hex so every sRGB color meets ≥4.58:1. */
export function accentInkFor(hex: string): string {
  const lum = relativeLuminance(hex);
  if (lum == null) return "#FFFFFF";
  return lum > ACCENT_INK_THRESHOLD ? "#000000" : "#FFFFFF";
}

/** Surface-aware focus color for a custom accent hex. Keeps the custom hex when
 *  it achieves ≥3:1 contrast against the active theme surface, otherwise falls
 *  back to the theme's high-contrast ink token. */
export function focusColorFor(hex: string, theme: ThemeName): string {
  if (!isValidCustomHex(hex)) return THEME_INK_HEX[theme];
  return contrastRatio(hex, THEME_SURFACE_HEX[theme]) >= FOCUS_MIN_CONTRAST
    ? hex
    : THEME_INK_HEX[theme];
}

/** Persist + paint a scheme. Presets clear the custom inline overrides so
 *  `tokens.css` owns the tokens again; `custom` sets them inline so any hex
 *  works in both modes. */
export function applyAccent(scheme: AccentName, customHex?: string): void {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  const next = resolveScheme(scheme);
  let custom: string | null = null;
  if (next === "custom") {
    custom = isValidCustomHex(customHex ?? null)
      ? (customHex as string)
      : (currentCustomHex() ?? DEFAULT_CUSTOM_HEX);
  }
  el.dataset.accent = next;
  if (next === "custom" && custom) {
    el.style.setProperty("--color-accent", custom);
    el.style.setProperty(
      "--color-focus",
      focusColorFor(custom, currentTheme()),
    );
    el.style.setProperty(
      "--color-accent-2",
      `color-mix(in oklch, ${custom} 72%, white)`,
    );
    const n = hexToNumber(custom);
    if (n != null) {
      const r = (n >> 16) & 255;
      const g = (n >> 8) & 255;
      const b = n & 255;
      el.style.setProperty(
        "--color-accent-subtle",
        `rgba(${r}, ${g}, ${b}, 0.14)`,
      );
    }
    el.style.setProperty("--color-accent-ink", accentInkFor(custom));
  } else {
    el.style.removeProperty("--color-accent");
    el.style.removeProperty("--color-focus");
    el.style.removeProperty("--color-accent-2");
    el.style.removeProperty("--color-accent-subtle");
    el.style.removeProperty("--color-accent-ink");
  }
  try {
    localStorage.setItem(SCHEME_KEY, next);
    if (next === "custom" && custom)
      localStorage.setItem(CUSTOM_ACCENT_KEY, custom);
  } catch {
    /* private mode: scheme still applies for this session */
  }
}

export function applyTheme(theme: ThemeName): void {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  el.dataset.theme = theme;
  if (currentScheme() === "custom") {
    const custom = currentCustomHex() ?? DEFAULT_CUSTOM_HEX;
    el.style.setProperty("--color-focus", focusColorFor(custom, theme));
  }
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* private mode */
  }
}

function appearanceKey(): string {
  return `${currentTheme()}|${currentScheme()}|${currentCustomHex() ?? ""}`;
}

function observeAppearance(cb: () => void): () => void {
  const el = document.documentElement;
  let last = appearanceKey();
  const mo = new MutationObserver(() => {
    const next = appearanceKey();
    if (next !== last) {
      last = next;
      cb();
    }
  });
  mo.observe(el, {
    attributes: true,
    attributeFilter: ["data-theme", "data-accent", "style"],
  });
  return () => mo.disconnect();
}

/** Fires on theme AND scheme flips (scheme lives in data-accent/style, so
 *  engines re-skin without a second subscription). */
export function onThemeChange(cb: (t: ThemeName) => void): () => void {
  return observeAppearance(() => cb(currentTheme()));
}

export function onAppearanceChange(
  cb: (t: ThemeName, s: AccentName) => void,
): () => void {
  return observeAppearance(() => cb(currentTheme(), currentScheme()));
}

export interface SceneTheme {
  bg: number;
  gridCenter: number;
  gridMain: number;
  bounds: number;
  cursor: number;
  hemiSky: number;
  hemiGround: number;
  rim: number;
  rimIntensity: number;
  floorOpacity: number;
}

/** Full scene chrome for a theme+scheme pair. Base canvas/grid/lights
 *  come from the mode; cursor + rim follow the accent scheme. */
export function sceneThemeFor(
  theme: ThemeName,
  scheme: AccentName,
  customHex: string | null,
): SceneTheme {
  const base = SCENE_THEMES[theme];
  const accent = sceneAccentFor(theme, scheme, customHex);
  return { ...base, cursor: accent, rim: accent };
}

export function sceneThemeNow(): SceneTheme {
  return sceneThemeFor(currentTheme(), currentScheme(), currentCustomHex());
}

/** Scene chrome per theme. Placed-object colors are user data and never
 *  touched here — only background, grid, lights, and the cursor. */
export const SCENE_THEMES: Record<ThemeName, SceneTheme> = {
  light: {
    bg: 0xfcfcf9,
    gridCenter: 0xd6d3cb,
    gridMain: 0xe8e5de,
    bounds: 0xe2dfd7,
    cursor: 0x016a71,
    hemiSky: 0xffffff,
    hemiGround: 0xece9e1,
    rim: 0x016a71,
    rimIntensity: 0.7,
    floorOpacity: 0.18,
  },
  dark: {
    bg: 0x11100e,
    gridCenter: 0x4a4438,
    gridMain: 0x2a2721,
    bounds: 0x3a352b,
    cursor: 0x34b4c4,
    hemiSky: 0x9a9384,
    hemiGround: 0x1b1a17,
    rim: 0x34b4c4,
    rimIntensity: 0.5,
    floorOpacity: 0.6,
  },
};
