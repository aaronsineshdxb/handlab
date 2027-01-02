// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LabEngine, SceneObjectSummary } from "../lib/engine";
import type { SceneSnap } from "../lib/lessons/checks";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function makeMockEngineClass(onConstruct?: () => void) {
  return class MockEngine {
    constructor() {
      onConstruct?.();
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
    finishLine = vi.fn();
    orbitCameraBy = vi.fn();
    zoomCameraBy = vi.fn();
    resetCameraView = vi.fn();
    dispose = vi.fn();
  };
}

describe("ShowcaseLab startup lazy-loading", () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.resetModules();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({
        matches: false,
        media: "",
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
    vi.restoreAllMocks();
  });

  async function mountWithMocks(opts: {
    softwareWebGL: boolean;
    throwOnWebGL?: boolean;
    deferFallbackImport?: Promise<void>;
  }) {
    const state = {
      fallbackModuleLoads: 0,
      webglConstructs: 0,
      fallbackConstructs: 0,
      webglInstances: [] as InstanceType<
        ReturnType<typeof makeMockEngineClass>
      >[],
      fallbackInstances: [] as InstanceType<
        ReturnType<typeof makeMockEngineClass>
      >[],
    };

    const MockWebGLEngine = makeMockEngineClass(() => {
      state.webglConstructs += 1;
      if (opts.throwOnWebGL) {
        throw new Error("WebGL context creation failed");
      }
    });
    const TrackedWebGLEngine = class extends MockWebGLEngine {
      constructor() {
        super();
        state.webglInstances.push(this);
      }
    };

    const MockFallbackEngine = makeMockEngineClass(() => {
      state.fallbackConstructs += 1;
    });
    const TrackedFallbackEngine = class extends MockFallbackEngine {
      constructor() {
        super();
        state.fallbackInstances.push(this);
      }
    };

    vi.doMock("../lib/handAssets", () => ({
      prefetchHandAssets: vi.fn(),
    }));
    vi.doMock("../lib/handTracker", () => ({
      createWorkerTracker: vi.fn(),
    }));
    vi.doMock("../lib/softwareGl", () => ({
      isSoftwareWebGL: () => opts.softwareWebGL,
    }));
    vi.doMock("../lib/engine", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../lib/engine")>();
      return {
        ...actual,
        HandLabEngine: TrackedWebGLEngine as unknown as new (
          opts: unknown,
        ) => LabEngine,
      };
    });
    vi.doMock("../lib/fallback2d", async () => {
      state.fallbackModuleLoads += 1;
      if (opts.deferFallbackImport) {
        await opts.deferFallbackImport;
      }
      return {
        isSoftwareWebGL: () => opts.softwareWebGL,
        HandLabFallbackEngine: TrackedFallbackEngine as unknown as new (
          opts: unknown,
        ) => LabEngine,
      };
    });

    const { default: ShowcaseLab } = await import("./ShowcaseLab");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<ShowcaseLab />);
    });

    return { state, host };
  }

  it("constructs HandLabEngine synchronously on hardware WebGL without importing fallback2d", async () => {
    const { state, host: container } = await mountWithMocks({
      softwareWebGL: false,
    });

    expect(state.fallbackModuleLoads).toBe(0);
    expect(state.fallbackConstructs).toBe(0);
    expect(state.webglConstructs).toBe(1);
    expect(state.webglInstances[0].setCameraDistance).toHaveBeenCalledWith(5.8);
    expect(state.webglInstances[0].setShape).toHaveBeenCalledWith("cylinder");
    expect(state.webglInstances[0].placeCenter).toHaveBeenCalledTimes(1);

    const trackBtn = container.querySelector(
      ".sc-header__actions .sc-btn",
    ) as HTMLButtonElement | null;
    expect(trackBtn).not.toBeNull();
    expect(trackBtn?.disabled).toBe(false);
  });

  it("lazy-loads fallback2d on software WebGL without constructing HandLabEngine", async () => {
    const { state } = await mountWithMocks({ softwareWebGL: true });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(state.webglConstructs).toBe(0);
    expect(state.fallbackModuleLoads).toBe(1);
    expect(state.fallbackConstructs).toBe(1);
    expect(state.fallbackInstances[0].setCameraDistance).toHaveBeenCalledWith(
      5.8,
    );
    expect(state.fallbackInstances[0].setShape).toHaveBeenCalledWith(
      "cylinder",
    );
    expect(state.fallbackInstances[0].placeCenter).toHaveBeenCalledTimes(1);
  });

  it("lazy-loads fallback2d when HandLabEngine throws during construction", async () => {
    const { state } = await mountWithMocks({
      softwareWebGL: false,
      throwOnWebGL: true,
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(state.webglConstructs).toBe(1);
    expect(state.fallbackModuleLoads).toBe(1);
    expect(state.fallbackConstructs).toBe(1);
    expect(state.fallbackInstances[0].placeCenter).toHaveBeenCalledTimes(1);
  });

  it("does not construct fallback engine if ShowcaseLab unmounts while fallback2d import is pending", async () => {
    let resolveImport!: () => void;
    const deferFallbackImport = new Promise<void>((resolve) => {
      resolveImport = resolve;
    });

    const { state } = await mountWithMocks({
      softwareWebGL: true,
      deferFallbackImport,
    });

    expect(state.fallbackModuleLoads).toBe(1);
    expect(state.fallbackConstructs).toBe(0);

    act(() => {
      root!.unmount();
      root = null;
    });

    resolveImport();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(state.fallbackConstructs).toBe(0);
  });

  it("auto-activates lessons sync and shows live class badge on Lessons rail button when a saved class exists on reload", async () => {
    localStorage.setItem(
      "handlab.class.v1",
      JSON.stringify({
        code: "K7M9P",
        studentId: "stu-12345678",
        name: "Maya",
        lessonId: "lesson-1",
      }),
    );
    try {
      const { host: container } = await mountWithMocks({
        softwareWebGL: false,
      });
      const lessonsBtn = container.querySelector(
        'button[aria-label="Lessons"]',
      ) as HTMLButtonElement | null;
      expect(lessonsBtn).not.toBeNull();
      expect(lessonsBtn?.getAttribute("data-class-live")).toBe("true");
      expect(lessonsBtn?.querySelector(".sc-fab__dot")).not.toBeNull();
    } finally {
      localStorage.removeItem("handlab.class.v1");
    }
  });
});
