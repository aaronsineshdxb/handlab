// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LabEngine, SceneObjectSummary, UiState } from "../lib/engine";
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

vi.mock("../lib/fallback2d", () => {
  class MockFallbackEngine {
    private emit?: (updater: (prev: UiState) => UiState) => void;
    constructor(opts?: {
      emit?: (updater: (prev: UiState) => UiState) => void;
    }) {
      this.emit = opts?.emit;
    }
    setCameraDistance = vi.fn();
    setShape = vi.fn();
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
    exportCheckSnap = vi.fn(
      (quizAnswers: Record<string, number>): SceneSnap => ({
        objects: [],
        chains: [],
        quizAnswers,
      }),
    );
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
  }
  return {
    isSoftwareWebGL: () => true,
    HandLabFallbackEngine: MockFallbackEngine as unknown as new (
      opts: unknown,
    ) => LabEngine,
  };
});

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

    expect(names).toEqual(["GEO Geometry", "VR Immersive"]);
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

    expect(byVisible.get("shapes")).toBe("Shapes");
    expect(byVisible.get("lines")).toBe("Lines and measure tools");
    expect(byVisible.get("control")).toBe("Control scene");
    expect(byVisible.get("camera")).toBe("Camera preview");
    expect(byVisible.get("math")).toBe("Math panel");
    expect(byVisible.get("learn")).toBe("Learn lessons");
    expect(byVisible.get("scene")).toBe("Scene and settings");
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

  it("moves focus from Lines drawer Finish to Place shape chip when line mode exits", async () => {
    const container = await mountLab();
    const linesBtn = container.querySelector<HTMLButtonElement>(
      'nav.sc-rail button[aria-label="Lines and measure tools"]',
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
