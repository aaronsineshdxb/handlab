// @vitest-environment jsdom
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VRHandLabEngine, type VrSceneData, type VrUiState } from "./vr-engine";

// Stub WebGLRenderer so VRHandLabEngine can be instantiated in jsdom without a GPU.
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
    private controllers = [new actual.Group(), new actual.Group()];
    private grips = [new actual.Group(), new actual.Group()];
    private hands = [new actual.Group(), new actual.Group()];
    private xrListeners = new Map<string, Set<() => void>>();
    private loop: (() => void) | null = null;

    xr = {
      enabled: false,
      setReferenceSpaceType: vi.fn(),
      getController: (i: number) => this.controllers[i],
      getControllerGrip: (i: number) => this.grips[i],
      getHand: (i: number) => this.hands[i],
      getSession: () => null,
      setSession: vi.fn(async () => undefined),
      addEventListener: (type: string, fn: () => void) => {
        const set = this.xrListeners.get(type) ?? new Set();
        set.add(fn);
        this.xrListeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        this.xrListeners.get(type)?.delete(fn);
      },
    };

    constructor(opts?: { canvas?: HTMLCanvasElement }) {
      this.domElement = opts?.canvas ?? document.createElement("canvas");
    }
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    setAnimationLoop = vi.fn((fn: (() => void) | null) => {
      this.loop = fn;
    });
    render = vi.fn();
    dispose = vi.fn();
    triggerFrame() {
      this.loop?.();
    }
  }
  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
  };
});

interface EngineInternals {
  spawnables: THREE.Mesh[];
  geoCache: Partial<Record<string, THREE.BufferGeometry>>;
  chainGroup: THREE.Group;
  ray: THREE.Raycaster;
  grabbed: THREE.Mesh | null;
  hovered: THREE.Mesh | null;
  presenting: boolean;
  controllers: THREE.Group[];
  lasers: THREE.Line[];
  tick: () => void;
  dropLinePoint: (p: THREE.Vector3) => void;
  nearestTo: (p: THREE.Vector3, r?: number) => THREE.Mesh | null;
  setCursorFromController: (idx: number, throttleHover?: boolean) => void;
  onSessionStart: () => void;
  onSessionEnd: () => void;
}

function makeEngine() {
  const canvas = document.createElement("canvas");
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  const toast = document.createElement("div");
  document.body.appendChild(canvas);
  document.body.appendChild(toast);
  const emit = vi.fn<(s: VrUiState) => void>();
  const onCount = vi.fn<(n: number) => void>();
  const engine = new VRHandLabEngine({ canvas, toast, emit, onCount });
  // Clear initial constructor emit so tests count only the action under test.
  emit.mockClear();
  onCount.mockClear();
  return {
    engine,
    internals: engine as unknown as EngineInternals,
    canvas,
    toast,
    emit,
    onCount,
    cleanup() {
      engine.dispose();
      canvas.remove();
      toast.remove();
    },
  };
}

