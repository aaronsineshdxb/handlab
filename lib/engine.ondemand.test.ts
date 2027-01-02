// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HandLabEngine, type HudNodes } from "./engine";
import { HandLabFallbackEngine } from "./fallback2d";
import { perf } from "./perf/recorder";
import { VRHandLabEngine, type VrUiState } from "./vr-engine";

// Stub WebGLRenderer so HandLabEngine and VRHandLabEngine can run in jsdom without a GPU.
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
    localClippingEnabled = false;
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
    triggerXrFrame() {
      this.loop?.();
    }
    getActiveLoop() {
      return this.loop;
    }
  }
  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
  };
});

interface RafHarness {
  now: number;
  pendingCount: () => number;
  stepFrame: (dtMs?: number) => boolean;
  advanceMs: (totalMs: number, stepMs?: number) => number;
  advanceIdle: (ms: number) => void;
  restore: () => void;
}

function installRafHarness(startMs = 1000): RafHarness {
  let now = startMs;
  let nextId = 1;
  const queue = new Map<number, FrameRequestCallback>();
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const perfSpy = vi.spyOn(performance, "now").mockImplementation(() => now);

  globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id: number) => {
    queue.delete(id);
  };

  const stepFrame = (dtMs = 16): boolean => {
    if (queue.size === 0) return false;
    now += dtMs;
    const batch = Array.from(queue.entries());
    queue.clear();
    for (const [, cb] of batch) {
      cb(now);
    }
    return true;
  };

  return {
    get now() {
      return now;
    },
    set now(v: number) {
      now = v;
    },
    pendingCount: () => queue.size,
    stepFrame,
    advanceMs(totalMs: number, stepMs = 16): number {
      let ran = 0;
      const steps = Math.ceil(totalMs / stepMs);
      for (let i = 0; i < steps; i++) {
        if (stepFrame(stepMs)) ran++;
        else now += stepMs;
      }
      return ran;
    },
    advanceIdle(ms: number) {
      now += ms;
    },
    restore() {
      queue.clear();
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
      perfSpy.mockRestore();
    },
  };
}

function makeHud(): { hud: HudNodes; meter: HTMLDivElement } {
  const meter = document.createElement("div");
  meter.setAttribute("role", "meter");
  meter.setAttribute("aria-valuemin", "-4");
  meter.setAttribute("aria-valuemax", "4");
  meter.setAttribute("aria-valuenow", "0");
  const depthi = document.createElement("i");
  meter.append(depthi);

  const el = () => document.createElement("span");
  const hud: HudNodes = {
    "d-hand": el(),
    "t-hand": el(),
    "t-pinch": el(),
    "t-xyz": el(),
    "t-count": el(),
    "t-model": el(),
    "t-fps": el(),
    "t-detect": el(),
    "t-pr": el(),
    "t-z": el(),
    depthi,
  };
  return { hud, meter };
}

function mockCanvas2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const mockCtx = new Proxy(
    {
      measureText: () => ({ width: 10 }),
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop as keyof typeof target];
        return vi.fn();
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  vi.spyOn(canvas, "getContext").mockReturnValue(mockCtx);
  return mockCtx;
}

function makeWebGLEngine() {
  const canvas = document.createElement("canvas");
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  Object.defineProperty(canvas, "clientHeight", {
    configurable: true,
    value: 600,
  });
  Object.defineProperty(canvas, "clientWidth", {
    configurable: true,
    value: 800,
  });
  const skel = document.createElement("canvas");
  mockCanvas2d(skel);
  const video = document.createElement("video");
  const cursor2d = document.createElement("div");
  const toast = document.createElement("div");
  const { hud } = makeHud();
  document.body.append(canvas, skel, cursor2d, toast);
  const engine = new HandLabEngine({
    canvas,
    video,
    skel,
    cursor2d,
    toast,
    hud,
    emit: vi.fn(),
  });
  return {
    engine,
    canvas,
    hud,
    cleanup() {
      engine.dispose();
      canvas.remove();
      skel.remove();
      cursor2d.remove();
      toast.remove();
    },
  };
}

