// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LabEngine, SceneObjectSummary } from "../lib/engine";
import type { SceneSnap } from "../lib/lessons/checks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lib/handAssets", () => ({
  prefetchHandAssets: vi.fn(),
}));

vi.mock("../lib/handTracker", () => ({
  createWorkerTracker: vi.fn(),
}));

vi.mock("../lib/fallback2d", () => {
  class MockFallbackEngine {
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
    finishLine = vi.fn();
    orbitCameraBy = vi.fn();
    zoomCameraBy = vi.fn();
    resetCameraView = vi.fn();
    dispose = vi.fn();
  }
  return {
    isSoftwareWebGL: () => true,
    HandLabFallbackEngine: MockFallbackEngine as unknown as new (opts: unknown) => LabEngine,
  };
});

import DomainSwitcher from "./DomainSwitcher";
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

describe("DomainSwitcher accessible names", () => {
  it("computes accessible names from full visible link text without hiding prefixes", () => {
    const container = parseMarkup(renderToStaticMarkup(<DomainSwitcher active="geometry" />));
    const links = Array.from(container.querySelectorAll("nav.domain-switch a"));

    expect(links.length).toBeGreaterThanOrEqual(2);

    const names = links.map((link) => {
      const visible = normalizeText(link.textContent);
      const accessible = normalizeText(link.getAttribute("aria-label")) || accessibleText(link);
      expect(link.querySelector('[aria-hidden="true"]')).toBeNull();
      expect(accessible.toLowerCase()).toContain(visible.toLowerCase());
      expect(accessible.toLowerCase().startsWith(visible.toLowerCase())).toBe(true);
      return accessible;
    });

    expect(names).toEqual(["GEO Geometry", "VR Immersive"]);
  });
});

describe("ShowcaseLab rail accessible names", () => {
  it("aligns every rail button aria-label with its visible label text", () => {
    const container = parseMarkup(renderToStaticMarkup(<ShowcaseLab />));
    const buttons = Array.from(container.querySelectorAll("nav.sc-rail button.sc-fab"));

    expect(buttons.length).toBe(8);

    const byVisible = new Map<string, string>();
    for (const button of buttons) {
      const visible = normalizeText(button.querySelector("i")?.textContent);
      const ariaLabel = normalizeText(button.getAttribute("aria-label"));
      expect(visible).not.toBe("");
      expect(ariaLabel).not.toBe("");
      expect(ariaLabel.toLowerCase()).toContain(visible.toLowerCase());
      byVisible.set(visible.toLowerCase(), ariaLabel);
    }

    expect(byVisible.get("lines")).toBe("Lines and measure tools");
    expect(byVisible.get("control")).toBe("Scene controller");
    expect(byVisible.get("learn")).toBe("Learn lessons");
    expect(byVisible.get("help")).toBe("Help and gesture map");

    for (const key of ["shapes", "lines", "camera", "math", "learn", "help"]) {
      expect(byVisible.get(key)?.toLowerCase().startsWith(key)).toBe(true);
    }
  });
});

describe("ShowcaseLab SolidMath focus restoration", () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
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
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mathBtn!.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(mathBtn);
  });
});
