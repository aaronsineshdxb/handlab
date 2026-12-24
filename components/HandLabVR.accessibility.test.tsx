import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import HandLabVR from "./HandLabVR";

function elementById(markup: string, id: string): string {
  return markup.match(new RegExp(`<[^>]*id="${id}"[^>]*>`))?.[0] ?? "";
}

describe("HandLabVR accessibility", () => {
  const markup = renderToStaticMarkup(<HandLabVR />);

  it("names and describes the focusable VR canvas with a textual fallback", () => {
    const canvas = elementById(markup, "scene");

    expect(canvas).toContain('tabindex="0"');
    expect(canvas).toContain('role="application"');
    expect(canvas).toContain('aria-roledescription="3D workspace"');
    expect(canvas).toContain('aria-label="Interactive 3D hand-lab VR workspace"');
    expect(canvas).toContain('aria-describedby="scene-description"');
    expect(markup).toContain('id="scene-description"');
    expect(markup).toContain("Interactive 3D hand-lab VR scene");
  });

  it("exposes focusable scrollable VR controls hint and scene controller toggle", () => {
    const hint = elementById(markup, "vr-controls-hint");

    expect(hint).toContain('role="region"');
    expect(hint).toContain('tabindex="0"');
    expect(markup).toContain('aria-controls="vr-scene-controller"');
  });

  it("exposes color and stable mode state", () => {
    const well = markup.match(/<input[^>]*type="color"[^>]*>/)?.[0] ?? "";

    expect(well).toContain('aria-label="Shape color"');
    expect(well).toContain('value="#2563eb"');
    expect(markup).toContain("<b>0</b>");
    expect(markup).not.toMatch(/<b aria-live="polite"[^>]*>0<\/b>/);
    expect(markup).toMatch(/Line mode: (On|Off)/);
    const lineBtn = markup.match(/<button[^>]*>[\s\S]*?Line mode: (?:On|Off)[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(lineBtn).toContain('aria-pressed="false"');
    expect(lineBtn).not.toContain("aria-live");
    expect(lineBtn).not.toContain("aria-atomic");
    const gridBtn = markup.match(/<button[^>]*>Grid: (?:On|Off)<\/button>/)?.[0] ?? "";
    expect(gridBtn).toContain('aria-pressed="true"');
    expect(elementById(markup, "toast")).toContain('role="status"');
    expect(elementById(markup, "toast")).toContain('aria-live="polite"');
  });

  it("uses an aside for the VR palette, main-content target, and h3 under DISPLAY", () => {
    expect(markup).toContain('<main id="main-content" tabindex="-1">');
    const toolbar = elementById(markup, "vr-toolbar");
    expect(toolbar.startsWith("<aside")).toBe(true);
    expect(toolbar).toContain('aria-label="VR palette"');
    expect(markup).toContain('<h3 class="accent-title">Color scheme</h3>');
  });
});
