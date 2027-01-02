// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LabAsyncError,
  LabEngine,
  SceneObjectSummary,
  ShapeName,
  UiState,
} from "../lib/engine";
import { DEPTH_UNSUPPORTED_ERROR } from "../lib/depth/runtime";
import type { SceneSnap } from "../lib/lessons/checks";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lib/handAssets", () => ({
  prefetchHandAssets: vi.fn(),
}));

vi.mock("../lib/handTracker", () => ({
  createWorkerTracker: vi.fn(),
}));

vi.mock("../lib/softwareGl", () => ({
  isSoftwareWebGL: () => true,
}));

let lastEngine: MockFallbackEngine | null = null;
function setLastEngine(engine: MockFallbackEngine) {
  lastEngine = engine;
}

class MockFallbackEngine {
  private emit?: (updater: (prev: UiState) => UiState) => void;
  private onError?: (err: LabAsyncError) => void;
  setCameraDistance = vi.fn();
  setShape = vi.fn((s: ShapeName) => {
    this.emit?.((prev) => ({ ...prev, shape: s }));
  });
  setAllowedShapes = vi.fn();
  exportScene = vi.fn(() => ({ objects: [], chains: [] }));
  placeCenter = vi.fn();
  setWireframe = vi.fn();
  setMaterialMode = vi.fn();
  setDetail = vi.fn();
  setClip = vi.fn();
  setShortcutsEnabled = vi.fn();
  setSpawnScale = vi.fn();
  setLineMode = vi.fn((on: boolean) => {
    this.emit?.((prev) => ({ ...prev, lineMode: on }));
  });
  undo = vi.fn();
  redo = vi.fn();
  setHistory(canUndo: boolean, canRedo: boolean) {
    this.emit?.((prev) => ({ ...prev, canUndo, canRedo }));
  }
  toggleSpin = vi.fn();
  toggleGrid = vi.fn();
  recenter = vi.fn();
  clearAll = vi.fn();
  clearLines = vi.fn();
  exportCheckSnap = vi.fn((quizAnswers: Record<string, number>): SceneSnap => ({
    objects: [],
    chains: [],
    quizAnswers,
  }));
  getSceneObjects = vi.fn((): SceneObjectSummary[] => []);
  selectObjectByIndex = vi.fn();
  cycleSelection = vi.fn();
  nudgeSelectedOrCursor = vi.fn();
  deleteSelected = vi.fn();
  placeCurrentShape = vi.fn();
  dropLinePointAtCursor = vi.fn();
  finishLine = vi.fn(() => {
    this.emit?.((prev) => ({ ...prev, lineMode: false }));
  });
  orbitCameraBy = vi.fn();
  zoomCameraBy = vi.fn();
  resetCameraView = vi.fn();
  dispose = vi.fn();

  triggerError(err: LabAsyncError) {
    this.onError?.(err);
  }

  constructor(opts?: {
    emit?: (updater: (prev: UiState) => UiState) => void;
    onError?: (err: LabAsyncError) => void;
  }) {
    this.emit = opts?.emit;
    this.onError = opts?.onError;
    setLastEngine(this);
  }
}

vi.mock("../lib/fallback2d", () => ({
  HandLabFallbackEngine: MockFallbackEngine as unknown as new (
    opts: unknown,
  ) => LabEngine,
}));

import DomainSwitcher from "./DomainSwitcher";
import SceneController from "./SceneController";
import ShowcaseLab from "./ShowcaseLab";

function parseMarkup(markup: string): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = markup;
  return container;
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function accessibleText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) {
    hidden.remove();
  }
  return normalizeText(clone.textContent);
}

function visibleText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  for (const srOnly of clone.querySelectorAll(".sr-only")) {
    srOnly.remove();
  }
  // Strip purely decorative arrow/math glyphs when checking spoken word prefixes.
  for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) {
    hidden.remove();
  }
  return normalizeText(clone.textContent);
}

