import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import {
  HAND_EDGES,
  HandSkeletonRenderer,
  createMirroredCoverProjection,
  hashHandLandmarks,
} from "./handSkeleton";
import { sceneThemeNow } from "./theme";

vi.mock("./theme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./theme")>();
  return {
    ...actual,
    sceneThemeNow: vi.fn(actual.sceneThemeNow),
  };
});

function makeHand(offsetX = 0, offsetY = 0): NormalizedLandmark[] {
  return Array.from({ length: 21 }, (_, i) => ({
    x: 0.2 + i * 0.02 + offsetX,
    y: 0.3 + (i % 5) * 0.1 + offsetY,
    z: 0,
    visibility: 1,
  }));
}

function makeFakeContext() {
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 0,
  };
}

function makeFakeCanvas(
  ctx: ReturnType<typeof makeFakeContext> | null,
  clientWidth = 248,
  clientHeight = 140,
): HTMLCanvasElement {
  return {
    width: 0,
    height: 0,
    clientWidth,
    clientHeight,
    getContext: vi.fn(() => ctx),
  } as unknown as HTMLCanvasElement;
}

function makeFakeVideo(videoWidth = 640, videoHeight = 480): HTMLVideoElement {
  return { videoWidth, videoHeight } as unknown as HTMLVideoElement;
}

describe("HAND_EDGES", () => {
  it("defines 21 valid landmark connections within 0..20", () => {
    expect(HAND_EDGES).toHaveLength(21);
    for (const [a, b] of HAND_EDGES) {
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(20);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(20);
      expect(a).not.toBe(b);
    }
  });
});

describe("createMirroredCoverProjection", () => {
  it("mirrors X and preserves Y when video and canvas share aspect ratio", () => {
    const { mapX, mapY } = createMirroredCoverProjection(248, 140, 248, 140);
    expect(mapX(0)).toBeCloseTo(248);
    expect(mapX(1)).toBeCloseTo(0);
    expect(mapX(0.25)).toBeCloseTo(186);
    expect(mapY(0)).toBeCloseTo(0);
    expect(mapY(0.5)).toBeCloseTo(70);
    expect(mapY(1)).toBeCloseTo(140);
  });

  it("crops top/bottom for a 4:3 video in a wider ~16:9 preview box", () => {
    // 640x480 scaled to cover 248x140 -> s = 248/640 = 0.3875, scaledH = 186, cropY = 23
    const { mapX, mapY } = createMirroredCoverProjection(248, 140, 640, 480);
    expect(mapX(0)).toBeCloseTo(248);
    expect(mapX(1)).toBeCloseTo(0);
    expect(mapY(0.5)).toBeCloseTo(70);
    expect(mapY(0)).toBeCloseTo(-23);
    expect(mapY(1)).toBeCloseTo(163);
  });

  it("crops left/right for a portrait video in a landscape preview box", () => {
    // 480x640 scaled to cover 248x140 -> s = 248/480, scaledH = 330.67... wait:
    // use 200x400 in 200x200 -> s = 1, cropY = 100; use 400x200 in 100x200 -> s = 1, cropX = 150
    const { mapX, mapY } = createMirroredCoverProjection(100, 200, 400, 200);
    expect(mapX(0.5)).toBeCloseTo(50);
    expect(mapX(0)).toBeCloseTo(250);
    expect(mapX(1)).toBeCloseTo(-150);
    expect(mapY(0)).toBeCloseTo(0);
    expect(mapY(1)).toBeCloseTo(200);
  });

  it("falls back to direct mirrored mapping when video dimensions are zero", () => {
    const { mapX, mapY } = createMirroredCoverProjection(248, 140, 0, 0);
    expect(mapX(0.25)).toBeCloseTo(186);
    expect(mapY(0.5)).toBeCloseTo(70);
  });
});

describe("hashHandLandmarks", () => {
  it("stays stable for sub-pixel jitter and changes on movement, pinch, or hand count", () => {
    const h1 = makeHand(0, 0);
    const jittered = makeHand(0.0001, 0.0001);
    const moved = makeHand(0.1, 0);

    const baseHash = hashHandLandmarks([h1], false);
    expect(hashHandLandmarks([jittered], false)).toBe(baseHash);
    expect(hashHandLandmarks([h1], true)).not.toBe(baseHash);
    expect(hashHandLandmarks([moved], false)).not.toBe(baseHash);
    expect(hashHandLandmarks([h1, h1], false)).not.toBe(baseHash);
    expect(hashHandLandmarks([], false)).not.toBe(baseHash);
  });
});

