// @vitest-environment jsdom
import { act, memo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LabEngine, SceneObjectSummary } from "../lib/engine";
import type { SceneSnap } from "../lib/lessons/checks";
import { SCENE_SYNC_MS } from "../lib/sceneSync";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const realSetTimeout = globalThis.setTimeout;

const counts = vi.hoisted(() => ({
  exportCheckSnap: 0,
  getSceneObjects: 0,
  solidMathRenders: 0,
  lessonPanelRenders: 0,
  sceneControllerRenders: 0,
  onScene: null as (() => void) | null,
  snapObjects: [] as Array<{ s: string }>,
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
    constructor(opts: { onScene?: () => void }) {
      counts.onScene = opts.onScene ?? null;
    }
    setCameraDistance = vi.fn();
    setShape = vi.fn();
    exportScene = vi.fn(() => ({
      objects: [{ shape: "cylinder" }],
      chains: [],
    }));
    placeCenter = vi.fn();
    setWireframe = vi.fn();
    setMaterialMode = vi.fn();
    setDetail = vi.fn();
    setClip = vi.fn();
    setShortcutsEnabled = vi.fn();
    setSpawnScale = vi.fn();
    exportCheckSnap = vi.fn(
      (quizAnswers: Record<string, number>): SceneSnap => {
        counts.exportCheckSnap += 1;
        return {
          objects: counts.snapObjects.map((o) => ({ s: o.s })),
          chains: [],
          quizAnswers,
        };
      },
    );
    getSceneObjects = vi.fn((): SceneObjectSummary[] => {
      counts.getSceneObjects += 1;
      return [
        {
          index: 0,
          shape: "cylinder",
          color: "#58b8ff",
          position: [0, 0, 0],
          selected: false,
        },
      ];
    });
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
    HandLabFallbackEngine: MockFallbackEngine as unknown as new (
      opts: unknown,
    ) => LabEngine,
  };
});

vi.mock("./SolidMath", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./SolidMath")>();
  const ActualSolidMath = actual.default;
  const SpySolidMath = memo(function SpySolidMath(
    props: React.ComponentProps<typeof ActualSolidMath>,
  ) {
    counts.solidMathRenders += 1;
    return <ActualSolidMath {...props} />;
  });
  return {
    ...actual,
    default: SpySolidMath,
  };
});

