// @vitest-environment jsdom
import { act, memo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SceneObjectSummary } from "../lib/sceneControl";
import type { VrEngineOpts, VrUiState } from "../lib/vr-engine";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const vrTestState = vi.hoisted(() => ({
  emit: null as ((s: VrUiState) => void) | null,
  objects: [] as SceneObjectSummary[],
  getSceneObjectsCalls: 0,
  sceneControllerRenders: 0,
}));

vi.mock("../lib/vr-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/vr-engine")>();
  class MockVRHandLabEngine {
    static lastOnFatal: ((msg: string) => void) | null = null;
    constructor(opts?: VrEngineOpts) {
      vrTestState.emit = opts?.emit ?? null;
      MockVRHandLabEngine.lastOnFatal = opts?.onFatal ?? null;
    }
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
    getSceneObjects = vi.fn(() => {
      vrTestState.getSceneObjectsCalls += 1;
      return vrTestState.objects;
    });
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

vi.mock("./SceneController", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./SceneController")>();
  const ActualSceneController = actual.default;
  const isMemo =
    typeof ActualSceneController === "object" &&
    ActualSceneController !== null &&
    "$$typeof" in ActualSceneController &&
    String((ActualSceneController as { $$typeof: symbol }).$$typeof).includes(
      "react.memo",
    );

  function SpySceneControllerInner(
    props: React.ComponentProps<typeof ActualSceneController>,
  ) {
    vrTestState.sceneControllerRenders += 1;
    return <ActualSceneController {...props} />;
  }
  const Wrapped = isMemo
    ? memo(SpySceneControllerInner)
    : SpySceneControllerInner;
  return {
    ...actual,
    default: Wrapped,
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
    const toast = elementById(markup, "toast");
    expect(toast).not.toContain('role="status"');
    expect(toast).not.toContain("aria-live");
    expect(toast).not.toContain("aria-atomic");
  });

  it("uses an aside for the VR palette, main-content target, and h3 under DISPLAY", () => {
    expect(markup).toContain('<main id="main-content" tabindex="-1">');
    const toolbar = elementById(markup, "vr-toolbar");
    expect(toolbar.startsWith("<aside")).toBe(true);
    expect(toolbar).toContain('aria-label="VR palette"');
    expect(toolbar).toContain('tabindex="-1"');
    expect(markup).toContain('<h3 class="accent-title">Color scheme</h3>');
  });

  it("renders header.hud-top and .vr-back-link before #main-content in DOM order", () => {
    const headerIndex = markup.indexOf('<header class="hud-top">');
    const backLinkIndex = markup.indexOf('class="vr-back-link"');
    const mainIndex = markup.indexOf('<main id="main-content" tabindex="-1">');

    expect(headerIndex).toBeGreaterThan(-1);
    expect(backLinkIndex).toBeGreaterThan(headerIndex);
    expect(mainIndex).toBeGreaterThan(headerIndex);
    expect(backLinkIndex).toBeLessThan(mainIndex);
  });

  it("renders symmetric workspace navigation links and ARIA tab semantics", () => {
    expect(markup).toContain('href="/"');
    expect(markup).toContain("Desktop lab");
    expect(markup).toContain('href="/teacher"');
    expect(markup).toContain("Teacher desk");
    expect(markup).toContain("Synced with desktop lab");
    expect(markup).toContain('role="tablist"');
    expect(markup).toContain('role="tab"');
    expect(markup).toContain('aria-selected="true"');
    expect(markup).toContain('role="tabpanel"');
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

  it("shows resolved unsupported banner with Check again and VR unavailable button instead of checking headset…", async () => {
    mockViewport(1280);
    Object.defineProperty(navigator, "xr", {
      value: { isSessionSupported: vi.fn().mockResolvedValue(false) },
      configurable: true,
    });
    const container = await mountVr();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const banner = container.querySelector("#vr-status-banner");
    expect(banner).not.toBeNull();
    expect(banner?.getAttribute("role")).toBe("status");
    expect(banner?.textContent).toContain(
      "No VR headset detected. Desktop orbit preview is active.",
    );
    expect(banner?.textContent).toContain("Check again");
    expect(container.textContent?.toLowerCase()).not.toContain(
      "checking headset",
    );

    const vrBtn = container.querySelector<HTMLButtonElement>(".shape-btn--vr");
    expect(vrBtn?.disabled).toBe(true);
    expect(vrBtn?.textContent).toContain("VR unavailable");

    delete (navigator as Navigator & { xr?: unknown }).xr;
  });

  it("places header back link and status banner actions before #main-content in mounted DOM order", async () => {
    mockViewport(390);
    Object.defineProperty(navigator, "xr", {
      value: { isSessionSupported: vi.fn().mockResolvedValue(false) },
      configurable: true,
    });
    const container = await mountVr();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const header = container.querySelector("header.hud-top");
    const backLink = container.querySelector(".vr-back-link");
    const bannerButtons = container.querySelectorAll(
      "#vr-status-banner button",
    );
    const main = container.querySelector("#main-content");

    expect(header).not.toBeNull();
    expect(backLink).not.toBeNull();
    expect(bannerButtons.length).toBeGreaterThanOrEqual(2);
    expect(main).not.toBeNull();

    expect(
      header!.compareDocumentPosition(main!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      backLink!.compareDocumentPosition(main!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    for (const btn of bannerButtons) {
      expect(
        btn.compareDocumentPosition(main!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }

    delete (navigator as Navigator & { xr?: unknown }).xr;
  });

  it("renders both Retry and Back to desktop lab on WebGL context loss (.vr-fatal)", async () => {
    mockViewport(1280);
    const container = await mountVr();
    const mod = await import("../lib/vr-engine");
    const MockCtor = mod.VRHandLabEngine as unknown as {
      lastOnFatal: ((msg: string) => void) | null;
    };

    await act(async () => {
      MockCtor.lastOnFatal?.("The GPU (WebGL) context was lost");
      await Promise.resolve();
    });

    const fatal = container.querySelector(".vr-fatal");
    expect(fatal).not.toBeNull();
    const retryBtn = fatal?.querySelector("button");
    const backLink = fatal?.querySelector("a");
    expect(retryBtn?.textContent).toBe("Retry");
    expect(backLink?.textContent).toBe("Back to desktop lab");
    expect(backLink?.getAttribute("href")).toBe("/");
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

  it("switches Build/Scene/Display tabs via click and Arrow/Home/End keys", async () => {
    mockViewport(1280);
    const container = await mountVr();

    const tabs = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        '#vr-toolbar [role="tablist"] [role="tab"]',
      ),
    );
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      "Build",
      "Scene",
      "Display",
    ]);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(
      container.querySelector("#vr-panel-build")?.hasAttribute("hidden"),
    ).toBe(false);
    expect(
      container.querySelector("#vr-panel-scene")?.hasAttribute("hidden"),
    ).toBe(true);
    expect(
      container.querySelector("#vr-panel-display")?.hasAttribute("hidden"),
    ).toBe(true);

    // ArrowRight moves to Scene tab.
    await act(async () => {
      tabs[0].focus();
      tabs[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
      await Promise.resolve();
    });
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[1]);
    expect(
      container.querySelector("#vr-panel-scene")?.hasAttribute("hidden"),
    ).toBe(false);
    expect(
      container.querySelector("#vr-panel-build")?.hasAttribute("hidden"),
    ).toBe(true);

    // End moves to Display tab.
    await act(async () => {
      tabs[1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true }),
      );
      await Promise.resolve();
    });
    expect(tabs[2].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[2]);
    expect(
      container.querySelector("#vr-panel-display")?.hasAttribute("hidden"),
    ).toBe(false);

    // Home moves back to Build tab.
    await act(async () => {
      tabs[2].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Home", bubbles: true }),
      );
      await Promise.resolve();
    });
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[0]);
  });
});