function makeFallbackEngine() {
  const canvas = document.createElement("canvas");
  const skel = document.createElement("canvas");
  mockCanvas2d(canvas);
  mockCanvas2d(skel);
  const video = document.createElement("video");
  const cursor2d = document.createElement("div");
  const toast = document.createElement("div");
  const { hud } = makeHud();
  document.body.append(canvas, skel, cursor2d, toast);
  const engine = new HandLabFallbackEngine({
    canvas,
    video,
    skel,
    cursor2d,
    toast,
    hud,
    emit: vi.fn(),
  });
  return {
    engine,
    canvas,
    hud,
    cleanup() {
      engine.dispose();
      canvas.remove();
      skel.remove();
      cursor2d.remove();
      toast.remove();
    },
  };
}

function makeVrEngine() {
  const canvas = document.createElement("canvas");
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  Object.defineProperty(canvas, "clientHeight", {
    configurable: true,
    value: 600,
  });
  Object.defineProperty(canvas, "clientWidth", {
    configurable: true,
    value: 800,
  });
  const toast = document.createElement("div");
  document.body.append(canvas, toast);
  const engine = new VRHandLabEngine({
    canvas,
    toast,
    emit: vi.fn<(s: VrUiState) => void>(),
  });
  return {
    engine,
    canvas,
    cleanup() {
      engine.dispose();
      canvas.remove();
      toast.remove();
    },
  };
}