describe("VRHandLabEngine performance and correctness", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("importScene with 500 objects batches UI updates into a single emit call", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    const data: VrSceneData = {
      version: 1,
      objects: Array.from({ length: 500 }, (_, i) => ({
        s: i % 2 === 0 ? "cube" : "sphere",
        c: "#2563eb",
        p: [(i % 10) * 0.3 - 1.5, 0.2, Math.floor(i / 50) * 0.3 - 1.5],
        r: [0, 0, 0],
        k: [1, 1, 1],
      })),
      chains: [
        [
          [0, 0, 0],
          [1, 0, 0],
        ],
      ],
    };

    const ok = ctx.engine.importScene(data);
    expect(ok).toBe(true);
    expect(ctx.internals.spawnables).toHaveLength(500);
    expect(ctx.emit).toHaveBeenCalledTimes(1);
    expect(ctx.onCount).toHaveBeenCalledTimes(1);
    expect(ctx.onCount).toHaveBeenCalledWith(500);
    expect(ctx.emit.mock.calls[0][0].count).toBe(500);
    expect(ctx.emit.mock.calls[0][0].objects).toHaveLength(500);
  });

  it("exportScene reads cached mesh shape names and leaves unused geoCache entries empty", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    // "capsule" is the last entry in VR_SHAPES, so a linear geoFor() scan
    // would otherwise construct all 10 geometries.
    ctx.engine.setShape("capsule");
    ctx.engine.placeCurrentShape();

    expect(Object.keys(ctx.internals.geoCache)).toEqual(["capsule"]);
    expect(ctx.internals.spawnables[0].userData.shape).toBe("capsule");

    const exported = ctx.engine.exportScene();
    expect(exported.objects).toHaveLength(1);
    expect(exported.objects[0].s).toBe("capsule");
    expect(Object.keys(ctx.internals.geoCache)).toEqual(["capsule"]);
  });

  it("dropLinePoint appends chain meshes in O(1) per point and clearLines removes them all", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    const addSpy = vi.spyOn(ctx.internals.chainGroup, "add");
    const removeSpy = vi.spyOn(ctx.internals.chainGroup, "remove");

    const pointCount = 50;
    for (let i = 0; i < pointCount; i++) {
      ctx.internals.dropLinePoint(new THREE.Vector3(i * 0.1, 0.5, 0));
    }

    // 50 handles + 49 segments = 99 incremental additions, 0 removals.
    expect(addSpy).toHaveBeenCalledTimes(pointCount * 2 - 1);
    expect(removeSpy).not.toHaveBeenCalled();
    expect(ctx.internals.chainGroup.children).toHaveLength(pointCount * 2 - 1);

    ctx.engine.clearLines();
    expect(ctx.internals.chainGroup.children).toHaveLength(0);
  });

  it("coalesces 100 rapid pointermove events to 1 raycast per tick while keeping drag and pointerdown synchronous", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    ctx.engine.placeCurrentShape();
    const raySpy = vi.spyOn(ctx.internals.ray, "intersectObjects");

    for (let i = 0; i < 100; i++) {
      ctx.canvas.dispatchEvent(
        new MouseEvent("pointermove", {
          clientX: 100 + i,
          clientY: 200,
          bubbles: true,
        }),
      );
    }

    // Zero synchronous raycasts during pointermove bursts.
    expect(raySpy).toHaveBeenCalledTimes(0);

    // Next animation frame performs a single coalesced hover raycast.
    ctx.internals.tick();
    expect(raySpy).toHaveBeenCalledTimes(1);

    // Subsequent tick with no new pointer movement does not raycast again.
    ctx.internals.tick();
    expect(raySpy).toHaveBeenCalledTimes(1);

    // pointerdown still raycasts synchronously for accurate tap selection.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        clientX: 150,
        clientY: 200,
        bubbles: true,
      }),
    );
    expect(raySpy).toHaveBeenCalledTimes(2);

    // Active drag updates grabbed position immediately during pointermove.
    const mesh = ctx.internals.spawnables[0];
    ctx.internals.grabbed = mesh;
    const beforeX = mesh.position.x;
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: 500,
        clientY: 200,
        bubbles: true,
      }),
    );
    expect(mesh.position.x).not.toBe(beforeX);
  });

  it("throttles non-grab XR hover raycasts to every 3rd frame and uses squared distance in nearestTo", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    ctx.engine.importScene({
      version: 1,
      objects: [
        { s: "cube", c: "#2563eb", p: [0, 0, -2], r: [0, 0, 0] },
        { s: "sphere", c: "#ef4444", p: [0.5, 0, -2], r: [0, 0, 0] },
      ],
      chains: [],
    });

    // Verify nearestTo uses distanceToSquared and returns the closest mesh.
    const distSqSpy = vi.spyOn(THREE.Vector3.prototype, "distanceToSquared");
    const distSpy = vi.spyOn(THREE.Vector3.prototype, "distanceTo");
    const closest = ctx.internals.nearestTo(
      new THREE.Vector3(0.45, 0, -2),
      1.0,
    );
    expect(closest).toBe(ctx.internals.spawnables[1]);
    expect(distSqSpy).toHaveBeenCalled();
    expect(distSpy).not.toHaveBeenCalled();
    distSqSpy.mockRestore();
    distSpy.mockRestore();

    // Enter XR session and run 30 non-grab frames.
    ctx.internals.onSessionStart();
    const raySpy = vi.spyOn(ctx.internals.ray, "intersectObjects");
    for (let f = 0; f < 30; f++) {
      ctx.internals.tick();
    }
    // Every 3rd frame -> 10 raycasts over 30 frames.
    expect(raySpy).toHaveBeenCalledTimes(10);

    // Unthrottled call (used by selectstart / squeezestart) always raycasts.
    ctx.internals.setCursorFromController(0, false);
    expect(raySpy).toHaveBeenCalledTimes(11);
  });

  it("supports snapshot undo/redo for clears, imports, line points, hovered Backspace, and Ctrl/Cmd+Z shortcuts", () => {
    const ctx = makeEngine();
    const { engine, internals, toast } = ctx;
    try {
      // Place a solid and add 2 line points.
      engine.placeCurrentShape();
      engine.setLineMode(true);
      internals.dropLinePoint(new THREE.Vector3(0, 0, 0));
      internals.dropLinePoint(new THREE.Vector3(1, 0, 0));
      expect(engine.exportScene().objects).toHaveLength(1);
      expect(engine.exportScene().chains[0]).toHaveLength(2);

      // Undo while drawing lines removes only the last line point, not the solid.
      engine.undo();
      expect(engine.exportScene().objects).toHaveLength(1);
      expect(engine.exportScene().chains[0]).toHaveLength(1);

      // Redo restores the second line point.
      engine.redo();
      expect(engine.exportScene().chains[0]).toHaveLength(2);

      // Clear solids shows undoable toast; clicking Undo restores the solid.
      engine.clearAll();
      expect(engine.exportScene().objects).toHaveLength(0);
      const undoBtn = toast.querySelector(
        "button.toast__action",
      ) as HTMLButtonElement | null;
      expect(undoBtn?.textContent).toBe("Undo");
      undoBtn?.click();
      expect(engine.exportScene().objects).toHaveLength(1);

      // Clear lines shows undoable toast; clicking Undo restores the chain.
      engine.clearLines();
      expect(engine.exportScene().chains).toHaveLength(0);
      (
        toast.querySelector("button.toast__action") as HTMLButtonElement | null
      )?.click();
      expect(engine.exportScene().chains).toHaveLength(1);

      // Delete hovered solid via Backspace, then undo via Ctrl+Z and redo via Cmd+Shift+Z.
      engine.selectObjectByIndex(null);
      internals.hovered = internals.spawnables[0];
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }),
      );
      expect(internals.spawnables).toHaveLength(0);

      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          ctrlKey: true,
          bubbles: true,
        }),
      );
      expect(internals.spawnables).toHaveLength(1);

      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Z",
          metaKey: true,
          shiftKey: true,
          bubbles: true,
        }),
      );
      expect(internals.spawnables).toHaveLength(0);

      // Ignored inside text inputs.
      const input = document.createElement("input");
      document.body.appendChild(input);
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          ctrlKey: true,
          bubbles: true,
        }),
      );
      expect(internals.spawnables).toHaveLength(0);
      input.remove();
    } finally {
      ctx.cleanup();
    }
  });
});
