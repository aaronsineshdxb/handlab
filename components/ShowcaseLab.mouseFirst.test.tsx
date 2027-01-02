// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  initialUiState,
  type HudNodes,
  type LabEngine,
  type SceneObjectSummary,
  type UiState,
} from "../lib/engine";
import type { SceneSnap } from "../lib/lessons/checks";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const harness = vi.hoisted(() => ({
  emit: null as ((ui: UiState) => void) | null,
  onScene: null as (() => void) | null,
  hud: null as HudNodes | null,
  ui: null as UiState | null,
  rulerOn: false,
  enableWebcam: vi.fn(),
  cancelWebcamLoad: vi.fn(),
  stopWebcam: vi.fn(),
  onCamLive: null as (() => void) | null,
  onError: null as
    | ((err: {
        source: "camera" | "depth";
        error: unknown;
        context?: "start" | "restart" | "disconnected";
      }) => void)
    | null,
  setLineMode: vi.fn(),
  toggleRuler: vi.fn(),
  setRulerSpanCm: vi.fn(),
}));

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
    constructor(opts: {
      emit?: (ui: UiState) => void;
      onScene?: () => void;
      onCamLive?: () => void;
      onError?: (err: {
        source: "camera" | "depth";
        error: unknown;
        context?: "start" | "restart" | "disconnected";
      }) => void;
      hud?: HudNodes;
    }) {
      harness.emit = opts.emit ?? null;
      harness.onScene = opts.onScene ?? null;
      harness.onCamLive = opts.onCamLive ?? null;
      harness.onError = opts.onError ?? null;
      harness.hud = opts.hud ?? null;
      harness.ui = { ...initialUiState };
    }
    setCameraDistance = vi.fn();
    setShape = vi.fn();
    exportScene = vi.fn(() => ({ objects: [], chains: [] }));
    placeCenter = vi.fn(() => {
      if (harness.hud) harness.hud["t-count"].textContent = "1";
    });
    setWireframe = vi.fn();
    setMaterialMode = vi.fn();
    setDetail = vi.fn();
    setClip = vi.fn();
    setShortcutsEnabled = vi.fn();
    setSpawnScale = vi.fn();
    enableWebcam = vi.fn(async () => {
      harness.enableWebcam();
      if (harness.hud)
        harness.hud["t-model"].textContent = "hand model: loading…";
      if (harness.ui && harness.emit) {
        harness.ui = { ...harness.ui, cam: "loading" };
        harness.emit(harness.ui);
      }
    });
    cancelWebcamLoad = vi.fn(() => {
      harness.cancelWebcamLoad();
    });
    stopWebcam = vi.fn(() => {
      harness.stopWebcam();
      if (harness.hud) harness.hud["t-model"].textContent = "Camera off";
      if (harness.ui && harness.emit) {
        harness.ui = { ...harness.ui, cam: "idle", camStage: "idle" };
        harness.emit(harness.ui);
      }
    });
    setLineMode = vi.fn((on: boolean) => {
      harness.setLineMode(on);
      if (harness.ui && harness.emit) {
        harness.ui = { ...harness.ui, lineMode: on };
        harness.emit(harness.ui);
      }
    });
    toggleRuler = vi.fn(() => {
      harness.rulerOn = !harness.rulerOn;
      harness.toggleRuler(harness.rulerOn);
      return harness.rulerOn;
    });
    setRulerSpanCm = vi.fn((cm: number) => {
      harness.setRulerSpanCm(cm);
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
    placeCurrentShape = vi.fn(() => {
      if (harness.hud) {
        const cur = Number(harness.hud["t-count"].textContent ?? 0);
        harness.hud["t-count"].textContent = String(cur + 1);
      }
      harness.onScene?.();
    });
    dropLinePointAtCursor = vi.fn();
    finishLine = vi.fn();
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

import ShowcaseLab from "./ShowcaseLab";

describe("ShowcaseLab mouse-first cues and contextualized hand telemetry", () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    localStorage.clear();
    harness.emit = null;
    harness.onScene = null;
    harness.onCamLive = null;
    harness.onError = null;
    harness.hud = null;
    harness.ui = null;
    harness.rulerOn = false;
    harness.enableWebcam.mockClear();
    harness.cancelWebcamLoad.mockClear();
    harness.stopWebcam.mockClear();
    harness.setLineMode.mockClear();
    harness.toggleRuler.mockClear();
    harness.setRulerSpanCm.mockClear();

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

  function unmountLab(): void {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
  }

  afterEach(() => {
    unmountLab();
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

  it("shows Mouse mode and hides hand telemetry and depth meter until webcam is live", async () => {
    const container = await mountLab();

    const status = container.querySelector(".sc-status")!;
    expect(status.textContent).toContain("Mouse mode");
    expect(container.querySelector("#t-count")?.textContent).toBe("1");

    expect((container.querySelector("#d-hand") as HTMLElement).hidden).toBe(
      true,
    );
    expect((container.querySelector("#t-hand") as HTMLElement).hidden).toBe(
      true,
    );
    expect((container.querySelector("#t-pinch") as HTMLElement).hidden).toBe(
      true,
    );
    expect(
      (container.querySelector(".sc-params__depth") as HTMLElement).hidden,
    ).toBe(true);

    // Transition to live webcam -> reveals hand telemetry and depth meter.
    act(() => {
      harness.ui = { ...harness.ui!, cam: "live" };
      harness.emit?.(harness.ui);
    });

    expect((container.querySelector("#d-hand") as HTMLElement).hidden).toBe(
      false,
    );
    expect((container.querySelector("#t-hand") as HTMLElement).hidden).toBe(
      false,
    );
    expect((container.querySelector("#t-pinch") as HTMLElement).hidden).toBe(
      false,
    );
    expect(
      (container.querySelector(".sc-params__depth") as HTMLElement).hidden,
    ).toBe(false);
  });

  it("keeps lines rail button active and shows persistent Line mode · On pill with exit button after closing drawer", async () => {
    const container = await mountLab();
    const linesBtn = container.querySelector(
      'button[aria-label="Measure and line tools"]',
    ) as HTMLButtonElement;

    expect(linesBtn.classList.contains("active")).toBe(false);
    expect(container.querySelector(".sc-line-pill")).toBeNull();

    // Open line drawer and enable line mode.
    act(() => {
      linesBtn.click();
    });
    const lineToggle = Array.from(
      container.querySelectorAll("#sc-drawer-line button"),
    ).find((b) => b.textContent?.includes("Line:")) as HTMLButtonElement;
    act(() => {
      lineToggle.click();
    });

    // Close the line drawer.
    act(() => {
      linesBtn.click();
    });
    expect(linesBtn.getAttribute("aria-expanded")).toBe("false");
    expect(linesBtn.classList.contains("active")).toBe(true);

    const pill = container.querySelector(".sc-line-pill");
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toContain("Line mode · On");

    // Clicking Exit turns off line mode and clears the pill + rail active state.
    const exitBtn = pill?.querySelector("button") as HTMLButtonElement;
    act(() => {
      exitBtn.click();
    });
    expect(harness.setLineMode).toHaveBeenLastCalledWith(false);
    expect(container.querySelector(".sc-line-pill")).toBeNull();
    expect(linesBtn.classList.contains("active")).toBe(false);
  });

  it("hides Hand span slider and ruler note until Ruler is toggled on", async () => {
    const container = await mountLab();
    const linesBtn = container.querySelector(
      'button[aria-label="Measure and line tools"]',
    ) as HTMLButtonElement;

    act(() => {
      linesBtn.click();
    });

    expect(
      container.querySelector(
        'input[aria-label="My hand span in centimeters"]',
      ),
    ).toBeNull();
    expect(
      container.querySelector("#sc-drawer-line")?.textContent,
    ).not.toContain("pinch both hands");

    const rulerBtn = Array.from(
      container.querySelectorAll("#sc-drawer-line button"),
    ).find((b) => b.textContent?.trim() === "Ruler") as HTMLButtonElement;
    act(() => {
      rulerBtn.click();
    });

    expect(
      container.querySelector(
        'input[aria-label="My hand span in centimeters"]',
      ),
    ).not.toBeNull();
    expect(container.querySelector("#sc-drawer-line")?.textContent).toContain(
      "pinch both hands",
    );
  });

  it("shows Camera off and Enable hand tracking inside #video-dock while idle, and loading only during loading", async () => {
    const container = await mountLab();

    const tModel = container.querySelector("#t-model");
    expect(tModel?.textContent).toBe("Camera off");

    const camRailBtn = container.querySelector(
      'button[aria-label="Camera preview"]',
    ) as HTMLButtonElement;
    act(() => {
      camRailBtn.click();
    });

    const idleOverlay = container.querySelector(".video-dock__idle");
    expect(idleOverlay).not.toBeNull();
    expect(idleOverlay?.textContent).toContain("Camera off");

    const enableBtn = idleOverlay?.querySelector("button") as HTMLButtonElement;
    expect(enableBtn.textContent?.trim()).toBe("Enable hand tracking");

    await act(async () => {
      enableBtn.click();
    });

    expect(harness.enableWebcam).toHaveBeenCalledTimes(1);
    expect(tModel?.textContent).toBe("hand model: loading…");
    expect(container.querySelector(".video-dock__idle")).toBeNull();
  });

  it("shows dismissible first-run mouse hint, persists dismissal, and auto-dismisses on first user placement", async () => {
    const container = await mountLab();

    const hint = container.querySelector(".sc-hint-pill");
    expect(hint).not.toBeNull();
    expect(hint?.textContent).toContain("Click canvas to place");
    expect(hint?.textContent).toContain("Drag to move");
    expect(hint?.textContent).toContain("Lessons");

    // Manual dismiss persists in localStorage.
    const closeBtn = hint?.querySelector(
      'button[aria-label="Dismiss hint"]',
    ) as HTMLButtonElement;
    act(() => {
      closeBtn.click();
    });
    expect(container.querySelector(".sc-hint-pill")).toBeNull();
    expect(localStorage.getItem("handlab.mouseHintDismissed.v1")).toBe("1");

    // Remounting keeps hint dismissed.
    unmountLab();

    const remounted = await mountLab();
    expect(remounted.querySelector(".sc-hint-pill")).toBeNull();

    // Fresh user: first shape placement auto-dismisses hint.
    unmountLab();
    localStorage.clear();

    const fresh = await mountLab();
    expect(fresh.querySelector(".sc-hint-pill")).not.toBeNull();
    act(() => {
      harness.hud!["t-count"].textContent = "2";
      harness.onScene?.();
    });
    expect(fresh.querySelector(".sc-hint-pill")).toBeNull();
    expect(localStorage.getItem("handlab.mouseHintDismissed.v1")).toBe("1");
  });

  it("titles the help drawer Controls & gestures and lists Mouse & keyboard controls before Webcam gestures", async () => {
    const container = await mountLab();
    const helpBtn = container.querySelector(
      'button[aria-label="Help and gesture map"]',
    ) as HTMLButtonElement;

    act(() => {
      helpBtn.click();
    });

    const drawer = container.querySelector("#sc-drawer-help");
    expect(drawer).not.toBeNull();
    expect(drawer?.querySelector("h2")?.textContent).toBe(
      "Controls & gestures",
    );

    const text = drawer?.textContent ?? "";
    const mouseIdx = text.indexOf("Mouse & keyboard");
    const webcamIdx = text.indexOf("Webcam gestures");
    expect(mouseIdx).toBeGreaterThan(-1);
    expect(webcamIdx).toBeGreaterThan(mouseIdx);

    for (const token of [
      "1–9",
      "Shift+1–5",
      "P",
      "Shift+click",
      "Esc",
      "Enter",
      "Delete",
      "Backspace",
    ]) {
      expect(text).toContain(token);
    }
  });

  it("turns off the webcam in one click from the header, collapses #video-dock, clears camera errors, and exposes Restart inside #video-dock when live", async () => {
    const container = await mountLab();
    const headerCamBtn = container.querySelector(
      "header.sc-header button.sc-btn",
    ) as HTMLButtonElement;
    expect(headerCamBtn.textContent?.trim()).toBe("Enable hand tracking");
    expect(container.querySelector(".video-dock__restart")).toBeNull();

    // Go live -> header switches to crimson Turn off camera, dock opens with Restart.
    act(() => {
      harness.ui = { ...harness.ui!, cam: "live", camStage: "live" };
      harness.emit?.(harness.ui);
      harness.onCamLive?.();
    });

    expect(headerCamBtn.textContent?.trim()).toBe("Turn off camera");
    expect(headerCamBtn.className).toContain("hl-btn--danger");
    const dock = container.querySelector("#video-dock")!;
    expect(dock.classList.contains("is-collapsed")).toBe(false);

    const restartBtn = dock.querySelector(
      ".video-dock__restart",
    ) as HTMLButtonElement | null;
    expect(restartBtn).not.toBeNull();
    expect(restartBtn?.textContent?.trim()).toBe("Restart");

    // Clicking Restart calls enableWebcam().
    await act(async () => {
      restartBtn!.click();
    });
    expect(harness.enableWebcam).toHaveBeenCalledTimes(1);

    // Simulate returning to live with a camera error banner (e.g. failed restart).
    act(() => {
      harness.ui = { ...harness.ui!, cam: "live", camStage: "live" };
      harness.emit?.(harness.ui);
      harness.onError?.({
        source: "camera",
        error: new Error("Permission denied"),
        context: "restart",
      });
    });
    expect(
      container.querySelector('#sc-async-banner[role="alert"]'),
    ).not.toBeNull();

    // Clicking Turn off camera calls stopWebcam(), collapses dock, clears error banner,
    // returns status to Mouse mode, and preserves placed count.
    act(() => {
      headerCamBtn.click();
    });

    expect(harness.stopWebcam).toHaveBeenCalledTimes(1);
    expect(headerCamBtn.textContent?.trim()).toBe("Enable hand tracking");
    expect(dock.classList.contains("is-collapsed")).toBe(true);
    expect(
      container.querySelector('#sc-async-banner[role="alert"]'),
    ).toBeNull();
    expect(container.querySelector(".sc-status")?.textContent).toContain(
      "Mouse mode",
    );
    expect(container.querySelector("#t-count")?.textContent).toBe("1");
  });
});
