// @vitest-environment jsdom
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  VR_SHAPES,
  VRHandLabEngine,
  type VrSceneData,
  type VrUiState,
} from "./vr-engine";
import {
  DEFAULT_COALESCE_WINDOW_MS,
  DEFAULT_HISTORY_LIMIT,
  SceneHistory,
} from "./sceneHistory";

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
  renderer: {
    xr: {
      setSession: ReturnType<typeof vi.fn>;
      setReferenceSpaceType: ReturnType<typeof vi.fn>;
    };
  };
  spawnables: THREE.Mesh[];
  camera: THREE.PerspectiveCamera;
  controls: { enabled: boolean; enableDamping: boolean } | null;
  selected: THREE.Mesh | null;
  geoCache: Partial<Record<string, THREE.BufferGeometry>>;
  chainGroup: THREE.Group;
  history: SceneHistory<unknown>;
  pushHistory: (
    snapshot?: unknown,
    silent?: boolean,
    coalesce?: { action: string; target: unknown },
  ) => void;
  ray: THREE.Raycaster;
  grabbed: THREE.Mesh | null;
  hovered: THREE.Mesh | null;
  presenting: boolean;
  controllers: THREE.Group[];
  lasers: THREE.Line[];
  hands: THREE.Group[];
  handModelsAttached: boolean;
  handModelsPromise: Promise<void> | null;
  loadXRHandModelFactory: () => Promise<{
    XRHandModelFactory: typeof import("three/addons/webxr/XRHandModelFactory.js").XRHandModelFactory;
  }>;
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
  Object.defineProperty(canvas, "clientWidth", {
    configurable: true,
    value: 800,
  });
  Object.defineProperty(canvas, "clientHeight", {
    configurable: true,
    value: 600,
  });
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
    const emitted = ctx.emit.mock.calls[0][0];
    expect(emitted.count).toBe(500);
    expect("objects" in emitted).toBe(false);
    expect(emitted.sceneVersion).toBe(1);
    expect(ctx.engine.getSceneObjects()).toHaveLength(500);
  });

  it("omits getSceneObjects() from emit() during unrelated UI updates and increments sceneVersion on solid, selection, and drag-drop mutations", () => {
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
      chains: [],
    };

    const summarySpy = vi.spyOn(ctx.engine, "getSceneObjects");
    expect(ctx.engine.importScene(data)).toBe(true);
    expect(summarySpy).toHaveBeenCalledTimes(0);

    let lastVersion = ctx.emit.mock.calls[0][0].sceneVersion;
    expect(lastVersion).toBeGreaterThan(0);
    ctx.emit.mockClear();

    // Unrelated UI updates must not call getSceneObjects() or bump sceneVersion.
    ctx.engine.setColor("#ef4444");
    ctx.engine.toggleGrid();
    ctx.engine.setShape("sphere");
    ctx.engine.setLineMode(true);
    ctx.engine.setLineMode(false);
    ctx.internals.onSessionStart();
    ctx.internals.onSessionEnd();

    expect(summarySpy).toHaveBeenCalledTimes(0);
    expect(ctx.emit).toHaveBeenCalledTimes(7);
    for (const [payload] of ctx.emit.mock.calls) {
      expect("objects" in payload).toBe(false);
      expect(payload.sceneVersion).toBe(lastVersion);
    }

    // Solid and selection mutations bump sceneVersion.
    const expectVersionBump = () => {
      const latest = ctx.emit.mock.calls.at(-1)?.[0];
      expect(latest).toBeDefined();
      expect(latest!.sceneVersion).toBeGreaterThan(lastVersion);
      lastVersion = latest!.sceneVersion;
    };

    ctx.engine.selectObjectByIndex(0);
    expectVersionBump();

    ctx.engine.nudgeSelectedOrCursor(0.35, 0, 0);
    expectVersionBump();

    // Dragging a grabbed solid and releasing pointer bumps sceneVersion and emits.
    const mesh = ctx.internals.spawnables[0];
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        clientX: 150,
        clientY: 200,
        bubbles: true,
      }),
    );
    ctx.internals.grabbed = mesh;
    ctx.emit.mockClear();
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: 500,
        clientY: 200,
        bubbles: true,
      }),
    );
    window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    expect(ctx.emit).toHaveBeenCalledTimes(1);
    expectVersionBump();

    ctx.engine.deleteSelected();
    expectVersionBump();

    ctx.engine.undo();
    expectVersionBump();

    ctx.engine.clearAll();
    expectVersionBump();

    expect(summarySpy).toHaveBeenCalledTimes(0);
    expect(ctx.engine.getSceneObjects()).toHaveLength(0);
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