describe("HandSkeletonRenderer", () => {
  let rafQueue: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let cancelledRafs: number[];

  beforeEach(() => {
    vi.mocked(sceneThemeNow).mockClear();
    rafQueue = new Map();
    nextRafId = 1;
    cancelledRafs = [];
    vi.stubGlobal("window", { devicePixelRatio: 2 });
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      cancelledRafs.push(id);
      rafQueue.delete(id);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const flushRaf = (): void => {
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb(16);
  };

  it("draws synchronously without hash skipping in 2D fallback mode", () => {
    const ctx = makeFakeContext();
    const canvas = makeFakeCanvas(ctx, 248, 140);
    const video = makeFakeVideo(640, 480);
    const renderer = new HandSkeletonRenderer({
      canvas,
      video,
      observeResize: false,
      hashSkip: false,
      defer: false,
      getAccentColor: () => 0x336699,
    });

    const hand = makeHand();
    renderer.draw([hand], false);
    expect(canvas.width).toBe(496);
    expect(canvas.height).toBe(280);
    expect(ctx.clearRect).toHaveBeenCalledTimes(1);
    expect(ctx.moveTo).toHaveBeenCalledTimes(21);
    expect(ctx.lineTo).toHaveBeenCalledTimes(21);
    expect(ctx.arc).toHaveBeenCalledTimes(6);
    expect(ctx.strokeStyle).toBe("rgba(51,102,153,.92)");

    // Second identical draw still executes because hashSkip is false.
    renderer.draw([hand], false);
    expect(ctx.clearRect).toHaveBeenCalledTimes(2);

    // Pinched state switches to green stroke/fill.
    renderer.draw([hand], true);
    expect(ctx.strokeStyle).toBe("rgba(61,220,132,.95)");
    expect(ctx.fillStyle).toBe("#3ddc84");
    renderer.dispose();
  });

  it("defers redraws via rAF, skips unchanged hashes, observes ResizeObserver, and cleans up on dispose", () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    const roState: { cb: ResizeObserverCallback | null } = { cb: null };
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roState.cb = cb;
      }
      observe = observe;
      disconnect = disconnect;
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    const ctx = makeFakeContext();
    const canvas = makeFakeCanvas(ctx, 248, 140);
    const video = makeFakeVideo(640, 480);
    const renderer = new HandSkeletonRenderer({
      canvas,
      video,
      observeResize: true,
      hashSkip: true,
      defer: true,
      getAccentColor: () => 0x102030,
    });
    expect(observe).toHaveBeenCalledWith(canvas);

    const hand = makeHand();
    // Multiple queue calls coalesce into one rAF.
    renderer.queue([hand], () => false);
    renderer.queue([hand], () => false);
    expect(ctx.clearRect).not.toHaveBeenCalled();

    flushRaf();
    expect(ctx.clearRect).toHaveBeenCalledTimes(1);

    // Same landmarks & pinch state -> skipped by FNV-1a hash.
    renderer.queue([hand], () => false);
    flushRaf();
    expect(ctx.clearRect).toHaveBeenCalledTimes(1);

    // Pinch state change triggers redraw; ResizeObserver dimensions are used.
    roState.cb?.(
      [{ contentRect: { width: 300, height: 180 } } as ResizeObserverEntry],
      {} as ResizeObserver,
    );
    renderer.queue([hand], () => true);
    flushRaf();
    expect(ctx.clearRect).toHaveBeenCalledTimes(2);
    expect(canvas.width).toBe(600);
    expect(canvas.height).toBe(360);

    // Queue another draw then dispose before rAF fires -> cancelled and disconnected.
    renderer.queue([makeHand(0.2, 0)], () => false);
    renderer.dispose();
    expect(cancelledRafs.length).toBeGreaterThan(0);
    expect(disconnect).toHaveBeenCalledTimes(1);
    flushRaf();
    expect(ctx.clearRect).toHaveBeenCalledTimes(2);
  });

  it("uses getAccentColor without calling sceneThemeNow and repaints on accent change", () => {
    let accent = 0x112233;
    const ctx = makeFakeContext();
    const canvas = makeFakeCanvas(ctx, 248, 140);
    const video = makeFakeVideo(640, 480);
    const renderer = new HandSkeletonRenderer({
      canvas,
      video,
      observeResize: true,
      hashSkip: true,
      defer: true,
      getAccentColor: () => accent,
    });

    const hand = makeHand();
    renderer.queue([hand], () => false);
    flushRaf();
    expect(ctx.clearRect).toHaveBeenCalledTimes(1);
    expect(ctx.strokeStyle).toBe("rgba(17,34,51,.92)");
    expect(sceneThemeNow).not.toHaveBeenCalled();

    // Unchanged hand and accent -> skipped.
    renderer.queue([hand], () => false);
    flushRaf();
    expect(ctx.clearRect).toHaveBeenCalledTimes(1);
    expect(sceneThemeNow).not.toHaveBeenCalled();

    // Theme accent changes while hand stays still -> repaints with new accent.
    accent = 0x445566;
    renderer.queue([hand], () => false);
    flushRaf();
    expect(ctx.clearRect).toHaveBeenCalledTimes(2);
    expect(ctx.strokeStyle).toBe("rgba(68,85,102,.92)");
    expect(sceneThemeNow).not.toHaveBeenCalled();

    renderer.dispose();
  });

  it("eliminates per-frame layout reads, redundant repaints, and sceneThemeNow calls across a 30 Hz sequence", () => {
    const makeTrackedCanvas = (ctx: ReturnType<typeof makeFakeContext>) => {
      let widthReads = 0;
      let heightReads = 0;
      const canvas = {
        width: 0,
        height: 0,
        get clientWidth() {
          widthReads++;
          return 248;
        },
        get clientHeight() {
          heightReads++;
          return 140;
        },
        getContext: vi.fn(() => ctx),
      } as unknown as HTMLCanvasElement;
      return {
        canvas,
        getLayoutReads: () => ({ widthReads, heightReads }),
      };
    };

    // 30 frames at 30 Hz: 10 stationary, 5 moving, 15 stationary.
    const frames: NormalizedLandmark[][][] = [];
    for (let i = 0; i < 10; i++) frames.push([makeHand(0, 0)]);
    for (let i = 1; i <= 5; i++) frames.push([makeHand(i * 0.05, 0)]);
    for (let i = 0; i < 15; i++) frames.push([makeHand(0.25, 0)]);

    // Before: uncached synchronous mode without getAccentColor.
    const beforeCtx = makeFakeContext();
    const beforeTracked = makeTrackedCanvas(beforeCtx);
    const beforeRenderer = new HandSkeletonRenderer({
      canvas: beforeTracked.canvas,
      video: makeFakeVideo(),
      observeResize: false,
      hashSkip: false,
      defer: false,
    });
    for (const hands of frames) {
      beforeRenderer.draw(hands, false);
    }
    const beforeReads = beforeTracked.getLayoutReads();
    const beforeThemeCalls = vi.mocked(sceneThemeNow).mock.calls.length;
    const beforeRepaints = beforeCtx.clearRect.mock.calls.length;
    beforeRenderer.dispose();

    expect(beforeReads.widthReads).toBe(31);
    expect(beforeReads.heightReads).toBe(31);
    expect(beforeRepaints).toBe(30);
    expect(beforeThemeCalls).toBe(30);

    // After: cached ResizeObserver + hashSkip + deferred rAF + getAccentColor.
    vi.mocked(sceneThemeNow).mockClear();
    const afterCtx = makeFakeContext();
    const afterTracked = makeTrackedCanvas(afterCtx);
    const afterRenderer = new HandSkeletonRenderer({
      canvas: afterTracked.canvas,
      video: makeFakeVideo(),
      observeResize: true,
      hashSkip: true,
      defer: true,
      getAccentColor: () => 0x0ea5e9,
    });
    for (const hands of frames) {
      afterRenderer.queue(hands, () => false);
      flushRaf();
    }
    const afterReads = afterTracked.getLayoutReads();
    const afterThemeCalls = vi.mocked(sceneThemeNow).mock.calls.length;
    const afterRepaints = afterCtx.clearRect.mock.calls.length;
    afterRenderer.dispose();

    // Only initial constructor reads; zero per-frame layout reads.
    expect(afterReads.widthReads).toBe(1);
    expect(afterReads.heightReads).toBe(1);
    // Only 6 unique poses drawn (1 initial + 5 moving); 24 unchanged frames skipped.
    expect(afterRepaints).toBe(6);
    // Zero sceneThemeNow() DOM/storage calls.
    expect(afterThemeCalls).toBe(0);
  });
});