function computedAccessibleName(el: Element): string {
  const ariaLabel = normalizeText(el.getAttribute("aria-label"));
  return ariaLabel || accessibleText(el);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Checks WCAG 2.2 SC 2.5.3 (Label in Name) + Technique G208:
 * the accessible name must start with the visible label text on a whole-word boundary.
 */
function matchesVisibleLabelPrefix(
  visible: string,
  accessible: string,
): boolean {
  const cleanVisible = normalizeText(visible).toLowerCase();
  const cleanAccessible = normalizeText(accessible).toLowerCase();
  if (!cleanVisible || !cleanAccessible) return false;
  const pattern = new RegExp(`^${escapeRegExp(cleanVisible)}(?:$|[^a-z0-9])`);
  return pattern.test(cleanAccessible);
}

describe("WCAG 2.5.3 Label in Name matcher", () => {
  it("requires whole-word prefix matching rather than loose substring matching", () => {
    expect(matchesVisibleLabelPrefix("control", "Control scene")).toBe(true);
    expect(matchesVisibleLabelPrefix("scene", "Scene and settings")).toBe(true);
    expect(matchesVisibleLabelPrefix("Prev", "Prev solid")).toBe(true);
    expect(matchesVisibleLabelPrefix("X", "X minus, move left")).toBe(true);
    expect(matchesVisibleLabelPrefix("Orbit", "Orbit left")).toBe(true);
    expect(matchesVisibleLabelPrefix("Zoom", "Zoom plus, in")).toBe(true);

    // Substring-only or non-prefix mismatches must fail.
    expect(matchesVisibleLabelPrefix("control", "Scene controller")).toBe(
      false,
    );
    expect(matchesVisibleLabelPrefix("scene", "Settings and scene")).toBe(
      false,
    );
    expect(matchesVisibleLabelPrefix("Prev", "Select previous solid")).toBe(
      false,
    );
    expect(matchesVisibleLabelPrefix("X", "Move left (-X)")).toBe(false);
  });
});

describe("DomainSwitcher accessible names", () => {
  it("computes accessible names from full visible link text without hiding prefixes", () => {
    const container = parseMarkup(
      renderToStaticMarkup(<DomainSwitcher active="geometry" />),
    );
    const links = Array.from(container.querySelectorAll("nav.domain-switch a"));

    expect(links.length).toBeGreaterThanOrEqual(2);

    const names = links.map((link) => {
      const visible = normalizeText(link.textContent);
      const accessible = computedAccessibleName(link);
      expect(link.querySelector('[aria-hidden="true"]')).toBeNull();
      expect(matchesVisibleLabelPrefix(visible, accessible)).toBe(true);
      return accessible;
    });

    expect(names).toEqual(["VR Immersive", "Teacher desk"]);
  });
});

describe("ShowcaseLab rail accessible names", () => {
  it("aligns every rail button accessible name with its visible label word at the start", () => {
    const container = parseMarkup(renderToStaticMarkup(<ShowcaseLab />));
    const buttons = Array.from(
      container.querySelectorAll("nav.sc-rail button.sc-fab"),
    );

    expect(buttons.length).toBe(8);

    const byVisible = new Map<string, string>();
    for (const button of buttons) {
      const visible = normalizeText(button.querySelector("i")?.textContent);
      const accessible = computedAccessibleName(button);
      expect(visible).not.toBe("");
      expect(accessible).not.toBe("");
      expect(
        matchesVisibleLabelPrefix(visible, accessible),
        `Expected rail button "${visible}" accessible name "${accessible}" to start with "${visible}" as a whole word`,
      ).toBe(true);
      byVisible.set(visible.toLowerCase(), accessible);
    }

    expect(byVisible.has("learn")).toBe(false);
    expect(byVisible.get("shapes")).toBe("Shapes");
    expect(byVisible.get("measure")).toBe("Measure and line tools");
    expect(byVisible.get("control")).toBe("Control scene");
    expect(byVisible.get("camera")).toBe("Camera preview");
    expect(byVisible.get("math")).toBe("Math panel");
    expect(byVisible.get("lessons")).toBe("Lessons");
    expect(byVisible.get("settings")).toBe("Settings and scene");
    expect(byVisible.get("help")).toBe("Help and gesture map");
  });
});

describe("SceneController accessible names", () => {
  const sampleObjects: SceneObjectSummary[] = [
    {
      index: 0,
      shape: "cube",
      color: "#2563eb",
      position: [0, 0.2, 0],
      selected: true,
    },
    {
      index: 1,
      shape: "sphere",
      color: "#ef4444",
      position: [1, 0, -0.5],
      selected: false,
    },
  ];

  for (const variant of ["showcase", "vr"] as const) {
    it(`aligns every button accessible name with its visible label in the ${variant} variant`, () => {
      const container = parseMarkup(
        renderToStaticMarkup(
          <SceneController
            variant={variant}
            objects={sampleObjects}
            lineMode={true}
            shapeLabel="Cube"
            onSelectObject={() => undefined}
            onCycleSelection={() => undefined}
            onNudge={() => undefined}
            onDeleteSelected={() => undefined}
            onPlaceShape={() => undefined}
            onDropLinePoint={() => undefined}
            onFinishLine={() => undefined}
            onOrbit={() => undefined}
            onZoom={() => undefined}
            onResetView={() => undefined}
          />,
        ),
      );

      const buttons = Array.from(container.querySelectorAll("button"));
      expect(buttons.length).toBeGreaterThanOrEqual(19);

      const names: string[] = [];
      for (const button of buttons) {
        const visible = visibleText(button);
        const accessible = computedAccessibleName(button);
        expect(visible).not.toBe("");
        expect(accessible).not.toBe("");
        expect(
          matchesVisibleLabelPrefix(visible, accessible),
          `[${variant}] Expected button visible="${visible}" accessible="${accessible}" to match WCAG 2.5.3 whole-word prefix`,
        ).toBe(true);
        names.push(accessible);
      }

      expect(names).toContain("Prev solid");
      expect(names).toContain("Next solid");
      expect(names).toContain("Delete solid");
      expect(names).toContain("X minus, move left");
      expect(names).toContain("X plus, move right");
      expect(names).toContain("Y minus, move down");
      expect(names).toContain("Y plus, move up");
      expect(names).toContain("Z minus, move back");
      expect(names).toContain("Z plus, move forward");
      expect(names).toContain("Orbit left");
      expect(names).toContain("Orbit right");
      expect(names).toContain("Orbit up");
      expect(names).toContain("Orbit down");
      expect(names).toContain("Zoom plus, in");
      expect(names).toContain("Zoom minus, out");
    });
  }
});

describe("ShowcaseLab SolidMath focus restoration", () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", {
      value: 1280,
      configurable: true,
    });
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
  });

  async function mountLab(): Promise<HTMLDivElement> {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<ShowcaseLab />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    return host;
  }

  it("restores focus to the Math panel button when SolidMath closes via the close button", async () => {
    const container = await mountLab();
    const mathBtn = container.querySelector<HTMLButtonElement>(
      'nav.sc-rail button[aria-label="Math panel"]',
    );
    expect(mathBtn).not.toBeNull();

    if (mathBtn!.getAttribute("aria-expanded") !== "true") {
      await act(async () => {
        mathBtn!.click();
        await Promise.resolve();
      });
    }

    const closeBtn = container.querySelector<HTMLButtonElement>(
      '#solid-math-panel button[aria-label^="Close"]',
    );
    expect(closeBtn).not.toBeNull();

    await act(async () => {
      closeBtn!.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mathBtn!.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(mathBtn);
  });

  it("restores focus to the Math panel button when SolidMath closes via Escape", async () => {
    const container = await mountLab();
    const mathBtn = container.querySelector<HTMLButtonElement>(
      'nav.sc-rail button[aria-label="Math panel"]',
    );
    expect(mathBtn).not.toBeNull();

    if (mathBtn!.getAttribute("aria-expanded") !== "true") {
      await act(async () => {
        mathBtn!.click();
        await Promise.resolve();
      });
    }

    const panel = container.querySelector<HTMLElement>("#solid-math-panel");
    expect(panel).not.toBeNull();
    expect(mathBtn!.getAttribute("aria-expanded")).toBe("true");

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mathBtn!.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(mathBtn);
  });

  it("displays Basic and Studio mode options, auto-opens SolidMath on Studio, and preserves Studio state across Basic toggles", async () => {
    // Start on a narrow viewport so SolidMath begins closed.
    Object.defineProperty(window, "innerWidth", {
      value: 760,
      configurable: true,
    });
    const container = await mountLab();

    const modeButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sc-mode button"),
    );
    expect(modeButtons.map((b) => normalizeText(b.textContent))).toEqual([
      "Basic",
      "Studio",
    ]);

    const [basicBtn, studioBtn] = modeButtons;
    expect(container.querySelector("#solid-math-panel")).toBeNull();

    // Switching to Studio opens SolidMath and reveals the Studio section tabs.
    await act(async () => {
      studioBtn.click();
      await Promise.resolve();
    });
    const panel = container.querySelector("#solid-math-panel");
    expect(panel).not.toBeNull();
    expect(panel!.textContent).toContain("Math");
    expect(panel!.textContent).toContain("Mesh");
    expect(panel!.textContent).toContain("2D net");

    const meshTabBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        '#solid-math-panel [aria-label="Studio math section"] button',
      ),
    ).find((b) => normalizeText(b.textContent) === "Mesh");
    expect(meshTabBtn).toBeDefined();
    await act(async () => {
      meshTabBtn!.click();
      await Promise.resolve();
    });
    expect(panel!.textContent).toContain("Mesh & material");
    expect(panel!.textContent).toContain("Cross-section slice");

    // Enable Wireframe and Y-axis cross-section slice.
    const findChip = (label: string) =>
      Array.from(
        container.querySelectorAll<HTMLButtonElement>(
          "#solid-math-panel button.sc-chip",
        ),
      ).find((b) => normalizeText(b.textContent) === label);

    const wireBtn = findChip("Wireframe");
    const yBtn = findChip("Y");
    expect(wireBtn).toBeDefined();
    expect(yBtn).toBeDefined();

    await act(async () => {
      wireBtn!.click();
      yBtn!.click();
      await Promise.resolve();
    });
    expect(wireBtn!.getAttribute("aria-pressed")).toBe("true");
    expect(yBtn!.getAttribute("aria-pressed")).toBe("true");
    expect(lastEngine?.setWireframe).toHaveBeenLastCalledWith(true);
    expect(lastEngine?.setClip).toHaveBeenLastCalledWith("y", 0);

    // Switching to Basic resets the 3D engine to DEFAULT_STUDIO without wiping studioState.
    await act(async () => {
      basicBtn.click();
      await Promise.resolve();
    });
    expect(lastEngine?.setWireframe).toHaveBeenLastCalledWith(false);
    expect(lastEngine?.setClip).toHaveBeenLastCalledWith(null, 0);

    // Returning to Studio restores Wireframe and Y-axis slice in both UI and engine.
    await act(async () => {
      studioBtn.click();
      await Promise.resolve();
    });
    expect(findChip("Wireframe")?.getAttribute("aria-pressed")).toBe("true");
    expect(findChip("Y")?.getAttribute("aria-pressed")).toBe("true");
    expect(lastEngine?.setWireframe).toHaveBeenLastCalledWith(true);
    expect(lastEngine?.setClip).toHaveBeenLastCalledWith("y", 0);
  });

  it("resets Studio-only shapes when switching to Basic mode and syncs allowed shapes to the engine", async () => {
    const container = await mountLab();
    const [basicBtn, studioBtn] = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sc-mode button"),
    );

    // Basic mode initially restricts keyboard shortcuts to FOUNDATIONS.
    expect(lastEngine?.setAllowedShapes).toHaveBeenLastCalledWith([
      "cube",
      "prism",
      "sphere",
      "cylinder",
      "cone",
      "pyramid",
    ]);

    // Switch to Studio mode -> full 15-shape palette allowed.
    await act(async () => {
      studioBtn.click();
      await Promise.resolve();
    });
    expect(lastEngine?.setAllowedShapes.mock.calls.at(-1)?.[0]).toHaveLength(
      15,
    );

    // Select a Studio-only solid ("torus").
    await act(async () => {
      lastEngine!.setShape("torus");
      await Promise.resolve();
    });

    // Switching back to Basic resets the active shape to FOUNDATIONS[0] ("cube").
    await act(async () => {
      basicBtn.click();
      await Promise.resolve();
    });
    expect(lastEngine?.setShape).toHaveBeenLastCalledWith("cube");
    expect(lastEngine?.setAllowedShapes).toHaveBeenLastCalledWith([
      "cube",
      "prism",
      "sphere",
      "cylinder",
      "cone",
      "pyramid",
    ]);
  });

  it("hides Retry on unsupported Depth AI errors while keeping Retry for transient errors and dismiss active", async () => {
    const container = await mountLab();

    await act(async () => {
      lastEngine!.triggerError({
        source: "depth",
        error: new Error(DEPTH_UNSUPPORTED_ERROR),
      });
      await Promise.resolve();
    });

    const banner = container.querySelector("#sc-async-banner");
    expect(banner).not.toBeNull();
    expect(
      Array.from(banner!.querySelectorAll("button")).find(
        (b) => normalizeText(b.textContent) === "Retry",
      ),
    ).toBeUndefined();
    const dismissBtn = banner!.querySelector<HTMLButtonElement>(
      'button[aria-label="Dismiss error banner"]',
    );
    expect(dismissBtn).not.toBeNull();

    // Dismissing clears the banner.
    await act(async () => {
      dismissBtn!.click();
      await Promise.resolve();
    });
    expect(container.querySelector("#sc-async-banner")).toBeNull();

    // Transient Depth AI error shows Retry.
    await act(async () => {
      lastEngine!.triggerError({
        source: "depth",
        error: new Error("worker crashed"),
      });
      await Promise.resolve();
    });
    const retryBanner = container.querySelector("#sc-async-banner");
    expect(retryBanner).not.toBeNull();
    expect(
      Array.from(retryBanner!.querySelectorAll("button")).find(
        (b) => normalizeText(b.textContent) === "Retry",
      ),
    ).toBeDefined();
  });

  it("exposes Undo, Redo, Spin, Grid, and Recenter in the floating canvas action bar and omits them from Shapes", async () => {
    const container = await mountLab();

    const actionButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        ".sc-canvas-actions button.sc-canvas-btn",
      ),
    );
    expect(actionButtons.map((b) => normalizeText(b.textContent))).toEqual([
      "Undo",
      "Redo",
      "Spin",
      "Grid",
      "Recenter",
    ]);

    // Nothing to step through yet, so history buttons start disabled.
    expect(actionButtons.slice(0, 2).every((b) => b.disabled)).toBe(true);
    await act(async () => lastEngine!.setHistory(true, true));

    await act(async () => {
      for (const b of actionButtons) b.click();
      await Promise.resolve();
    });
    expect(lastEngine?.undo).toHaveBeenCalledTimes(1);
    expect(lastEngine?.redo).toHaveBeenCalledTimes(1);
    expect(lastEngine?.toggleSpin).toHaveBeenCalledTimes(1);
    expect(lastEngine?.toggleGrid).toHaveBeenCalledTimes(1);
    expect(lastEngine?.recenter).toHaveBeenCalledTimes(1);

    const shapesBtn = container.querySelector<HTMLButtonElement>(
      'nav.sc-rail button[aria-label="Shapes"]',
    );
    expect(shapesBtn).not.toBeNull();
    await act(async () => {
      shapesBtn!.click();
      await Promise.resolve();
    });
    const shapesDrawer = container.querySelector("#sc-drawer-shapes");
    expect(shapesDrawer).not.toBeNull();
    const shapesText = shapesDrawer!.textContent ?? "";
    expect(shapesText).not.toContain("Spin");
    expect(shapesText).not.toContain("Grid");
    expect(shapesText).not.toContain("Recenter");
  });

  it("omits Undo and Clear solids from Measure while keeping Clear lines", async () => {
    const container = await mountLab();
    const measureBtn = container.querySelector<HTMLButtonElement>(
      'nav.sc-rail button[aria-label="Measure and line tools"]',
    );
    expect(measureBtn).not.toBeNull();
    await act(async () => {
      measureBtn!.click();
      await Promise.resolve();
    });
    const measureDrawer = container.querySelector("#sc-drawer-line");
    expect(measureDrawer).not.toBeNull();
    const measureText = measureDrawer!.textContent ?? "";
    expect(measureText).toContain("Clear lines");
    expect(measureText).not.toContain("Undo");
    expect(measureText).not.toContain("Clear solids");
  });

  it("houses Display, Scene (with Clear solids), and Ghost overlay in Settings", async () => {
    const container = await mountLab();
    const settingsBtn = container.querySelector<HTMLButtonElement>(
      'nav.sc-rail button[aria-label="Settings and scene"]',
    );
    expect(settingsBtn).not.toBeNull();
    await act(async () => {
      settingsBtn!.click();
      await Promise.resolve();
    });
    const settingsDrawer = container.querySelector("#sc-drawer-settings");
    expect(settingsDrawer).not.toBeNull();
    const settingsText = settingsDrawer!.textContent ?? "";
    expect(settingsText).toContain("Display");
    expect(settingsText).toContain("Scene");
    expect(settingsText).toContain("Save");
    expect(settingsText).toContain("Load");
    expect(settingsText).toContain("Export JSON");
    expect(settingsText).toContain("Import JSON");
    expect(settingsText).toContain("Clear solids");
    expect(settingsText).toContain("Ghost overlay");

    const clearSolidsBtn = Array.from(
      settingsDrawer!.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => normalizeText(b.textContent) === "Clear solids");
    expect(clearSolidsBtn).toBeDefined();
    await act(async () => {
      clearSolidsBtn!.click();
      await Promise.resolve();
    });
    expect(lastEngine?.clearAll).toHaveBeenCalledTimes(1);
  });

  it("omits Teacher desk from the Lessons drawer", async () => {
    const container = await mountLab();
    const lessonsBtn = container.querySelector<HTMLButtonElement>(
      'nav.sc-rail button[aria-label="Lessons"]',
    );
    expect(lessonsBtn).not.toBeNull();
    await act(async () => {
      lessonsBtn!.click();
      await Promise.resolve();
    });
    const lessonsDrawer = container.querySelector("#sc-drawer-lessons");
    expect(lessonsDrawer).not.toBeNull();
    for (let i = 0; i < 60; i++) {
      if ((lessonsDrawer!.textContent ?? "").includes("Export lesson")) break;
      await act(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      });
    }
    expect(lessonsDrawer!.textContent ?? "").toContain("Export lesson");
    expect(lessonsDrawer!.textContent ?? "").not.toContain("Teacher desk");
    expect(lessonsDrawer!.querySelector('a[href="/teacher"]')).toBeNull();
  });

  it("moves focus from Lines drawer Finish to Place shape chip when line mode exits", async () => {
    const container = await mountLab();
    const linesBtn = container.querySelector<HTMLButtonElement>(
      'nav.sc-rail button[aria-label="Measure and line tools"]',
    );
    expect(linesBtn).not.toBeNull();

    await act(async () => {
      linesBtn!.click();
      await Promise.resolve();
    });

    const drawer = container.querySelector<HTMLElement>("#sc-drawer-line");
    expect(drawer).not.toBeNull();

    const lineToggleBtn = [...drawer!.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Line: Off"),
    ) as HTMLButtonElement | undefined;
    expect(lineToggleBtn).toBeDefined();

    await act(async () => {
      lineToggleBtn!.click();
      await Promise.resolve();
    });

    const placeBtn = [...drawer!.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Place "),
    ) as HTMLButtonElement | undefined;
    const finishBtn = [...drawer!.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Finish"),
    ) as HTMLButtonElement | undefined;
    expect(placeBtn).toBeDefined();
    expect(finishBtn).toBeDefined();

    finishBtn!.focus();
    expect(document.activeElement).toBe(finishBtn);

    await act(async () => {
      finishBtn!.click();
      await Promise.resolve();
    });

    expect(
      [...drawer!.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Finish"),
      ),
    ).toBeUndefined();
    expect(document.activeElement).toBe(placeBtn);
  });

  it("opens and dismisses the mobile overflow menu with Escape and restores focus to Menu", async () => {
    Object.defineProperty(window, "innerWidth", {
      value: 390,
      configurable: true,
    });
    const container = await mountLab();

    const menuBtn = container.querySelector<HTMLButtonElement>(
      'header.sc-header button.sc-menu-btn[aria-label="Menu"]',
    );
    expect(menuBtn).not.toBeNull();
    expect(menuBtn!.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      menuBtn!.click();
      await Promise.resolve();
    });

    expect(menuBtn!.getAttribute("aria-expanded")).toBe("true");
    const menu = container.querySelector<HTMLElement>("#sc-mobile-menu");
    expect(menu).not.toBeNull();
    expect(menu!.getAttribute("role")).toBe("dialog");
    expect(menu!.textContent).toContain("VR Immersive");
    expect(menu!.textContent).toContain("Teacher desk");
    expect(menu!.textContent).toContain("Enable hand tracking");
    expect(menu!.textContent).toContain("Export PNG");
    expect(menu!.querySelector(".sc-status")).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(menuBtn!.getAttribute("aria-expanded")).toBe("false");
    expect(menu!.getAttribute("role")).toBeNull();
    expect(document.activeElement).toBe(menuBtn);
  });

  it("formats the mobile dimension summary chip, toggles sliders, restores focus on Escape, and auto-collapses when Math or Lessons opens", async () => {
    Object.defineProperty(window, "innerWidth", {
      value: 390,
      configurable: true,
    });
    const container = await mountLab();

    const toggleBtn = container.querySelector<HTMLButtonElement>(
      ".sc-params button.sc-params__toggle",
    );
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn!.getAttribute("aria-expanded")).toBe("false");
    expect(normalizeText(toggleBtn!.textContent)).toBe(
      "Cylinder · r 2.00 cm · h 5.00 cm",
    );

    // Expanding toggles aria-expanded and Escape collapses with focus return.
    await act(async () => {
      toggleBtn!.click();
      await Promise.resolve();
    });
    expect(toggleBtn!.getAttribute("aria-expanded")).toBe("true");
    expect(
      container.querySelector(".sc-params")?.classList.contains("is-expanded"),
    ).toBe(true);

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(toggleBtn!.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggleBtn);

    // Expand again, then open Math -> dimension panel auto-collapses.
    await act(async () => {
      toggleBtn!.click();
      await Promise.resolve();
    });
    expect(toggleBtn!.getAttribute("aria-expanded")).toBe("true");

    const mathBtn = container.querySelector<HTMLButtonElement>(
      'nav.sc-rail button[aria-label="Math panel"]',
    );
    await act(async () => {
      mathBtn!.click();
      await Promise.resolve();
    });
    expect(toggleBtn!.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("#solid-math-panel")).not.toBeNull();

    // Expand again, then open Lessons -> dimension panel auto-collapses.
    await act(async () => {
      toggleBtn!.click();
      await Promise.resolve();
    });
    expect(toggleBtn!.getAttribute("aria-expanded")).toBe("true");

    const lessonsBtn = container.querySelector<HTMLButtonElement>(
      'nav.sc-rail button[aria-label="Lessons"]',
    );
    await act(async () => {
      lessonsBtn!.click();
      await Promise.resolve();
    });
    expect(toggleBtn!.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("#sc-drawer-lessons")).not.toBeNull();
  });

  it("provides explicit aria-labels on all canvas action buttons", async () => {
    const container = await mountLab();
    const actionButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        ".sc-canvas-actions button.sc-canvas-btn",
      ),
    );
    expect(actionButtons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Undo",
      "Redo",
      "Spin",
      "Grid",
      "Recenter",
    ]);
  });
});