function stubNavigatorXR(
  requestSession: (
    mode: string,
    opts?: { optionalFeatures?: string[]; requiredFeatures?: string[] },
  ) => Promise<XRSession>,
): () => void {
  const original = Object.getOwnPropertyDescriptor(navigator, "xr");
  Object.defineProperty(navigator, "xr", {
    configurable: true,
    value: { requestSession },
  });
  return () => {
    if (original) {
      Object.defineProperty(navigator, "xr", original);
    } else {
      delete (navigator as Navigator & { xr?: unknown }).xr;
    }
  };
}

function makeFakeSession() {
  return {
    enabledFeatures: ["local-floor", "hand-tracking"],
    end: vi.fn(async () => undefined),
  } as unknown as XRSession & {
    enabledFeatures: string[];
    end: ReturnType<typeof vi.fn>;
  };
}

describe("VRHandLabEngine lazy XRHandModelFactory loading", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("does not attach hand models during constructor mount", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    expect(ctx.internals.hands).toHaveLength(2);
    expect(ctx.internals.hands[0].children).toHaveLength(0);
    expect(ctx.internals.hands[1].children).toHaveLength(0);
    expect(ctx.internals.handModelsAttached).toBe(false);
    expect(ctx.internals.handModelsPromise).toBeNull();
  });

  it("loads XRHandModelFactory once before setSession and does not duplicate models on repeated enterVR calls", async () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    const session1 = makeFakeSession();
    const session2 = makeFakeSession();
    const requestSession = vi
      .fn()
      .mockResolvedValueOnce(session1)
      .mockResolvedValueOnce(session2);
    cleanups.push(stubNavigatorXR(requestSession));

    const events: string[] = [];
    const setPathCalls: string[] = [];
    const createHandModelCalls: Array<{ hand: THREE.Group; profile?: string }> =
      [];
    let factoryInstances = 0;

    class FakeXRHandModelFactory {
      constructor() {
        factoryInstances++;
      }
      setPath(path: string) {
        setPathCalls.push(path);
        return this;
      }
      createHandModel(hand: THREE.Group, profile?: string) {
        events.push(`createHandModel:${profile}`);
        createHandModelCalls.push({ hand, profile });
        return new THREE.Group();
      }
    }

    const loadSpy = vi
      .spyOn(ctx.internals, "loadXRHandModelFactory")
      .mockImplementation(async () => {
        events.push("loadFactory");
        return {
          XRHandModelFactory:
            FakeXRHandModelFactory as unknown as typeof import("three/addons/webxr/XRHandModelFactory.js").XRHandModelFactory,
        };
      });

    ctx.internals.renderer.xr.setSession.mockImplementation(async () => {
      events.push("setSession");
    });

    const ok1 = await ctx.engine.enterVR();
    expect(ok1).toBe(true);
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(factoryInstances).toBe(1);
    expect(setPathCalls).toEqual(["/models/hand/"]);
    expect(createHandModelCalls).toHaveLength(2);
    expect(createHandModelCalls[0]).toEqual({
      hand: ctx.internals.hands[0],
      profile: "mesh",
    });
    expect(createHandModelCalls[1]).toEqual({
      hand: ctx.internals.hands[1],
      profile: "mesh",
    });
    expect(ctx.internals.hands[0].children).toHaveLength(1);
    expect(ctx.internals.hands[1].children).toHaveLength(1);
    expect(events).toEqual([
      "loadFactory",
      "createHandModel:mesh",
      "createHandModel:mesh",
      "setSession",
    ]);

    const ok2 = await ctx.engine.enterVR();
    expect(ok2).toBe(true);
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(factoryInstances).toBe(1);
    expect(ctx.internals.hands[0].children).toHaveLength(1);
    expect(ctx.internals.hands[1].children).toHaveLength(1);
  });

  it("skips hand model attachment and ends the pending session when disposed mid-load", async () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    const session = makeFakeSession();
    cleanups.push(stubNavigatorXR(vi.fn(async () => session)));

    let resolveImport!: (mod: {
      XRHandModelFactory: typeof import("three/addons/webxr/XRHandModelFactory.js").XRHandModelFactory;
    }) => void;
    const importStarted = new Promise<void>((resolve) => {
      vi.spyOn(ctx.internals, "loadXRHandModelFactory").mockImplementation(
        () => {
          resolve();
          return new Promise((res) => {
            resolveImport = res;
          });
        },
      );
    });

    const enterPromise = ctx.engine.enterVR();
    await importStarted;

    ctx.engine.dispose();

    let factoryConstructed = false;
    class FakeXRHandModelFactory {
      constructor() {
        factoryConstructed = true;
      }
      setPath() {
        return this;
      }
      createHandModel() {
        return new THREE.Group();
      }
    }
    resolveImport({
      XRHandModelFactory:
        FakeXRHandModelFactory as unknown as typeof import("three/addons/webxr/XRHandModelFactory.js").XRHandModelFactory,
    });

    const ok = await enterPromise;
    expect(ok).toBe(false);
    expect(factoryConstructed).toBe(false);
    expect(ctx.internals.hands[0].children).toHaveLength(0);
    expect(ctx.internals.hands[1].children).toHaveLength(0);
    expect(ctx.internals.renderer.xr.setSession).not.toHaveBeenCalled();
    expect(session.end).toHaveBeenCalledTimes(1);
  });

  it("ends the pending session without loading hand models if disposed while requestVRSession is pending", async () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    const session = makeFakeSession();
    let resolveSession!: (s: XRSession) => void;
    cleanups.push(
      stubNavigatorXR(
        () =>
          new Promise<XRSession>((resolve) => {
            resolveSession = resolve;
          }),
      ),
    );

    const loadSpy = vi.spyOn(ctx.internals, "loadXRHandModelFactory");

    const enterPromise = ctx.engine.enterVR();
    ctx.engine.dispose();
    resolveSession(session);

    const ok = await enterPromise;
    expect(ok).toBe(false);
    expect(loadSpy).not.toHaveBeenCalled();
    expect(ctx.internals.renderer.xr.setSession).not.toHaveBeenCalled();
    expect(session.end).toHaveBeenCalledTimes(1);
  });

  it("completes enterVR if dynamic import rejects and retries on a later session", async () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    const session1 = makeFakeSession();
    const session2 = makeFakeSession();
    cleanups.push(
      stubNavigatorXR(
        vi.fn().mockResolvedValueOnce(session1).mockResolvedValueOnce(session2),
      ),
    );

    const loadSpy = vi
      .spyOn(ctx.internals, "loadXRHandModelFactory")
      .mockRejectedValueOnce(new Error("chunk load failed"));

    const ok1 = await ctx.engine.enterVR();
    expect(ok1).toBe(true);
    expect(ctx.internals.renderer.xr.setSession).toHaveBeenCalledTimes(1);
    expect(ctx.internals.renderer.xr.setSession).toHaveBeenCalledWith(session1);
    expect(ctx.internals.hands[0].children).toHaveLength(0);
    expect(ctx.internals.hands[1].children).toHaveLength(0);
    expect(ctx.internals.handModelsAttached).toBe(false);
    expect(ctx.internals.handModelsPromise).toBeNull();

    // Subsequent session retries using the real dynamic import and attaches models.
    const ok2 = await ctx.engine.enterVR();
    expect(ok2).toBe(true);
    expect(loadSpy).toHaveBeenCalledTimes(2);
    expect(ctx.internals.renderer.xr.setSession).toHaveBeenCalledTimes(2);
    expect(ctx.internals.hands[0].children).toHaveLength(1);
    expect(ctx.internals.hands[1].children).toHaveLength(1);
    expect(ctx.internals.handModelsAttached).toBe(true);
  });
  it("coalesces 30 consecutive nudges into 1 snapshot and resets on window expiry, solid switch, or intervening edit", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    let now = 1000;
    ctx.internals.history = new SceneHistory(DEFAULT_HISTORY_LIMIT, {
      coalesceWindowMs: DEFAULT_COALESCE_WINDOW_MS,
      now: () => now,
    });

    ctx.engine.placeCurrentShape();
    const startX = ctx.internals.spawnables[0].position.x;
    const baseCount = ctx.internals.history.undoCount;
    const exportSpy = vi.spyOn(ctx.engine, "exportScene");

    for (let i = 0; i < 30; i++) {
      now += 30;
      ctx.engine.nudgeSelectedOrCursor(0.05, 0, 0);
    }

    expect(exportSpy).toHaveBeenCalledTimes(1);
    expect(ctx.internals.history.undoCount).toBe(baseCount + 1);
    expect(ctx.internals.spawnables[0].position.x).toBeCloseTo(startX + 1.5, 4);

    ctx.engine.undo();
    expect(ctx.internals.spawnables[0].position.x).toBeCloseTo(startX, 4);

    // Place a second solid, nudge first, expire window, switch solid, intervening edit.
    ctx.engine.placeCurrentShape();
    ctx.engine.selectObjectByIndex(0);
    const countBefore = ctx.internals.history.undoCount;
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    now += 50;
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    expect(ctx.internals.history.undoCount).toBe(countBefore + 1);

    now += DEFAULT_COALESCE_WINDOW_MS;
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    expect(ctx.internals.history.undoCount).toBe(countBefore + 2);

    ctx.engine.selectObjectByIndex(1);
    now += 10;
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    expect(ctx.internals.history.undoCount).toBe(countBefore + 3);

    ctx.engine.placeCurrentShape();
    now += 10;
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    expect(ctx.internals.history.undoCount).toBe(countBefore + 5);
  });

  it("gates pushHistory emit on canUndo/canRedo flips and fires exactly 1 emit per placeCurrentShape, nudgeSelectedOrCursor, and deleteSelected", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    // 1. placeCurrentShape: 1 emit, sceneVersion incremented once, onCount called before emit.
    const callOrder: string[] = [];
    ctx.onCount.mockImplementation(() => callOrder.push("onCount"));
    ctx.emit.mockImplementation(() => callOrder.push("emit"));

    ctx.engine.placeCurrentShape();
    expect(ctx.emit).toHaveBeenCalledTimes(1);
    expect(ctx.onCount).toHaveBeenCalledTimes(1);
    expect(ctx.onCount).toHaveBeenCalledWith(1);
    expect(callOrder).toEqual(["onCount", "emit"]);
    const afterPlace = ctx.emit.mock.calls[0][0];
    expect(afterPlace.count).toBe(1);
    expect(afterPlace.sceneVersion).toBe(1);
    expect(afterPlace.canUndo).toBe(true);

    // 2. nudgeSelectedOrCursor: 1 emit.
    ctx.emit.mockClear();
    ctx.engine.nudgeSelectedOrCursor(0.2, 0, 0);
    expect(ctx.emit).toHaveBeenCalledTimes(1);
    expect(ctx.emit.mock.calls[0][0].sceneVersion).toBe(2);

    // 3. deleteSelected: 1 emit.
    ctx.emit.mockClear();
    expect(ctx.engine.deleteSelected()).toBe(true);
    expect(ctx.emit).toHaveBeenCalledTimes(1);
    expect(ctx.emit.mock.calls[0][0].count).toBe(0);
    expect(ctx.emit.mock.calls[0][0].sceneVersion).toBe(3);

    // 4. pushHistory emit gating when non-silent:
    ctx.internals.history.clear();
    ctx.emit.mockClear();

    // canUndo false -> true: emits once.
    ctx.internals.pushHistory();
    expect(ctx.emit).toHaveBeenCalledTimes(1);

    // canUndo stays true, canRedo stays false: 0 emits.
    ctx.emit.mockClear();
    ctx.internals.pushHistory();
    expect(ctx.emit).toHaveBeenCalledTimes(0);

    // Undo sets canRedo = true; next non-silent pushHistory flips canRedo true -> false: emits once.
    ctx.engine.undo();
    ctx.emit.mockClear();
    ctx.internals.pushHistory();
    expect(ctx.emit).toHaveBeenCalledTimes(1);
  });
  it("supports all 15 desktop solids with exact geometry and zero fallback substitution", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    expect(VR_SHAPES).toHaveLength(15);
    const desktopOnly = [
      "prism",
      "pyramid",
      "dome",
      "hexPrism",
      "triPrism",
    ] as const;
    for (const s of desktopOnly) {
      expect(VR_SHAPES).toContain(s);
    }

    const data: VrSceneData = {
      version: 1,
      objects: desktopOnly.map((s, i) => ({
        s,
        c: "#2563eb",
        p: [i * 0.5 - 1, 0.3, -1.5],
        r: [0, 0, 0],
      })),
      chains: [],
    };

    expect(ctx.engine.importScene(data)).toBe(true);
    expect(ctx.toast.textContent).not.toContain("nearest headset solid");

    const exported = ctx.engine.exportScene();
    expect(exported.objects.map((o) => o.s)).toEqual([...desktopOnly]);
    for (const s of desktopOnly) {
      expect(ctx.internals.geoCache[s]).toBeInstanceOf(THREE.BufferGeometry);
    }
  });

  it("supports silent importScene for automatic working-draft hydration", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    const data: VrSceneData = {
      version: 1,
      objects: [
        { s: "prism", c: "#2563eb", p: [-0.5, 0.2, -1.5], r: [0, 0, 0] },
        { s: "pyramid", c: "#2563eb", p: [0.5, 0.2, -1.5], r: [0, 0, 0] },
      ],
      chains: [],
    };

    expect(ctx.engine.importScene(data, { silent: true })).toBe(true);
    expect(ctx.internals.spawnables).toHaveLength(2);
    expect(ctx.toast.textContent).toBe("");
    expect(ctx.emit.mock.calls.at(-1)?.[0].canUndo).toBe(false);
  });
});

