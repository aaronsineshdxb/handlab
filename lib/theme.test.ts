import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ACCENTS,
  ACCENT_INK_THRESHOLD,
  accentInkFor,
  applyAccent,
  applyTheme,
  contrastRatio,
  focusColorFor,
  hexToNumber,
  isValidCustomHex,
  relativeLuminance,
  resolveCustomHex,
  resolveScheme,
  resolveTheme,
  sceneAccentFor,
  sceneThemeFor,
} from "./theme";

describe("resolveTheme", () => {
  it("honours an explicit stored choice over the OS preference", () => {
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("light", true)).toBe("light");
  });

  it("falls back to the OS preference when nothing is stored", () => {
    expect(resolveTheme(null, true)).toBe("dark");
    expect(resolveTheme(null, false)).toBe("light");
  });

  it("ignores garbage stored values", () => {
    expect(resolveTheme("midnight", true)).toBe("dark");
    expect(resolveTheme("", false)).toBe("light");
  });
});

describe("resolveScheme", () => {
  it("honours stored presets and custom", () => {
    expect(resolveScheme("violet")).toBe("violet");
    expect(resolveScheme("custom")).toBe("custom");
  });

  it("falls back to blue on garbage", () => {
    expect(resolveScheme(null)).toBe("blue");
    expect(resolveScheme("midnight")).toBe("blue");
    expect(resolveScheme("")).toBe("blue");
  });
});

describe("custom hex", () => {
  it("validates #rrggbb only", () => {
    expect(isValidCustomHex("#016A71")).toBe(true);
    expect(isValidCustomHex("#GGGGGG")).toBe(false);
    expect(isValidCustomHex("red")).toBe(false);
    expect(isValidCustomHex(null)).toBe(false);
  });

  it("resolves stored custom hex or null", () => {
    expect(resolveCustomHex("#ff0000")).toBe("#ff0000");
    expect(resolveCustomHex("garbage")).toBeNull();
    expect(resolveCustomHex(null)).toBeNull();
  });

  it("converts hex to numbers for the scene", () => {
    expect(hexToNumber("#016A71")).toBe(0x016a71);
    expect(hexToNumber("nope")).toBeNull();
  });

  it("picks readable ink by WCAG 2.2 luminance crossover (0.1791)", () => {
    expect(ACCENT_INK_THRESHOLD).toBe(0.1791);
    expect(accentInkFor("#016A71")).toBe("#FFFFFF");
    expect(accentInkFor("#FFE27A")).toBe("#000000");
    expect(accentInkFor("#a0a0a0")).toBe("#000000");
    expect(accentInkFor("#00a896")).toBe("#000000");
    // Boundary pair straddling 0.1791 luminance crossover
    expect(relativeLuminance("#757575")).toBeLessThanOrEqual(0.1791);
    expect(accentInkFor("#757575")).toBe("#FFFFFF");
    expect(relativeLuminance("#767676")).toBeGreaterThan(0.1791);
    expect(accentInkFor("#767676")).toBe("#000000");
  });

  it("uses WCAG 2.2 0.04045 sRGB linearization cutoff", () => {
    // #0a0a0a has channel 10/255 ≈ 0.039216 (linear branch)
    expect(relativeLuminance("#0a0a0a")).toBeCloseTo(10 / 255 / 12.92, 10);
    // #0b0b0b has channel 11/255 ≈ 0.043137 (gamma branch)
    expect(relativeLuminance("#0b0b0b")).toBeCloseTo(
      Math.pow((11 / 255 + 0.055) / 1.055, 2.4),
      10,
    );
    const themeSrc = readFileSync(resolve(__dirname, "theme.ts"), "utf8");
    expect(themeSrc).toContain("0.04045");
    expect(themeSrc).not.toContain("0.03928");
  });

  it("guarantees at least 4.58:1 contrast for custom accent ink across sRGB", () => {
    const samples = [
      "#000000",
      "#ffffff",
      "#a0a0a0",
      "#00a896",
      "#757575",
      "#767676",
      "#2563eb",
      "#60a5fa",
      "#ff8800",
      "#00ff00",
      "#ff00ff",
      "#008080",
    ];
    for (const hex of samples) {
      expect(contrastRatio(hex, accentInkFor(hex))).toBeGreaterThanOrEqual(
        4.58,
      );
    }
  });
});