describe("Event-driven on-demand rendering across all three engines", () => {
  let raf: RafHarness;
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    perf.reset();
    raf = installRafHarness(1000);
  });

  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
    raf.restore();
    perf.reset();
  });

  it("HandLabEngine produces 0 renders, 0 snap/hover scans, and 0 HUD updates during a 2s idle window", () => {
    const ctx = makeWebGLEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      renderer: { render: ReturnType<typeof vi.fn> };
      findSnapTarget: () => unknown;
      nearestTo: () => unknown;
      setText: (id: string, txt: string) => void;
    };

    // Initial paint rendered once and settled immediately with no pending rAF.
    expect(internals.renderer.render).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(0);

    internals.renderer.render.mockClear();
    const snapSpy = vi.spyOn(internals, "findSnapTarget");
    const nearestSpy = vi.spyOn(internals, "nearestTo");
    const setTextSpy = vi.spyOn(internals, "setText");

    // Advance 2 full seconds untouched.
    const framesRan = raf.advanceMs(2000, 16);
    expect(framesRan).toBe(0);
    expect(internals.renderer.render).toHaveBeenCalledTimes(0);
    expect(snapSpy).toHaveBeenCalledTimes(0);
    expect(nearestSpy).toHaveBeenCalledTimes(0);
    expect(setTextSpy).toHaveBeenCalledTimes(0);
  });

  it("HandLabEngine keeps the depth meter and drop line on the cursor", () => {
    const ctx = makeWebGLEngine();
    cleanups.push(ctx.cleanup);
    const { dropLine } = ctx.engine as unknown as {
      dropLine: {
        geometry: { attributes: { position: { getZ: (i: number) => number } } };
      };
    };

    for (const [dz, text, width] of [
      [2, "2.0", 75],
      [-4, "-2.0", 25],
    ] as const) {
      ctx.engine.nudgeSelectedOrCursor(0, 0, dz);
      raf.advanceMs(3000, 16);
      expect(ctx.hud["t-z"].textContent).toBe(text);
      expect(parseFloat(ctx.hud.depthi.style.width)).toBe(width);
      expect(dropLine.geometry.attributes.position.getZ(0)).toBeCloseTo(
        Number(text),
        3,
      );
    }
  });

  it("HandLabEngine in reducedMotion renders a single frame per input event and stops scheduling rAF", () => {
    const ctx = makeWebGLEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      reducedMotion: boolean;
      controls: { enableDamping: boolean };
      renderer: { render: ReturnType<typeof vi.fn> };
    };
    internals.reducedMotion = true;
    internals.controls.enableDamping = false;
    internals.renderer.render.mockClear();

    window.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: 420,
        clientY: 260,
        bubbles: true,
      }),
    );

    expect(raf.pendingCount()).toBe(1);
    expect(raf.stepFrame(16)).toBe(true);
    expect(internals.renderer.render).toHaveBeenCalledTimes(1);
    // Settled after one frame — no further rAF scheduled.
    expect(raf.pendingCount()).toBe(0);
    expect(raf.advanceMs(500, 16)).toBe(0);
    expect(internals.renderer.render).toHaveBeenCalledTimes(1);
  });

  it("HandLabEngine orbit damping renders smoothly until below epsilon, then stops", () => {
    const ctx = makeWebGLEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      reducedMotion: boolean;
      controls: {
        enableDamping: boolean;
        _rotateLeft?: (angle: number) => void;
        update: () => boolean;
      };
      renderer: { render: ReturnType<typeof vi.fn> };
    };
    internals.reducedMotion = false;
    internals.controls.enableDamping = true;
    internals.renderer.render.mockClear();

    // Simulate an orbit impulse via OrbitControls internal rotation + update
    // (same path as pointer drag with damping enabled).
    internals.controls._rotateLeft?.(0.35);
    internals.controls.update();

    expect(raf.pendingCount()).toBe(1);
    // Damping should run multiple frames as velocity decays, then settle < 250 frames.
    const frames = raf.advanceMs(4000, 16);
    expect(frames).toBeGreaterThan(5);
    expect(frames).toBeLessThan(240);
    expect(raf.pendingCount()).toBe(0);

    // After settling, further idle time triggers 0 renders.
    internals.renderer.render.mockClear();
    expect(raf.advanceMs(2000, 16)).toBe(0);
    expect(internals.renderer.render).toHaveBeenCalledTimes(0);
  });

  it("HandLabEngine waking from a 5-second idle pause does not spike perf.render or lower prNow", () => {
    const ctx = makeWebGLEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      prNow: number;
      prTick: number;
      isIPad: boolean;
      renderer: { render: ReturnType<typeof vi.fn> };
    };
    const initialPr = internals.prNow;
    perf.reset();

    // Simulate a 5-second idle pause.
    raf.advanceIdle(5000);

    // Set prTick right before threshold so nextPixelRatio runs on wakeup frame.
    internals.prTick = internals.isIPad ? 59 : 119;

    // Wake the engine with a state mutation.
    ctx.engine.toggleGrid();
    expect(raf.stepFrame(16)).toBe(true);

    const snap = perf.snapshot();
    expect(snap.frames.count).toBe(1);
    expect(snap.frames.max).toBeLessThan(50);
    expect(internals.prNow).toBe(initialPr);
  });

  it("VRHandLabEngine desktop preview idles at 0Hz, avoids setAnimationLoop, and switches cleanly for WebXR", () => {
    const ctx = makeVrEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      renderer: {
        render: ReturnType<typeof vi.fn>;
        setAnimationLoop: ReturnType<typeof vi.fn>;
        triggerXrFrame: () => void;
        getActiveLoop: () => (() => void) | null;
      };
      onSessionStart: () => void;
      onSessionEnd: () => void;
    };

    // Desktop preview must NOT claim setAnimationLoop on startup.
    expect(internals.renderer.setAnimationLoop).not.toHaveBeenCalled();
    expect(internals.renderer.render).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(0);

    // 2 seconds untouched in desktop preview -> 0 renders.
    internals.renderer.render.mockClear();
    expect(raf.advanceMs(2000, 16)).toBe(0);
    expect(internals.renderer.render).toHaveBeenCalledTimes(0);

    // Desktop input wakes one on-demand frame, then settles back to 0Hz.
    ctx.engine.toggleGrid();
    expect(raf.pendingCount()).toBe(1);
    expect(raf.stepFrame(16)).toBe(true);
    expect(internals.renderer.render).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(0);

    // Entering WebXR hands loop ownership to renderer.setAnimationLoop.
    internals.onSessionStart();
    expect(internals.renderer.setAnimationLoop).toHaveBeenCalledTimes(1);
    expect(internals.renderer.getActiveLoop()).toBeTypeOf("function");

    internals.renderer.render.mockClear();
    internals.renderer.triggerXrFrame();
    internals.renderer.triggerXrFrame();
    expect(internals.renderer.render).toHaveBeenCalledTimes(2);

    // Exiting WebXR clears setAnimationLoop and returns to on-demand desktop preview.
    internals.onSessionEnd();
    expect(internals.renderer.getActiveLoop()).toBeNull();
    expect(raf.pendingCount()).toBe(1);

    internals.renderer.render.mockClear();
    expect(raf.stepFrame(16)).toBe(true);
    expect(internals.renderer.render).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(0);
    expect(raf.advanceMs(2000, 16)).toBe(0);
    expect(internals.renderer.render).toHaveBeenCalledTimes(1);
  });

  it("HandLabFallbackEngine produces 0 draws, 0 findSnap scans, and 0 HUD updates during 2s idle and avoids 5s perf spike", () => {
    const ctx = makeFallbackEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      draw: () => void;
      findSnap: (p: { x: number; y: number }) => unknown;
      setText: (id: string, txt: string) => void;
    };

    // Initial paint settled with no pending rAF.
    expect(raf.pendingCount()).toBe(0);

    const drawSpy = vi.spyOn(internals, "draw");
    const snapSpy = vi.spyOn(internals, "findSnap");
    const setTextSpy = vi.spyOn(internals, "setText");

    // 2 seconds untouched -> 0 draws, 0 findSnap, 0 HUD writes.
    expect(raf.advanceMs(2000, 16)).toBe(0);
    expect(drawSpy).toHaveBeenCalledTimes(0);
    expect(snapSpy).toHaveBeenCalledTimes(0);
    expect(setTextSpy).toHaveBeenCalledTimes(0);

    // Enable line mode + spin: spin runs continuously, but stationary cursor
    // should not re-run findSnap or HUD formatting on every frame.
    ctx.engine.setLineMode(true);
    ctx.engine.toggleSpin();
    expect(raf.stepFrame(16)).toBe(true);
    const snapsAfterFirst = snapSpy.mock.calls.length;
    const hudAfterFirst = setTextSpy.mock.calls.length;
    expect(raf.advanceMs(320, 16)).toBeGreaterThan(10);
    expect(snapSpy.mock.calls.length).toBe(snapsAfterFirst);
    expect(setTextSpy.mock.calls.length).toBe(hudAfterFirst);

    // Disable spin -> settles back to 0Hz.
    ctx.engine.toggleSpin();
    expect(raf.stepFrame(16)).toBe(true);
    expect(raf.pendingCount()).toBe(0);

    // 5-second idle pause -> wakeup does not push 5000ms into perf.render.
    perf.reset();
    raf.advanceIdle(5000);
    ctx.engine.toggleGrid();
    expect(raf.stepFrame(16)).toBe(true);
    const snap = perf.snapshot();
    expect(snap.frames.count).toBe(1);
    expect(snap.frames.max).toBeLessThan(50);
  });
});