const loadableManifestPath = join(
  process.cwd(),
  ".next/react-loadable-manifest.json",
);

if (existsSync(loadableManifestPath)) {
  describe("HandLabVR startup bundle regression", () => {
    it("splits XRHandModelFactory and GLTFLoader out of the initial HandLabVR chunk group", () => {
      const manifest = JSON.parse(
        readFileSync(loadableManifestPath, "utf8"),
      ) as Record<string, { files?: string[] }>;
      const vrEntry = Object.entries(manifest).find(([k]) =>
        k.includes("HandLabVR"),
      );
      expect(
        vrEntry,
        "HandLabVR entry missing from .next/react-loadable-manifest.json",
      ).toBeDefined();
      const handFactoryEntry = Object.entries(manifest).find(([k]) =>
        k.includes("XRHandModelFactory"),
      );
      expect(
        handFactoryEntry,
        "XRHandModelFactory lazy chunk entry missing from .next/react-loadable-manifest.json",
      ).toBeDefined();

      const vrFiles = (vrEntry?.[1].files ?? []).filter((f) =>
        f.endsWith(".js"),
      );
      const handFactoryFiles = (handFactoryEntry?.[1].files ?? []).filter((f) =>
        f.endsWith(".js"),
      );
      expect(vrFiles.length).toBeGreaterThan(0);
      expect(handFactoryFiles.length).toBeGreaterThan(0);

      // The lazy XRHandModelFactory chunk(s) must not be part of HandLabVR's startup group.
      const overlap = handFactoryFiles.filter((f) => vrFiles.includes(f));
      expect(
        overlap,
        `XRHandModelFactory chunk(s) loaded eagerly with HandLabVR: ${overlap.join(", ")}`,
      ).toHaveLength(0);

      // GLTFLoader must not appear in any initial HandLabVR chunk.
      const offenders = vrFiles.filter((f) => {
        const src = readFileSync(join(process.cwd(), ".next", f), "utf8");
        return src.includes("GLTFLoader");
      });
      expect(
        offenders,
        `GLTFLoader found in initial HandLabVR chunks: ${offenders.join(", ")}`,
      ).toHaveLength(0);
    });
  });
} else {
  describe.skip("HandLabVR startup bundle regression (requires a production build)", () => {
    it("requires a production build", () => {});
  });
}

