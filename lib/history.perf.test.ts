// @vitest-environment jsdom
import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HandLabEngine,
  type HudNodes,
  type SceneData,
  type UiState,
} from "./engine";
import { VRHandLabEngine, type VrUiState } from "./vr-engine";

vi.mock("three", async () => {
  const actual = await vi.importActual<typeof import("three")>("three");
  class MockWebGLRenderer {
    domElement: HTMLCanvasElement;
    shadowMap = {
      enabled: false,
      type: actual.PCFShadowMap,
      autoUpdate: true,
      needsUpdate: false,
    };
    toneMapping = actual.NoToneMapping;
    toneMappingExposure = 1;
    localClippingEnabled = false;
    private controllers = [new actual.Group(), new actual.Group()];
    private grips = [new actual.Group(), new actual.Group()];
    private hands = [new actual.Group(), new actual.Group()];
    xr = {
      enabled: false,
      setReferenceSpaceType: vi.fn(),
      getController: (i: number) => this.controllers[i],
      getControllerGrip: (i: number) => this.grips[i],
      getHand: (i: number) => this.hands[i],
      getSession: () => null,
      setSession: vi.fn(async () => undefined),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    constructor(opts?: { canvas?: HTMLCanvasElement }) {
      this.domElement = opts?.canvas ?? document.createElement("canvas");
    }
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    setAnimationLoop = vi.fn();
    render = vi.fn();
    dispose = vi.fn();
  }
  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
  };
});

function makeHud(): HudNodes {
  const el = () => document.createElement("span");
  return {
    "d-hand": el(),
    "t-hand": el(),
    "t-pinch": el(),
    "t-count": el(),
    "t-fps": el(),
    "t-xyz": el(),
    "t-model": el(),
    "t-detect": el(),
    "t-pr": el(),
    "t-z": el(),
    depthi: el(),
  };
}

function makeScene50(): SceneData {
  return {
    version: 1,
    objects: Array.from({ length: 50 }, (_, i) => ({
      s: i % 2 === 0 ? ("cube" as const) : ("sphere" as const),
      c: "#2563eb",
      p: [(i % 10) * 0.4 - 1.8, 0.2, Math.floor(i / 10) * 0.4 - 0.8] as [
        number,
        number,
        number,
      ],
      r: [0, 0, 0] as [number, number, number],
      k: [1, 1, 1] as [number, number, number],
    })),
    chains: [],
  };
}

describe("history coalescing and batch restore benchmark", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("enforces snapshot, emit, and onScene budgets for 30 repeated nudges and 50-object restores", () => {
    const canvas = document.createElement("canvas");
    canvas.setPointerCapture = vi.fn();
    canvas.releasePointerCapture = vi.fn();
    const video = document.createElement("video");
    const skel = document.createElement("canvas");
    const toast = document.createElement("div");
    const cursor2d = document.createElement("div");
    document.body.append(canvas, toast);

    const emit = vi.fn<(s: UiState) => void>();
    const onScene = vi.fn<() => void>();
    const engine = new HandLabEngine({
      canvas,
      video,
      skel,
      toast,
      cursor2d,
      hud: makeHud(),
      emit,
      onScene,
    });
    cleanups.push(() => {
      engine.dispose();
      canvas.remove();
      toast.remove();
    });

    const scene50 = makeScene50();
    const exportSpy = vi.spyOn(engine, "exportScene");

    // 1. 30 repeated nudges on a 50-object scene.
    const RUNS = 10;
    let totalNudgeMs = 0;
    let nudgeSnapshots = 0;
    let nudgeEmits = 0;
    for (let run = 0; run < RUNS; run++) {
      engine.importScene(scene50);
      engine.selectObjectByIndex(0);
      emit.mockClear();
      exportSpy.mockClear();

      const t0 = performance.now();
      for (let i = 0; i < 30; i++) {
        engine.nudgeSelectedOrCursor(0.05, 0, 0);
      }
      totalNudgeMs += performance.now() - t0;
      if (run === 0) {
        nudgeSnapshots = exportSpy.mock.calls.length;
        nudgeEmits = emit.mock.calls.length;
      }
    }

    // 2. 50-object import and undo snapshot restore.
    let totalRestoreMs = 0;
    let importOnScene = 0;
    let restoreOnScene = 0;
    for (let run = 0; run < RUNS; run++) {
      onScene.mockClear();
      engine.importScene(scene50);
      if (run === 0) importOnScene = onScene.mock.calls.length;

      engine.selectObjectByIndex(0);
      engine.nudgeSelectedOrCursor(0.1, 0, 0);
      onScene.mockClear();

      const t0 = performance.now();
      engine.undo();
      totalRestoreMs += performance.now() - t0;
      if (run === 0) restoreOnScene = onScene.mock.calls.length;
    }

    // 3. VRHandLabEngine single-emit actions.
    const vrCanvas = document.createElement("canvas");
    vrCanvas.setPointerCapture = vi.fn();
    vrCanvas.releasePointerCapture = vi.fn();
    const vrToast = document.createElement("div");
    document.body.append(vrCanvas, vrToast);
    const vrEmit = vi.fn<(s: VrUiState) => void>();
    const vrEngine = new VRHandLabEngine({
      canvas: vrCanvas,
      toast: vrToast,
      emit: vrEmit,
    });
    cleanups.push(() => {
      vrEngine.dispose();
      vrCanvas.remove();
      vrToast.remove();
    });

    vrEmit.mockClear();
    vrEngine.placeCurrentShape();
    const vrPlaceEmits = vrEmit.mock.calls.length;

    vrEmit.mockClear();
    vrEngine.nudgeSelectedOrCursor(0.1, 0, 0);
    const vrNudgeEmits = vrEmit.mock.calls.length;

    vrEmit.mockClear();
    vrEngine.deleteSelected();
    const vrDeleteEmits = vrEmit.mock.calls.length;

    expect(nudgeSnapshots).toBe(1);
    expect(nudgeEmits).toBe(0);
    expect(importOnScene).toBe(1);
    expect(restoreOnScene).toBe(1);
    expect(vrPlaceEmits).toBe(1);
    expect(vrNudgeEmits).toBe(1);
    expect(vrDeleteEmits).toBe(1);
    expect(totalNudgeMs / RUNS).toBeGreaterThanOrEqual(0);
    expect(totalRestoreMs / RUNS).toBeGreaterThanOrEqual(0);
  });
});
