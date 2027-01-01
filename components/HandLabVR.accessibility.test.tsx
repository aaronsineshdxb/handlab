// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lib/vr-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/vr-engine")>();
  class MockVRHandLabEngine {
    dispose = vi.fn();
    enterVR = vi.fn();
    exitVR = vi.fn();
    setShape = vi.fn();
    setColor = vi.fn();
    setLineMode = vi.fn();
    dropLinePointAtCursor = vi.fn();
    finishLine = vi.fn();
    clearLines = vi.fn();
    placeCurrentShape = vi.fn();
    undo = vi.fn();
    clearAll = vi.fn();
    selectObjectByIndex = vi.fn();
    cycleSelection = vi.fn();
    nudgeSelectedOrCursor = vi.fn();
    deleteSelected = vi.fn();
    orbitCameraBy = vi.fn();
    zoomCameraBy = vi.fn();
    resetCameraView = vi.fn();
    saveToStorage = vi.fn();
    loadFromStorage = vi.fn();
    exportScene = vi.fn(() => ({ objects: [], chains: [] }));
    importSceneJson = vi.fn(() => true);
    toggleGrid = vi.fn();
    setShortcutsEnabled = vi.fn();
  }
  return {
    ...actual,
    VRHandLabEngine: MockVRHandLabEngine,
  };
});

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
    expect(canvas).toContain(
      'aria-label="Interactive 3D hand-lab VR workspace"',
    );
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
    const lineBtn =
      markup.match(
        /<button[^>]*>[\s\S]*?Line mode: (?:On|Off)[\s\S]*?<\/button>/,
      )?.[0] ?? "";
    expect(lineBtn).toContain('aria-pressed="false"');
    expect(lineBtn).not.toContain("aria-live");
    expect(lineBtn).not.toContain("aria-atomic");
    const gridBtn =
      markup.match(/<button[^>]*>Grid: (?:On|Off)<\/button>/)?.[0] ?? "";
    expect(gridBtn).toContain('aria-pressed="true"');
    expect(elementById(markup, "toast")).toContain('role="status"');
    expect(elementById(markup, "toast")).toContain('aria-live="polite"');
  });

  it("uses an aside for the VR palette, main-content target, and h3 under DISPLAY", () => {
    expect(markup).toContain('<main id="main-content" tabindex="-1">');
    const toolbar = elementById(markup, "vr-toolbar");
    expect(toolbar.startsWith("<aside")).toBe(true);
    expect(toolbar).toContain('aria-label="VR palette"');
    expect(toolbar).toContain('tabindex="-1"');
    expect(markup).toContain('<h3 class="accent-title">Color scheme</h3>');
  });
});

describe("HandLabVR mobile drawer focus and Escape handling", () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  function mockViewport(width: number): void {
    Object.defineProperty(window, "innerWidth", {
      value: width,
      configurable: true,
    });
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("max-width: 720px") ? width <= 720 : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }

  beforeEach(() => {
    mockViewport(390);
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
  });

  async function mountVr(): Promise<HTMLDivElement> {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<HandLabVR />);
      await Promise.resolve();
    });
    return host;
  }

  it("moves focus into #vr-toolbar and #vr-controls-hint on mobile and restores focus on Escape", async () => {
    mockViewport(720);
    const container = await mountVr();

    const toolsToggle =
      container.querySelector<HTMLButtonElement>(".vr-tools-toggle");
    const hintToggle =
      container.querySelector<HTMLButtonElement>(".vr-hint-toggle");
    const toolbar = container.querySelector<HTMLElement>("#vr-toolbar");
    const hint = container.querySelector<HTMLElement>("#vr-controls-hint");

    expect(toolsToggle).not.toBeNull();
    expect(hintToggle).not.toBeNull();
    expect(toolbar).not.toBeNull();
    expect(hint).not.toBeNull();

    // Open Tools drawer -> focus moves into #vr-toolbar.
    await act(async () => {
      toolsToggle!.click();
      await Promise.resolve();
    });
    expect(toolsToggle!.getAttribute("aria-expanded")).toBe("true");
    expect(toolbar!.classList.contains("is-mobile-hidden")).toBe(false);
    expect(toolbar!.contains(document.activeElement)).toBe(true);

    // Escape closes #vr-toolbar and restores focus to .vr-tools-toggle.
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(toolsToggle!.getAttribute("aria-expanded")).toBe("false");
    expect(toolbar!.classList.contains("is-mobile-hidden")).toBe(true);
    expect(document.activeElement).toBe(toolsToggle);

    // Open VR controls drawer -> focus moves into #vr-controls-hint.
    await act(async () => {
      hintToggle!.click();
      await Promise.resolve();
    });
    expect(hintToggle!.getAttribute("aria-expanded")).toBe("true");
    expect(hint!.classList.contains("is-mobile-hidden")).toBe(false);
    expect(hint!.contains(document.activeElement)).toBe(true);

    // Escape closes #vr-controls-hint and restores focus to .vr-hint-toggle.
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hintToggle!.getAttribute("aria-expanded")).toBe("false");
    expect(hint!.classList.contains("is-mobile-hidden")).toBe(true);
    expect(document.activeElement).toBe(hintToggle);
  });

  it("does not steal focus on initial desktop load or handle Escape for persistent desktop sidebars", async () => {
    mockViewport(1280);
    const container = await mountVr();

    const toolbar = container.querySelector<HTMLElement>("#vr-toolbar");
    const hint = container.querySelector<HTMLElement>("#vr-controls-hint");
    const canvas = container.querySelector<HTMLCanvasElement>("#scene");

    expect(toolbar!.contains(document.activeElement)).toBe(false);
    expect(hint!.contains(document.activeElement)).toBe(false);

    canvas!.focus();
    expect(document.activeElement).toBe(canvas);

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.activeElement).toBe(canvas);
  });

  it("toggles Single-key shortcuts in #vr-controls-hint, persists state, and hides gated keys when off", async () => {
    localStorage.clear();
    mockViewport(1280);
    const container = await mountVr();

    const hint = container.querySelector<HTMLElement>("#vr-controls-hint");
    const toggle = container.querySelector<HTMLButtonElement>(
      ".vr-shortcut-toggle",
    );
    expect(hint).not.toBeNull();
    expect(toggle).not.toBeNull();
    expect(toggle!.textContent).toBe("Single-key shortcuts: On");
    expect(toggle!.getAttribute("aria-pressed")).toBe("true");
    expect(hint!.textContent).toContain("orbit");

    await act(async () => {
      toggle!.click();
      await Promise.resolve();
    });

    expect(toggle!.textContent).toBe("Single-key shortcuts: Off");
    expect(toggle!.getAttribute("aria-pressed")).toBe("false");
    expect(localStorage.getItem("handlab-single-key-shortcuts")).toBe("false");
    expect(hint!.textContent).toContain(
      "Single-key shortcuts are off. Use Scene controller or navigation keys.",
    );
    expect(hint!.textContent).not.toContain("orbit");
    expect(hint!.textContent).toContain("Tab");
    expect(hint!.textContent).toContain("Space");
    expect(hint!.textContent).toContain("Arrows");
    localStorage.clear();
  });
});