describe("HandLabEngine OrbitDragCoordinator integration", () => {
  let raf: RafHarness;
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    perf.reset();
    raf = installRafHarness(1000);
  });

  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
    raf.restore();
    perf.reset();
  });

  it("locks OrbitControls while left-dragging a solid so the camera stays fixed, then unlocks on pointerup", () => {
    const ctx = makeWebGLEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      reducedMotion: boolean;
      camera: {
        position: { x: number; y: number; z: number; clone: () => unknown };
        quaternion: { x: number; y: number; z: number; w: number };
      };
      controls: { enabled: boolean; enableDamping: boolean };
      cursor: { position: { set: (x: number, y: number, z: number) => void } };
      target: { set: (x: number, y: number, z: number) => void };
      spawnables: Array<{ position: { x: number; y: number; z: number } }>;
      grabbed: unknown;
    };
    internals.reducedMotion = true;
    internals.controls.enableDamping = false;

    // Place a solid at the cursor origin.
    internals.cursor.position.set(0, 0, 0);
    internals.target.set(0, 0, 0);
    ctx.engine.placeCurrentShape();
    expect(internals.spawnables).toHaveLength(1);
    const solid = internals.spawnables[0];
    const solidStartX = solid.position.x;
    const camStart = {
      x: internals.camera.position.x,
      y: internals.camera.position.y,
      z: internals.camera.position.z,
      qx: internals.camera.quaternion.x,
      qy: internals.camera.quaternion.y,
      qz: internals.camera.quaternion.z,
      qw: internals.camera.quaternion.w,
    };

    // Left-click down on the solid locks OrbitControls before it starts orbiting.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: window.innerWidth / 2,
        clientY: window.innerHeight / 2,
        bubbles: true,
      }),
    );
    expect(internals.grabbed).toBe(solid);
    expect(internals.controls.enabled).toBe(false);

    // Drag across the canvas: solid moves, camera remains completely fixed.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: window.innerWidth / 2 + 140,
        clientY: window.innerHeight / 2 - 40,
        bubbles: true,
      }),
    );
    raf.stepFrame(16);

    expect(solid.position.x).not.toBeCloseTo(solidStartX, 2);
    expect(internals.camera.position.x).toBeCloseTo(camStart.x, 6);
    expect(internals.camera.position.y).toBeCloseTo(camStart.y, 6);
    expect(internals.camera.position.z).toBeCloseTo(camStart.z, 6);
    expect(internals.camera.quaternion.x).toBeCloseTo(camStart.qx, 6);
    expect(internals.camera.quaternion.y).toBeCloseTo(camStart.qy, 6);
    expect(internals.camera.quaternion.z).toBeCloseTo(camStart.qz, 6);
    expect(internals.camera.quaternion.w).toBeCloseTo(camStart.qw, 6);

    // Releasing primary button unlocks OrbitControls.
    window.dispatchEvent(
      new MouseEvent("pointerup", { button: 0, bubbles: true }),
    );
    expect(internals.controls.enabled).toBe(true);
    expect(internals.grabbed).toBeNull();
  });

  it("locks OrbitControls while left-dragging a polyline vertex so the camera stays fixed", () => {
    const ctx = makeWebGLEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      reducedMotion: boolean;
      camera: { position: { x: number; y: number; z: number } };
      controls: { enabled: boolean; enableDamping: boolean };
      cursor: { position: { set: (x: number, y: number, z: number) => void } };
      target: { set: (x: number, y: number, z: number) => void };
      polylines: Array<{ pts: Array<{ x: number; y: number; z: number }> }>;
      grabbedHandle: unknown;
    };
    internals.reducedMotion = true;
    internals.controls.enableDamping = false;

    ctx.engine.importScene({
      version: 1,
      objects: [],
      chains: [
        [
          [0, 0, 0],
          [2, 0, 0],
        ],
      ],
    });
    expect(internals.polylines).toHaveLength(1);
    const vertex = internals.polylines[0].pts[0];
    const startX = vertex.x;
    const camX = internals.camera.position.x;
    const camY = internals.camera.position.y;
    const camZ = internals.camera.position.z;

    internals.cursor.position.set(0, 0, 0);
    internals.target.set(0, 0, 0);

    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: window.innerWidth / 2,
        clientY: window.innerHeight / 2,
        bubbles: true,
      }),
    );
    expect(internals.grabbedHandle).not.toBeNull();
    expect(internals.controls.enabled).toBe(false);

    ctx.canvas.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: window.innerWidth / 2 - 120,
        clientY: window.innerHeight / 2 + 50,
        bubbles: true,
      }),
    );
    raf.stepFrame(16);
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: window.innerWidth / 2 - 140,
        clientY: window.innerHeight / 2 + 60,
        bubbles: true,
      }),
    );
    raf.stepFrame(16);

    expect(vertex.x).not.toBeCloseTo(startX, 2);
    expect(internals.camera.position.x).toBeCloseTo(camX, 6);
    expect(internals.camera.position.y).toBeCloseTo(camY, 6);
    expect(internals.camera.position.z).toBeCloseTo(camZ, 6);

    window.dispatchEvent(
      new MouseEvent("pointerup", { button: 0, bubbles: true }),
    );
    expect(internals.controls.enabled).toBe(true);
    expect(internals.grabbedHandle).toBeNull();
  });

  it("orbits on empty-canvas left drag without placing a shape, while quick left click places a shape", () => {
    const ctx = makeWebGLEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      reducedMotion: boolean;
      camera: { position: { x: number; y: number; z: number } };
      controls: { enabled: boolean; enableDamping: boolean };
      spawnables: unknown[];
    };
    internals.reducedMotion = true;
    internals.controls.enableDamping = false;

    const camStartX = internals.camera.position.x;

    // Left-drag on empty canvas orbits camera and places no shapes.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: 400,
        clientY: 300,
        bubbles: true,
      }),
    );
    expect(internals.controls.enabled).toBe(true);

    ctx.canvas.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: 560,
        clientY: 300,
        bubbles: true,
      }),
    );
    raf.stepFrame(16);
    window.dispatchEvent(
      new MouseEvent("pointerup", { button: 0, bubbles: true }),
    );

    expect(internals.camera.position.x).not.toBeCloseTo(camStartX, 3);
    expect(internals.spawnables).toHaveLength(0);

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
    expect(internals.spawnables).toHaveLength(1);
  });

  it("ignores right-click and middle-click presses so they never place, select, or grab shapes", () => {
    const ctx = makeWebGLEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      controls: { enabled: boolean };
      spawnables: unknown[];
      selected: unknown;
      grabbed: unknown;
    };

    for (const button of [1, 2]) {
      ctx.canvas.dispatchEvent(
        new MouseEvent("pointerdown", {
          button,
          clientX: 400,
          clientY: 300,
          bubbles: true,
        }),
      );
      expect(internals.controls.enabled).toBe(true);
      expect(internals.grabbed).toBeNull();
      window.dispatchEvent(
        new MouseEvent("pointerup", { button, bubbles: true }),
      );
    }

    expect(internals.spawnables).toHaveLength(0);
    expect(internals.selected).toBeNull();
  });

  it("unlocks OrbitControls and aborts drag without placing a shape on pointercancel and window blur", () => {
    const ctx = makeWebGLEngine();
    cleanups.push(ctx.cleanup);

    const internals = ctx.engine as unknown as {
      controls: { enabled: boolean };
      cursor: { position: { set: (x: number, y: number, z: number) => void } };
      target: { set: (x: number, y: number, z: number) => void };
      spawnables: unknown[];
      grabbed: unknown;
    };

    internals.cursor.position.set(0, 0, 0);
    internals.target.set(0, 0, 0);
    ctx.engine.placeCurrentShape();
    expect(internals.spawnables).toHaveLength(1);

    // pointercancel mid-drag unlocks controls and releases grab.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: 400,
        clientY: 300,
        bubbles: true,
      }),
    );
    expect(internals.grabbed).not.toBeNull();
    expect(internals.controls.enabled).toBe(false);
    ctx.canvas.dispatchEvent(new Event("pointercancel", { bubbles: true }));
    expect(internals.controls.enabled).toBe(true);
    expect(internals.grabbed).toBeNull();
    expect(internals.spawnables).toHaveLength(1);

    // window blur mid-drag unlocks controls and releases grab.
    ctx.canvas.dispatchEvent(
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: 400,
        clientY: 300,
        bubbles: true,
      }),
    );
    expect(internals.controls.enabled).toBe(false);
    window.dispatchEvent(new Event("blur"));
    expect(internals.controls.enabled).toBe(true);
    expect(internals.grabbed).toBeNull();
    expect(internals.spawnables).toHaveLength(1);
  });
});