describe("HandLabVR lazy scene summaries and SceneController memoization", () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vrTestState.emit = null;
    vrTestState.getSceneObjectsCalls = 0;
    vrTestState.sceneControllerRenders = 0;
    vrTestState.objects = Array.from({ length: 500 }, (_, index) => ({
      index,
      shape: index % 2 === 0 ? "cube" : "sphere",
      color: "#2563eb",
      position: [index * 0.1, 0.2, -1.5] as [number, number, number],
      selected: index === 0,
    }));
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
    vrTestState.objects = [];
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

  it("skips getSceneObjects() while SceneController is closed and preserves React.memo across unrelated updates when open", async () => {
    const container = await mountVr();
    expect(vrTestState.emit).not.toBeNull();

    const baseState: VrUiState = {
      shape: "cube",
      color: "#2563eb",
      lineMode: false,
      grid: true,
      xr: "ready",
      count: 500,
      hint: "",
      sceneVersion: 1,
      canUndo: false,
      canRedo: false,
    };

    const emitState = async (patch: Partial<VrUiState>) => {
      Object.assign(baseState, patch);
      await act(async () => {
        vrTestState.emit!({ ...baseState });
        await Promise.resolve();
      });
    };

    // Panel closed: unrelated UI updates and sceneVersion bumps must not call getSceneObjects().
    await emitState({ sceneVersion: 1, count: 500 });
    await emitState({ color: "#ef4444" });
    await emitState({ grid: false });
    await emitState({ shape: "sphere" });
    await emitState({ xr: "presenting", hint: "VR live" });
    await emitState({ xr: "ready", hint: "desktop preview" });

    expect(vrTestState.getSceneObjectsCalls).toBe(0);
    expect(vrTestState.sceneControllerRenders).toBe(0);

    // Opening the Scene Controller panel reads current solids immediately.
    const toggleBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-controls="vr-scene-controller"]',
    );
    expect(toggleBtn).not.toBeNull();

    await act(async () => {
      toggleBtn!.click();
      await Promise.resolve();
    });

    for (let i = 0; i < 60 && vrTestState.sceneControllerRenders === 0; i++) {
      await act(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      });
    }

    expect(vrTestState.getSceneObjectsCalls).toBe(1);
    expect(vrTestState.sceneControllerRenders).toBe(1);
    expect(container.textContent).toContain("Placed solids (500)");

    // Unrelated updates (color, grid, XR state, hint) must neither re-fetch nor re-render SceneController.
    await emitState({ color: "#10b981" });
    await emitState({ grid: true });
    await emitState({ xr: "presenting", hint: "VR live" });
    await emitState({ xr: "ready", hint: "desktop preview" });

    expect(vrTestState.getSceneObjectsCalls).toBe(1);
    expect(vrTestState.sceneControllerRenders).toBe(1);

    // Changing shape updates shapeLabel prop without re-fetching scene summaries.
    await emitState({ shape: "torus" });
    expect(vrTestState.getSceneObjectsCalls).toBe(1);
    expect(vrTestState.sceneControllerRenders).toBe(2);

    // A sceneVersion increment refreshes summaries and updates SceneController.
    vrTestState.objects = vrTestState.objects.slice(0, 499);
    await emitState({ count: 499, sceneVersion: 2 });
    expect(vrTestState.getSceneObjectsCalls).toBe(2);
    expect(vrTestState.sceneControllerRenders).toBe(3);
    expect(container.textContent).toContain("Placed solids (499)");
  });
});
