import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

type Rgb = [number, number, number];

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

function parseColor(value: string): Rgb {
  const trimmed = value.trim();
  const hexMatch = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    const hex = hexMatch[1];
    return [
      parseInt(hex.slice(0, 2), 16) / 255,
      parseInt(hex.slice(2, 4), 16) / 255,
      parseInt(hex.slice(4, 6), 16) / 255,
    ];
  }

  const oklchMatch = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(
    trimmed,
  );
  if (oklchMatch) {
    const L = Number(oklchMatch[1]) / 100;
    const C = Number(oklchMatch[2]);
    const h = (Number(oklchMatch[3]) * Math.PI) / 180;
    const a = C * Math.cos(h);
    const b = C * Math.sin(h);
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.291485548 * b;
    const l = l_ ** 3;
    const m = m_ ** 3;
    const s = s_ ** 3;
    const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
    return [linearToSrgb(r), linearToSrgb(g), linearToSrgb(bLin)];
  }

  throw new Error(`Unsupported color value: ${value}`);
}

function relativeLuminance([r, g, b]: Rgb): number {
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function contrastRatioRgb(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function contrastRatio(a: string, b: string): number {
  return contrastRatioRgb(parseColor(a), parseColor(b));
}

function parseRgba(value: string): { rgb: Rgb; alpha: number } {
  const match =
    /^rgba\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)$/i.exec(
      value.trim(),
    );
  if (!match) {
    throw new Error(`Unsupported rgba value: ${value}`);
  }
  return {
    rgb: [
      Number(match[1]) / 255,
      Number(match[2]) / 255,
      Number(match[3]) / 255,
    ],
    alpha: Number(match[4]),
  };
}

function compositeOver(fg: Rgb, bg: Rgb, alpha: number): Rgb {
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

function extractVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[match[1]] = match[2].trim();
  }
  return vars;
}

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(import.meta.dirname, "..", relPath), "utf8");
}