describe("surface-aware --color-focus", () => {
  it("falls back to theme ink when custom accent has <3:1 contrast against surface", () => {
    expect(focusColorFor("#fefefd", "light")).toBe("#27251E");
    expect(focusColorFor("#1b1a17", "dark")).toBe("#ECEBE6");
    // Same colors have high contrast on the opposite theme surface
    expect(focusColorFor("#fefefd", "dark")).toBe("#fefefd");
    expect(focusColorFor("#1b1a17", "light")).toBe("#1b1a17");
    // Standard high-contrast custom accents are preserved
    expect(focusColorFor("#2563eb", "light")).toBe("#2563eb");
    expect(focusColorFor("#60a5fa", "dark")).toBe("#60a5fa");
  });

  it("updates --color-focus in applyAccent and recalculates on applyTheme", () => {
    const props = new Map<string, string>();
    const dataset: Record<string, string> = { theme: "light", accent: "blue" };
    const storage = new Map<string, string>();
    const prevDoc = globalThis.document;
    const prevStorage = globalThis.localStorage;

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        documentElement: {
          dataset,
          style: {
            setProperty: (k: string, v: string) => props.set(k, v),
            getPropertyValue: (k: string) => props.get(k) ?? "",
            removeProperty: (k: string) => props.delete(k),
          },
        },
      },
    });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
      },
    });

    try {
      applyAccent("custom", "#fefefd");
      expect(props.get("--color-accent")).toBe("#fefefd");
      expect(props.get("--color-focus")).toBe("#27251E");
      expect(props.get("--color-accent-ink")).toBe("#000000");

      // Switching to dark mode immediately updates --color-focus to #fefefd (>16:1 on #1B1A17)
      applyTheme("dark");
      expect(props.get("--color-focus")).toBe("#fefefd");

      // Selecting #1b1a17 in dark mode falls back to #ECEBE6
      applyAccent("custom", "#1b1a17");
      expect(props.get("--color-focus")).toBe("#ECEBE6");
      expect(props.get("--color-accent-ink")).toBe("#FFFFFF");

      // Switching back to light mode immediately updates --color-focus to #1b1a17
      applyTheme("light");
      expect(props.get("--color-focus")).toBe("#1b1a17");
    } finally {
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: prevDoc,
      });
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
    }
  });

  it("keeps app/layout.tsx THEME_INIT in sync with accentInkFor and focusColorFor", () => {
    const layoutSrc = readFileSync(
      resolve(__dirname, "../app/layout.tsx"),
      "utf8",
    );
    const match = layoutSrc.match(/const THEME_INIT = `([\s\S]*?)`;/);
    expect(match).not.toBeNull();
    const initScript = match![1];
    expect(initScript).toContain("0.04045");
    expect(initScript).toContain("0.1791");
    expect(initScript).not.toContain("0.03928");

    const runInit = new Function(
      "localStorage",
      "window",
      "document",
      initScript,
    );
    const hexes = [
      "#a0a0a0",
      "#00a896",
      "#757575",
      "#767676",
      "#fefefd",
      "#1b1a17",
      "#2563eb",
    ];

    for (const theme of ["light", "dark"] as const) {
      for (const hex of hexes) {
        const props = new Map<string, string>();
        const dataset: Record<string, string> = {};
        const store = new Map<string, string>([
          ["handlab-theme", theme],
          ["handlab-scheme", "custom"],
          ["handlab-accent-custom", hex],
        ]);
        runInit(
          { getItem: (k: string) => store.get(k) ?? null },
          { matchMedia: () => ({ matches: false }) },
          {
            documentElement: {
              dataset,
              style: { setProperty: (k: string, v: string) => props.set(k, v) },
            },
          },
        );
        expect(props.get("--color-accent-ink")).toBe(accentInkFor(hex));
        expect(props.get("--color-focus")).toBe(focusColorFor(hex, theme));
      }
    }
  });
});

describe("scene accents", () => {
  it("maps every preset to a distinct scene hex per mode", () => {
    for (const [id, preset] of Object.entries(ACCENTS)) {
      expect(sceneAccentFor("light", id as keyof typeof ACCENTS, null)).toBe(
        preset.light.scene,
      );
      expect(sceneAccentFor("dark", id as keyof typeof ACCENTS, null)).toBe(
        preset.dark.scene,
      );
    }
  });

  it("uses the custom hex verbatim for the scene", () => {
    expect(sceneAccentFor("light", "custom", "#ff0000")).toBe(0xff0000);
    expect(sceneAccentFor("dark", "custom", "#00ff00")).toBe(0x00ff00);
  });

  it("keeps canvas chrome but swaps cursor + rim per scheme", () => {
    const teal = sceneThemeFor("light", "teal", null);
    const violet = sceneThemeFor("light", "violet", null);
    expect(violet.bg).toBe(teal.bg);
    expect(violet.gridMain).toBe(teal.gridMain);
    expect(violet.cursor).toBe(ACCENTS.violet.light.scene);
    expect(violet.rim).toBe(ACCENTS.violet.light.scene);
  });

  it("uses warm cream/stone palette for light scene chrome", () => {
    const light = sceneThemeFor("light", "teal", null);
    expect(light.bg).toBe(0xfcfcf9);
    expect(light.gridCenter).toBe(0xd6d3cb);
    expect(light.gridMain).toBe(0xe8e5de);
  });
});