describe("ShowcaseLab landmark structure", () => {
  it("renders header.sc-header outside main#main-content as a sibling inside .sc-root", () => {
    const container = parseMarkup(renderToStaticMarkup(<ShowcaseLab />));
    const root = container.querySelector(".sc-root");
    const topStack = container.querySelector(".sc-top-stack");
    const header = container.querySelector("header.sc-header");
    const main = container.querySelector("main#main-content.sc-main");

    expect(root).not.toBeNull();
    expect(topStack).not.toBeNull();
    expect(header).not.toBeNull();
    expect(main).not.toBeNull();
    expect(main?.getAttribute("tabindex")).toBe("-1");
    expect(main?.querySelector("header")).toBeNull();
    expect(header?.closest("main")).toBeNull();
    expect(Array.from(root?.children ?? [])).toEqual([topStack, main]);
  });

  it("renders one Hand status region landmark with no role=status or aria-live on .sc-status or #t-pinch", () => {
    const container = parseMarkup(renderToStaticMarkup(<ShowcaseLab />));
    const handStatusRegions = container.querySelectorAll(
      '[aria-label="Hand status"]',
    );
    expect(handStatusRegions).toHaveLength(1);
    expect(handStatusRegions[0]?.getAttribute("role")).toBe("region");

    const scStatus = container.querySelector(".sc-status");
    expect(scStatus).not.toBeNull();
    expect(scStatus?.getAttribute("role")).toBeNull();
    expect(scStatus?.getAttribute("aria-live")).toBeNull();
    expect(scStatus?.getAttribute("aria-label")).toBeNull();

    const tPinch = container.querySelector("#t-pinch");
    expect(tPinch).not.toBeNull();
    expect(tPinch?.getAttribute("role")).toBeNull();
    expect(tPinch?.getAttribute("aria-live")).toBeNull();
    expect(tPinch?.closest('[role="status"], [aria-live]')).toBeNull();
  });
});