describe("semantic high-contrast control tokens (WCAG 2.2 SC 1.4.11)", () => {
  const tokensCss = readRepoFile("tokens.css");
  const supportsIdx = tokensCss.indexOf("@supports (color: oklch(0% 0 0))");
  const hexSection = tokensCss.slice(0, supportsIdx);
  const oklchSection = tokensCss.slice(supportsIdx);

  const hexLightBlock = /:root\s*\{([\s\S]*?)\}/.exec(hexSection)?.[1] ?? "";
  const hexDarkBlock =
    /\[data-theme="dark"\]\s*\{([\s\S]*?)\}/.exec(hexSection)?.[1] ?? "";
  const oklchLightBlock =
    /:root\s*\{([\s\S]*?)\}/.exec(oklchSection)?.[1] ?? "";
  const oklchDarkBlock =
    /\[data-theme="dark"\]\s*\{([\s\S]*?)\}/.exec(oklchSection)?.[1] ?? "";

  const palettes = [
    { name: "light (hex fallback)", vars: extractVars(hexLightBlock) },
    { name: "dark (hex fallback)", vars: extractVars(hexDarkBlock) },
    { name: "light (OKLCH)", vars: extractVars(oklchLightBlock) },
    { name: "dark (OKLCH)", vars: extractVars(oklchDarkBlock) },
  ];

  for (const { name, vars } of palettes) {
    it(`meets >= 3:1 non-text contrast in ${name}`, () => {
      const paper2 = vars["--color-paper-2"];
      const paper3 = vars["--color-paper-3"];
      const border = vars["--color-control-border"];
      const track = vars["--color-control-track"];
      const active = vars["--color-control-active"];

      expect(border).toBeTruthy();
      expect(track).toBeTruthy();
      expect(active).toBeTruthy();

      expect(contrastRatio(border, paper2)).toBeGreaterThanOrEqual(3.5);
      expect(contrastRatio(border, paper3)).toBeGreaterThanOrEqual(3.1);

      expect(contrastRatio(track, paper2)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(track, paper3)).toBeGreaterThanOrEqual(3.0);

      expect(contrastRatio(active, paper2)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(active, paper3)).toBeGreaterThanOrEqual(3.0);
    });

    it(`preserves >= 4.5:1 text contrast on inputs, active shapes, and status tokens in ${name}`, () => {
      const ink = vars["--color-ink"];
      const paper2 = vars["--color-paper-2"];
      const paper3 = vars["--color-paper-3"];
      const good = vars["--color-good"];
      const bad = vars["--color-bad"];

      // .numeric-card__input (ink on paper-2)
      expect(contrastRatio(ink, paper2)).toBeGreaterThanOrEqual(4.5);
      // .class-card__input & .teacher-select (ink on paper-3)
      expect(contrastRatio(ink, paper3)).toBeGreaterThanOrEqual(4.5);
      // .sc-shape.on i (paper-3 on ink)
      expect(contrastRatio(paper3, ink)).toBeGreaterThanOrEqual(4.5);
      // .scene-ctrl__btn--danger (--color-bad on --color-paper-2)
      expect(contrastRatio(bad, paper2)).toBeGreaterThanOrEqual(4.5);
      // .quiz-success-toast (--color-good on --color-paper-2)
      expect(contrastRatio(good, paper2)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("meets >= 4.5:1 composited contrast for .quiz-card__feedback--good in light hex fallback and OKLCH", () => {
    const globalsCss = readRepoFile("app/globals.css");
    const feedbackRule =
      /\.quiz-card__feedback--good\s*\{([^}]*)\}/.exec(globalsCss)?.[1] ?? "";
    const rgbaMatch = /background:\s*(rgba\([^)]+\))\s*;/.exec(feedbackRule);
    expect(rgbaMatch).toBeTruthy();

    const lightHexVars = palettes[0].vars;
    const { rgb: tintRgb, alpha } = parseRgba(rgbaMatch![1]);
    const hexPaper3Rgb = parseColor(lightHexVars["--color-paper-3"]);
    const hexGoodRgb = parseColor(lightHexVars["--color-good"]);
    const hexCompositedBg = compositeOver(tintRgb, hexPaper3Rgb, alpha);
    expect(
      contrastRatioRgb(hexGoodRgb, hexCompositedBg),
    ).toBeGreaterThanOrEqual(4.5);

    const lightOklchVars = palettes[2].vars;
    const oklchPaper3Rgb = parseColor(lightOklchVars["--color-paper-3"]);
    const oklchGoodRgb = parseColor(lightOklchVars["--color-good"]);
    const oklchCompositedBg = compositeOver(oklchGoodRgb, oklchPaper3Rgb, 0.14);
    expect(
      contrastRatioRgb(oklchGoodRgb, oklchCompositedBg),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("wires semantic control tokens, status tokens, and forced-colors rules into shared stylesheets", () => {
    const bitsCss = readRepoFile("components/bits/bits.css");
    const showcaseCss = readRepoFile("components/showcase.css");
    const globalsCss = readRepoFile("app/globals.css");
    const teacherCss = readRepoFile("app/teacher/teacher.css");

    expect(bitsCss).toContain("var(--color-control-border)");
    expect(bitsCss).toContain("var(--color-control-track)");
    expect(bitsCss).toContain("var(--color-control-active)");
    expect(bitsCss).toContain("@media (forced-colors: active)");

    expect(showcaseCss).toContain("var(--color-control-border)");
    expect(showcaseCss).toContain("var(--color-control-track)");
    expect(showcaseCss).toContain("@media (forced-colors: active)");
    expect(showcaseCss).toMatch(
      /\.solid-math__close\s*\{[^}]*border:\s*1px\s+solid\s+var\(--color-control-border\)/,
    );
    expect(showcaseCss).toMatch(
      /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*\.solid-math__close[\s\S]*?border-color:\s*ButtonBorder/,
    );
    // Decorative canvas grid and spec-sheet dividers stay on --color-rule
    expect(showcaseCss).toMatch(
      /\.sc-grid-overlay[\s\S]*?linear-gradient\(var\(--color-rule\)/,
    );
    expect(showcaseCss).toMatch(
      /\.solid-math\s+\.sc-card\s*\{[^}]*border-top:\s*1px\s+solid\s+var\(--color-rule\)/,
    );

    expect(globalsCss).toContain("var(--color-control-border)");
    expect(globalsCss).toContain("@media (forced-colors: active)");
    expect(globalsCss).not.toContain("--color-danger");
    expect(globalsCss).toMatch(
      /\.scene-ctrl__btn\s*\{[^}]*border:\s*1px\s+solid\s+var\(--color-control-border\)/,
    );
    expect(globalsCss).toMatch(
      /\.scene-ctrl__obj\s*\{[^}]*border:\s*1px\s+solid\s+var\(--color-control-border\)/,
    );
    expect(globalsCss).toMatch(
      /\.scene-ctrl__btn--danger\s*\{[^}]*color:\s*var\(--color-bad\)/,
    );
    expect(globalsCss).toMatch(
      /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*\.scene-ctrl__btn[\s\S]*?border-color:\s*ButtonBorder/,
    );
    expect(globalsCss).toMatch(
      /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*\.scene-ctrl__obj[\s\S]*?border-color:\s*ButtonBorder/,
    );
    // Decorative quiz card border stays on --color-rule
    expect(globalsCss).toMatch(
      /\.quiz-card,\s*\.numeric-card\s*\{[^}]*border:\s*1px\s+solid\s+var\(--color-rule\)/,
    );

    expect(teacherCss).toMatch(
      /\.teacher-select\s*\{[\s\S]*?var\(--color-control-border\)/,
    );
    expect(teacherCss).toContain("@media (forced-colors: active)");
    // Decorative teacher card and table stay on --color-rule
    expect(teacherCss).toMatch(
      /\.teacher-card\s*\{[\s\S]*?var\(--color-rule\)/,
    );
    expect(teacherCss).toMatch(
      /\.teacher-table th,\s*\.teacher-table td\s*\{[\s\S]*?var\(--color-rule\)/,
    );
  });
});