describe("VRHandLabEngine OrbitDragCoordinator integration", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("locks OrbitControls while left-dragging a spawnable solid so the camera stays fixed, then unlocks on pointerup", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    ctx.internals.controls!.enableDamping = false;
    ctx.engine.importScene({
      version: 1,
      objects: [{ s: "cube", c: "#2563eb", p: [0, 0.4, 0], r: [0, 0, 0] }],
      chains: [],
    });
    const solid = ctx.internals.spawnables[0];
    const startX = solid.position.x;
    const camStart = ctx.internals.camera.position.clone();
    const quatStart = ctx.internals.camera.quaternion.clone();

    // Left-press directly over the centered solid grabs it and locks OrbitControls.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: window.innerWidth / 2,
        clientY: window.innerHeight / 2,
        bubbles: true,
      }),
    );
    expect(ctx.internals.grabbed).toBe(solid);
    expect(ctx.internals.controls!.enabled).toBe(false);

    // Drag moves the solid while the camera transform stays fixed.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: window.innerWidth / 2 + 150,
        clientY: window.innerHeight / 2,
        bubbles: true,
      }),
    );
    ctx.internals.tick();

    expect(solid.position.x).not.toBeCloseTo(startX, 2);
    expect(ctx.internals.camera.position.x).toBeCloseTo(camStart.x, 6);
    expect(ctx.internals.camera.position.y).toBeCloseTo(camStart.y, 6);
    expect(ctx.internals.camera.position.z).toBeCloseTo(camStart.z, 6);
    expect(ctx.internals.camera.quaternion.x).toBeCloseTo(quatStart.x, 6);
    expect(ctx.internals.camera.quaternion.y).toBeCloseTo(quatStart.y, 6);
    expect(ctx.internals.camera.quaternion.z).toBeCloseTo(quatStart.z, 6);
    expect(ctx.internals.camera.quaternion.w).toBeCloseTo(quatStart.w, 6);

    window.dispatchEvent(
      new MouseEvent("pointerup", { button: 0, bubbles: true }),
    );
    expect(ctx.internals.controls!.enabled).toBe(true);
    expect(ctx.internals.grabbed).toBeNull();
  });

  it("orbits on empty-canvas left drag without placing a shape, while quick left click places a shape", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    ctx.internals.controls!.enableDamping = false;
    const camStartX = ctx.internals.camera.position.x;

    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: 400,
        clientY: 300,
        bubbles: true,
      }),
    );
    expect(ctx.internals.controls!.enabled).toBe(true);

    ctx.canvas.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: 560,
        clientY: 300,
        bubbles: true,
      }),
    );
    ctx.internals.tick();
    window.dispatchEvent(
      new MouseEvent("pointerup", { button: 0, bubbles: true }),
    );

    expect(ctx.internals.camera.position.x).not.toBeCloseTo(camStartX, 3);
    expect(ctx.internals.spawnables).toHaveLength(0);

    // Quick left click on empty canvas still places a shape.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: 400,
        clientY: 300,
        bubbles: true,
      }),
    );
    window.dispatchEvent(
      new MouseEvent("pointerup", { button: 0, bubbles: true }),
    );
    expect(ctx.internals.spawnables).toHaveLength(1);
  });

  it("ignores right-click and middle-click presses so they never place, select, or grab shapes", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    for (const button of [1, 2]) {
      ctx.canvas.dispatchEvent(
        new MouseEvent("pointerdown", {
          button,
          clientX: 400,
          clientY: 300,
          bubbles: true,
        }),
      );
      expect(ctx.internals.controls!.enabled).toBe(true);
      expect(ctx.internals.grabbed).toBeNull();
      window.dispatchEvent(
        new MouseEvent("pointerup", { button, bubbles: true }),
      );
    }

    expect(ctx.internals.spawnables).toHaveLength(0);
    expect(ctx.internals.selected).toBeNull();
  });

  it("unlocks OrbitControls on pointercancel/blur in desktop preview, but keeps it locked while presenting in WebXR", () => {
    const ctx = makeEngine();
    cleanups.push(ctx.cleanup);

    ctx.engine.importScene({
      version: 1,
      objects: [{ s: "cube", c: "#2563eb", p: [0, 0.4, 0], r: [0, 0, 0] }],
      chains: [],
    });

    // pointercancel mid-drag unlocks controls in desktop preview.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: window.innerWidth / 2,
        clientY: window.innerHeight / 2,
        bubbles: true,
      }),
    );
    expect(ctx.internals.grabbed).not.toBeNull();
    expect(ctx.internals.controls!.enabled).toBe(false);

    ctx.canvas.dispatchEvent(new Event("pointercancel", { bubbles: true }));
    expect(ctx.internals.controls!.enabled).toBe(true);
    expect(ctx.internals.grabbed).toBeNull();
    expect(ctx.internals.spawnables).toHaveLength(1);

    // window blur mid-drag unlocks controls in desktop preview.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: window.innerWidth / 2,
        clientY: window.innerHeight / 2,
        bubbles: true,
      }),
    );
    expect(ctx.internals.controls!.enabled).toBe(false);
    window.dispatchEvent(new Event("blur"));
    expect(ctx.internals.controls!.enabled).toBe(true);
    expect(ctx.internals.grabbed).toBeNull();

    // Entering WebXR locks controls; pointercancel and blur must not unlock them.
    ctx.internals.onSessionStart();
    expect(ctx.internals.controls!.enabled).toBe(false);
    ctx.canvas.dispatchEvent(new Event("pointercancel", { bubbles: true }));
    window.dispatchEvent(new Event("blur"));
    expect(ctx.internals.controls!.enabled).toBe(false);

    // Exiting WebXR restores OrbitControls cleanly.
    ctx.internals.onSessionEnd();
    expect(ctx.internals.controls!.enabled).toBe(true);
  });
});