vi.mock("./LessonPanel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./LessonPanel")>();
  const ActualLessonPanel = actual.default;
  const SpyLessonPanel = memo(function SpyLessonPanel(
    props: React.ComponentProps<typeof ActualLessonPanel>,
  ) {
    counts.lessonPanelRenders += 1;
    return <ActualLessonPanel {...props} />;
  });
  return {
    ...actual,
    default: SpyLessonPanel,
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
    counts.sceneControllerRenders += 1;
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

import { prefetchHandAssets } from "../lib/handAssets";
import ShowcaseLab from "./ShowcaseLab";

function setSliderValue(input: HTMLInputElement, value: number) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, String(value));
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("ShowcaseLab scene sync gating and callback stability", () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    counts.exportCheckSnap = 0;
    counts.getSceneObjects = 0;
    counts.solidMathRenders = 0;
    counts.lessonPanelRenders = 0;
    counts.sceneControllerRenders = 0;
    counts.onScene = null;
    counts.snapObjects = [];
    localStorage.clear();
    vi.mocked(prefetchHandAssets).mockClear();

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
    vi.useRealTimers();
  });

  async function flushDynamicImports(predicate?: () => boolean) {
    for (let i = 0; i < 60; i++) {
      await act(async () => {
        await new Promise<void>((resolve) => {
          realSetTimeout(resolve, 10);
        });
      });
      if (predicate ? predicate() : i >= 2) return;
    }
  }

  async function mountLab(): Promise<HTMLDivElement> {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<ShowcaseLab />);
    });
    // Flush dynamic import of fallback2d and engine initialization.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(counts.onScene).not.toBeNull();
    return host;
  }

  it("skips sceneSync, exportCheckSnap, getSceneObjects, and SolidMath re-renders during free-play drags", async () => {
    await mountLab();

    const snapBefore = counts.exportCheckSnap;
    const objectsBefore = counts.getSceneObjects;
    const solidBefore = counts.solidMathRenders;

    // Simulate 10 drag intervals (1 second of 10Hz drag updates).
    for (let i = 0; i < 10; i++) {
      act(() => {
        counts.onScene?.();
        vi.advanceTimersByTime(SCENE_SYNC_MS);
      });
    }

    expect(counts.exportCheckSnap - snapBefore).toBe(0);
    expect(counts.getSceneObjects - objectsBefore).toBe(0);
    expect(counts.solidMathRenders - solidBefore).toBe(0);
  });

  it("fetches sceneObjects when controls drawer opens, skips SolidMath on drags, and skips SceneController on 60Hz slider ticks", async () => {
    const container = await mountLab();
    expect(counts.getSceneObjects).toBe(0);

    const controlsBtn = container.querySelector(
      'button[aria-label="Control scene"]',
    ) as HTMLButtonElement | null;
    expect(controlsBtn).not.toBeNull();

    // Open controls drawer -> fetches scene objects immediately.
    await act(async () => {
      controlsBtn!.click();
    });
    await flushDynamicImports(() => counts.sceneControllerRenders > 0);
    expect(counts.getSceneObjects).toBe(1);
    expect(counts.exportCheckSnap).toBe(0);
    expect(counts.sceneControllerRenders).toBeGreaterThan(0);

    // Drags while controls drawer is open update sceneObjects, keep exportCheckSnap at 0, and do not re-render SolidMath.
    const solidBeforeDrags = counts.solidMathRenders;
    const objectsBeforeDrags = counts.getSceneObjects;
    for (let i = 0; i < 5; i++) {
      act(() => {
        counts.onScene?.();
        vi.advanceTimersByTime(SCENE_SYNC_MS);
      });
    }
    expect(counts.getSceneObjects - objectsBeforeDrags).toBe(5);
    expect(counts.exportCheckSnap).toBe(0);
    expect(counts.solidMathRenders - solidBeforeDrags).toBe(0);

    // 60Hz slider updates should not re-render SceneController.
    const slider = container.querySelector(
      '.sc-params input[type="range"]',
    ) as HTMLInputElement | null;
    expect(slider).not.toBeNull();
    const scBeforeSliders = counts.sceneControllerRenders;
    for (let i = 1; i <= 10; i++) {
      act(() => {
        setSliderValue(slider!, 1 + i * 0.05);
      });
    }
    expect(counts.sceneControllerRenders - scBeforeSliders).toBe(0);
  });

  it("snapshots immediately when a lesson starts, skips getSceneObjects and SolidMath on drags, and skips LessonPanel on 60Hz slider ticks", async () => {
    const container = await mountLab();
    expect(counts.exportCheckSnap).toBe(0);

    const lessonsBtn = container.querySelector(
      'button[aria-label="Learn lessons"]',
    ) as HTMLButtonElement | null;
    expect(lessonsBtn).not.toBeNull();

    // Open lessons drawer (no lesson selected yet -> still no exportCheckSnap).
    await act(async () => {
      lessonsBtn!.click();
    });
    await flushDynamicImports(() => counts.lessonPanelRenders > 0);
    expect(counts.exportCheckSnap).toBe(0);
    expect(counts.lessonPanelRenders).toBeGreaterThan(0);

    // Start the first lesson -> snapshots immediately.
    const lessonBtn = container.querySelector(
      'nav[aria-label="Lesson list"] button',
    ) as HTMLButtonElement | null;
    expect(lessonBtn).not.toBeNull();
    act(() => {
      lessonBtn!.click();
    });
    expect(counts.exportCheckSnap).toBe(1);
    expect(counts.getSceneObjects).toBe(0);

    // Drags while lesson is active update exportCheckSnap, skip getSceneObjects, and skip SolidMath.
    const snapBeforeDrags = counts.exportCheckSnap;
    const solidBeforeDrags = counts.solidMathRenders;
    for (let i = 0; i < 5; i++) {
      act(() => {
        counts.onScene?.();
        vi.advanceTimersByTime(SCENE_SYNC_MS);
      });
    }
    expect(counts.exportCheckSnap - snapBeforeDrags).toBe(5);
    expect(counts.getSceneObjects).toBe(0);
    expect(counts.solidMathRenders - solidBeforeDrags).toBe(0);

    // 60Hz slider updates should not re-render LessonPanel.
    const slider = container.querySelector(
      '.sc-params input[type="range"]',
    ) as HTMLInputElement | null;
    expect(slider).not.toBeNull();
    const lpBeforeSliders = counts.lessonPanelRenders;
    for (let i = 1; i <= 10; i++) {
      act(() => {
        setSliderValue(slider!, 1 + i * 0.05);
      });
    }
    expect(counts.lessonPanelRenders - lpBeforeSliders).toBe(0);

    // Closing the lessons drawer while the lesson remains active still snapshots on drag
    // so scene-driven lesson steps continue to auto-complete and persist progress.
    act(() => {
      lessonsBtn!.click();
    });
    const snapAfterClose = counts.exportCheckSnap;
    counts.snapObjects = [{ s: "cube" }, { s: "cube" }, { s: "cube" }];
    act(() => {
      counts.onScene?.();
      vi.advanceTimersByTime(SCENE_SYNC_MS);
    });
    expect(counts.exportCheckSnap - snapAfterClose).toBe(1);
    expect(counts.getSceneObjects).toBe(0);
    const savedProgress = JSON.parse(
      localStorage.getItem("handlab.progress.v1") ?? "{}",
    ) as Record<string, { stepIdx?: number }>;
    expect(Object.keys(savedProgress).length).toBeGreaterThan(0);
  });

  it("loads lesson validation dynamically on import and shows expected toast feedback", async () => {
    const container = await mountLab();

    const lessonsBtn = container.querySelector(
      'button[aria-label="Learn lessons"]',
    ) as HTMLButtonElement | null;
    expect(lessonsBtn).not.toBeNull();

    await act(async () => {
      lessonsBtn!.click();
    });
    await flushDynamicImports(
      () =>
        container.querySelector('#sc-drawer-lessons input[type="file"]') !==
        null,
    );

    const fileInput = container.querySelector(
      '#sc-drawer-lessons input[type="file"]',
    ) as HTMLInputElement | null;
    expect(fileInput).not.toBeNull();

    const toast = container.querySelector("#toast");
    expect(toast).not.toBeNull();

    // Invalid JSON -> error toast
    const badFile = new File(["{not-json"], "bad.json", {
      type: "application/json",
    });
    Object.defineProperty(badFile, "text", {
      value: () => Promise.resolve("{not-json"),
    });
    Object.defineProperty(fileInput!, "files", {
      value: [badFile],
      configurable: true,
    });
    await act(async () => {
      fileInput!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushDynamicImports(
      () => toast!.textContent === "Invalid lesson JSON file",
    );
    expect(toast!.textContent).toBe("Invalid lesson JSON file");

    // Valid lesson JSON -> dynamically imports validation and adds lesson
    const validLesson = {
      id: "custom-lazy-test",
      title: "Custom Lazy Lesson",
      level: "intro",
      domain: "geometry",
      topic: "shapes",
      objectives: ["Verify dynamic lesson validation import"],
      steps: [
        {
          id: "s1",
          title: "Place a cube",
          prompt: "Place one cube on the stage.",
          level: "intro",
          checks: [{ kind: "place-count", shape: "cube", count: 1 }],
        },
      ],
    };
    const validJson = JSON.stringify(validLesson);
    const goodFile = new File([validJson], "custom.json", {
      type: "application/json",
    });
    Object.defineProperty(goodFile, "text", {
      value: () => Promise.resolve(validJson),
    });
    Object.defineProperty(fileInput!, "files", {
      value: [goodFile],
      configurable: true,
    });
    await act(async () => {
      fileInput!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushDynamicImports(() => toast!.textContent === "Lesson imported");
    expect(toast!.textContent).toBe("Lesson imported");
    expect(container.textContent).toContain("Custom Lazy Lesson");
  });

  it("prevents stray snapshot allocations when controls close while a sceneSync timer is pending", async () => {
    const container = await mountLab();

    const controlsBtn = container.querySelector(
      'button[aria-label="Control scene"]',
    ) as HTMLButtonElement | null;
    expect(controlsBtn).not.toBeNull();

    act(() => {
      controlsBtn!.click();
    });
    const objectsAfterOpen = counts.getSceneObjects;

    // Schedule a pending sceneSync timer, then close controls before it fires.
    act(() => {
      counts.onScene?.();
    });
    act(() => {
      controlsBtn!.click();
    });
    act(() => {
      vi.advanceTimersByTime(SCENE_SYNC_MS);
    });

    expect(counts.getSceneObjects).toBe(objectsAfterOpen);
    expect(counts.exportCheckSnap).toBe(0);
  });

  it("makes zero calls to prefetchHandAssets on mount and triggers at most once on Enable hand tracking intent", async () => {
    const container = await mountLab();
    expect(prefetchHandAssets).not.toHaveBeenCalled();

    const camBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("Enable hand tracking"),
    ) as HTMLButtonElement | undefined;
    expect(camBtn).toBeDefined();
    expect(camBtn!.disabled).toBe(false);

    // First intent event (focus) triggers prefetchHandAssets once.
    act(() => {
      camBtn!.focus();
    });
    expect(prefetchHandAssets).toHaveBeenCalledTimes(1);

    // Subsequent intent events (pointerover for React onPointerEnter,
    // touchstart, focus) must not invoke prefetchHandAssets again.
    act(() => {
      camBtn!.dispatchEvent(new Event("pointerover", { bubbles: true }));
      camBtn!.dispatchEvent(new Event("touchstart", { bubbles: true }));
      camBtn!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(prefetchHandAssets).toHaveBeenCalledTimes(1);
  });

  it("triggers prefetchHandAssets on pointerenter and touchstart individually when mounted fresh", async () => {
    // 1. pointerenter (React 19 maps pointerover -> onPointerEnter)
    const container1 = await mountLab();
    const camBtn1 = Array.from(container1.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("Enable hand tracking"),
    ) as HTMLButtonElement | undefined;
    expect(camBtn1).toBeDefined();
    expect(prefetchHandAssets).not.toHaveBeenCalled();

    act(() => {
      camBtn1!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    });
    expect(prefetchHandAssets).toHaveBeenCalledTimes(1);

    // Unmount and remount fresh to verify touchstart independently.
    act(() => root!.unmount());
    root = null;
    host?.remove();
    host = null;
    vi.mocked(prefetchHandAssets).mockClear();

    const container2 = await mountLab();
    const camBtn2 = Array.from(container2.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("Enable hand tracking"),
    ) as HTMLButtonElement | undefined;
    expect(camBtn2).toBeDefined();
    expect(prefetchHandAssets).not.toHaveBeenCalled();

    act(() => {
      camBtn2!.dispatchEvent(new Event("touchstart", { bubbles: true }));
    });
    expect(prefetchHandAssets).toHaveBeenCalledTimes(1);
  });
});
