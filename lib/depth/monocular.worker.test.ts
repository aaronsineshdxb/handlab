import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEPTH_LOCAL_MODEL_GZ_PATH,
  DEPTH_LOCAL_MODEL_PATH,
  DepthAnythingV2Provider,
  ORT_WASM_GZ_PATHS,
  ORT_WASM_PATHS,
  supportsWasmSimd,
} from "./monocular";
import type { DepthStatus } from "./monocular";
import { HandCameraPipeline } from "../handPipeline";

/**
 * Glue tests for the worker backend (workers/depth.worker.ts): the provider
 * must post init, go live on "ready", apply "map" replies, and stop cleanly.
 * The model itself cannot load in jsdom — capability probing and the
 * transformers pipeline are exercised in a real browser only.
 */

type Msg = { data: unknown };

class FakeWorker {
  static last: FakeWorker | null = null;
  onmessage: ((e: Msg) => void) | null = null;
  onerror: (() => void) | null = null;
  posted: unknown[] = [];
  transfers: unknown[][] = [];
  terminated = false;
  constructor(public url: string | URL) {
    FakeWorker.last = this;
  }
  postMessage(m: unknown, transfer?: unknown[]): void {
    this.posted.push(m);
    this.transfers.push(transfer ?? []);
  }
  terminate(): void {
    this.terminated = true;
  }
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const globals = globalThis as {
  Worker?: unknown;
  createImageBitmap?: unknown;
  document?: unknown;
};
const prevWorker = globals.Worker;
const prevCreateImageBitmap = globals.createImageBitmap;
const prevDocument = globals.document;
const origNavigatorDesc = Object.getOwnPropertyDescriptor(
  globalThis,
  "navigator",
);

function stubNavigator(value: unknown): void {
  Object.defineProperty(globalThis, "navigator", {
    value,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  globals.Worker = prevWorker;
  globals.createImageBitmap = prevCreateImageBitmap;
  globals.document = prevDocument;
  if (origNavigatorDesc) {
    Object.defineProperty(globalThis, "navigator", origNavigatorDesc);
  } else {
    delete (globalThis as { navigator?: unknown }).navigator;
  }
  FakeWorker.last = null;
  vi.doUnmock("@huggingface/transformers");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("DepthAnythingV2Provider worker backend", () => {
  it("SIMD probe is a valid module (an invalid one silently killed the q8 depth path)", () => {
    expect(supportsWasmSimd()).toBe(true);
  });

  it("posts init and goes live on ready", async () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const p = new DepthAnythingV2Provider();
    const statuses: DepthStatus[] = [];
    p.setStatusListener((s) => statuses.push(s));
    // start() only resolves once the worker reports ready — fire it, then
    // drive the message protocol from the test side.
    void p.start({ readyState: 0 } as unknown as HTMLVideoElement);
    await flush();
    const w = FakeWorker.last;
    expect(w, "worker spawned").toBeTruthy();
    expect(w!.posted[0]).toEqual({ type: "init", webgpu: false, dtype: "q8" });
    expect(p.status).toBe("loading");
    w!.onmessage?.({
      data: { type: "ready", device: "wasm", dtype: "q8" },
    });
    await flush();
    expect(p.status).toBe("live");
    expect(statuses).toContain("loading");
    expect(statuses).toContain("live");
    p.stop();
    expect(p.status).toBe("off");
    expect(w!.terminated).toBe(true);
  });

  it("applies packed map replies so sample() stays O(1) on the main thread", async () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const p = new DepthAnythingV2Provider();
    void p.start({ readyState: 0 } as unknown as HTMLVideoElement);
    await flush();
    const w = FakeWorker.last!;
    w.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flush();
    // depth map 3x1: values 1,2,3 → median 2
    w.onmessage?.({
      data: {
        type: "map",
        data: new Float32Array([1, 2, 3]),
        w: 3,
        h: 1,
        median: 2,
        std: 1,
        ms: 5,
      },
    });
    await flush();
    const s = p.sample(0.5, 0.5);
    // first sample anchors at zero delta
    expect(s?.source).toBe("monocular");
    expect(s?.dzMeters).toBe(0);
    expect(s?.confidence).toBeGreaterThan(0);
    p.stop();
  });

  it("terminates the worker and surfaces the error when init fails", async () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const p = new DepthAnythingV2Provider();
    void p.start({ readyState: 0 } as unknown as HTMLVideoElement);
    await flush();
    const w = FakeWorker.last!;
    w.onmessage?.({
      data: { type: "error", msg: "simulated worker init failure" },
    });
    await flush();
    // bail() terminates the failed worker and the provider continues into the
    // inline path (which only completes in a real browser; in Node the
    // transformers import rejects and lands in the error status).
    expect(w.terminated).toBe(true);
    p.stop();
  });

  it('gives up with the reason after repeated inference failures instead of retrying behind "live"', async () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const p = new DepthAnythingV2Provider();
    const statuses: DepthStatus[] = [];
    p.setStatusListener((s) => statuses.push(s));
    void p.start({ readyState: 0 } as unknown as HTMLVideoElement);
    await flush();
    const w = FakeWorker.last!;
    w.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flush();
    const fail = (): void =>
      w.onmessage?.({
        data: { type: "inferError", msg: "Unsupported input type: object" },
      });
    // A couple of failures (slow frame, busy GPU) are retried…
    fail();
    fail();
    expect(p.status).toBe("live");
    // …but a persistent one is reported, not looped on.
    fail();
    expect(p.status).toBe("error");
    expect(p.detail).toBe("inference failed: Unsupported input type: object");
    expect(w.terminated).toBe(true);
    // The cursor falls back to the palm baseline: no stale map is sampled.
    expect(p.sample(0.5, 0.5)).toBeNull();
    p.stop();
  });

  it("forgets earlier failures once a map arrives", async () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const p = new DepthAnythingV2Provider();
    void p.start({ readyState: 0 } as unknown as HTMLVideoElement);
    await flush();
    const w = FakeWorker.last!;
    w.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flush();
    const fail = (): void =>
      w.onmessage?.({ data: { type: "inferError", msg: "boom" } });
    fail();
    fail();
    w.onmessage?.({
      data: {
        type: "map",
        data: new Float32Array([1]),
        w: 1,
        h: 1,
        median: 1,
        std: 1,
        ms: 5,
      },
    });
    fail();
    fail();
    expect(p.status).toBe("live");
    p.stop();
  });

  it("transfers a resized ImageBitmap created directly from <video> without allocating a scratch canvas", async () => {
    globals.Worker = FakeWorker;
    let createCanvasCalls = 0;
    globals.document = {
      createElement: (tag: string) => {
        if (tag === "canvas") createCanvasCalls++;
        throw new Error(`unexpected createElement(${tag})`);
      },
    };
    const bitmapCalls: Array<{ src: unknown; opts: unknown }> = [];
    const fakeBitmap = {
      width: 192,
      height: 108,
      closed: false,
      close() {
        this.closed = true;
      },
    };
    globals.createImageBitmap = async (src: unknown, opts?: unknown) => {
      bitmapCalls.push({ src, opts });
      return fakeBitmap;
    };

    const video = {
      readyState: 4,
      videoWidth: 640,
      videoHeight: 360,
    } as unknown as HTMLVideoElement;
    const p = new DepthAnythingV2Provider();
    void p.start(video);
    await flush();
    const w = FakeWorker.last!;
    w.onmessage?.({
      data: { type: "ready", device: "webgpu", dtype: "q4f16" },
    });
    await flush();

    expect(createCanvasCalls).toBe(0);
    expect(bitmapCalls).toEqual([
      {
        src: video,
        opts: { resizeWidth: 192, resizeHeight: 108, resizeQuality: "low" },
      },
    ]);
    expect(w.posted[1]).toEqual({ type: "infer", bitmap: fakeBitmap });
    expect(w.transfers[1]).toEqual([fakeBitmap]);
    expect(fakeBitmap.closed).toBe(false);
    p.stop();
  });

  it("falls back to the scratch canvas once if createImageBitmap rejects resize options", async () => {
    globals.Worker = FakeWorker;
    let createCanvasCalls = 0;
    const drawCalls: Array<{ src: unknown; w: number; h: number }> = [];
    const fakeScratch = {
      width: 0,
      height: 0,
      getContext: (kind: string) =>
        kind === "2d"
          ? {
              drawImage: (
                src: unknown,
                _x: number,
                _y: number,
                w: number,
                h: number,
              ) => {
                drawCalls.push({ src, w, h });
              },
            }
          : null,
    };
    globals.document = {
      createElement: (tag: string) => {
        if (tag === "canvas") {
          createCanvasCalls++;
          return fakeScratch;
        }
        throw new Error(`unexpected createElement(${tag})`);
      },
    };

    const bitmapCalls: Array<{ src: unknown; opts: unknown }> = [];
    globals.createImageBitmap = async (src: unknown, opts?: unknown) => {
      bitmapCalls.push({ src, opts });
      if (opts !== undefined) {
        throw new TypeError("resize options unsupported");
      }
      return {
        width: 192,
        height: 144,
        close() {},
      };
    };

    const video = {
      readyState: 4,
      videoWidth: 640,
      videoHeight: 480,
    } as unknown as HTMLVideoElement;
    const p = new DepthAnythingV2Provider();
    void p.start(video);
    await flush();
    const w = FakeWorker.last!;
    w.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flush();

    // First frame attempted direct resize, rejected, and fell back to scratch.
    expect(createCanvasCalls).toBe(1);
    expect(drawCalls).toEqual([{ src: video, w: 192, h: 144 }]);
    expect(bitmapCalls).toEqual([
      {
        src: video,
        opts: { resizeWidth: 192, resizeHeight: 144, resizeQuality: "low" },
      },
      { src: fakeScratch, opts: undefined },
    ]);
    expect(w.posted).toHaveLength(2);

    // Reply with a map so the next frame triggers without retrying resize options.
    w.onmessage?.({
      data: {
        type: "map",
        data: new Float32Array([1, 2, 3]),
        w: 3,
        h: 1,
        median: 2,
        std: 1,
        ms: 5,
      },
    });
    await new Promise((r) => setTimeout(r, 140));

    expect(createCanvasCalls).toBe(1);
    expect(drawCalls).toHaveLength(2);
    expect(bitmapCalls).toHaveLength(3);
    expect(bitmapCalls[2]).toEqual({ src: fakeScratch, opts: undefined });
    expect(w.posted).toHaveLength(3);
    p.stop();
  });

  it("closes the direct ImageBitmap if stop() runs while createImageBitmap is pending", async () => {
    globals.Worker = FakeWorker;
    let resolveBitmap: ((bmp: unknown) => void) | null = null;
    globals.createImageBitmap = () =>
      new Promise((resolve) => {
        resolveBitmap = resolve;
      });
    const fakeBitmap = {
      width: 192,
      height: 144,
      closed: false,
      close() {
        this.closed = true;
      },
    };
    const video = {
      readyState: 4,
      videoWidth: 640,
      videoHeight: 480,
    } as unknown as HTMLVideoElement;
    const p = new DepthAnythingV2Provider();
    void p.start(video);
    await flush();
    const w = FakeWorker.last!;
    w.onmessage?.({
      data: { type: "ready", device: "webgpu", dtype: "q4f16" },
    });
    await flush();

    expect(resolveBitmap).not.toBeNull();
    p.stop();
    resolveBitmap!(fakeBitmap);
    await flush();

    expect(fakeBitmap.closed).toBe(true);
    // Only the initial "init" message should have been posted.
    expect(w.posted).toEqual([{ type: "init", webgpu: false, dtype: "q8" }]);
  });
});

describe("DepthAnythingV2Provider timer suspension and camera-loss lifecycle", () => {
  const flushMicrotasks = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };

  const makeReadyVideo = (): HTMLVideoElement =>
    ({
      readyState: 4,
      videoWidth: 320,
      videoHeight: 240,
      currentTime: 0.1,
      srcObject: null,
      play: vi.fn(() => Promise.resolve()),
    }) as unknown as HTMLVideoElement;

  const makeFakeCanvasDocument = (hidden = false) => ({
    hidden,
    createElement: vi.fn((tag: string) => {
      if (tag === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: vi.fn(() => ({ drawImage: vi.fn() })),
        };
      }
      return {};
    }),
  });

  const makeMapMsg = (val = 2) => ({
    data: {
      type: "map",
      data: new Float32Array([val - 1, val, val + 1]),
      w: 3,
      h: 1,
      median: val,
      std: 1,
      ms: 5,
    },
  });

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    vi.stubGlobal("document", makeFakeCanvasDocument(false));
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => Promise.resolve({ close: vi.fn() })),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const startLive = async (
    p: DepthAnythingV2Provider,
    video: HTMLVideoElement,
  ): Promise<FakeWorker> => {
    void p.start(video);
    await flushMicrotasks();
    const w = FakeWorker.last!;
    w.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flushMicrotasks();
    return w;
  };

  it("fires zero timer callbacks over 10s while paused and resumes immediately on unpause", async () => {
    const p = new DepthAnythingV2Provider();
    const w = await startLive(p, makeReadyVideo());
    // First frame was dispatched to worker; reply schedules next frame.
    expect(w.posted).toHaveLength(2); // init + infer
    w.onmessage?.(makeMapMsg(2));
    expect(vi.getTimerCount()).toBe(1);

    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    p.setPaused(true);
    expect(vi.getTimerCount()).toBe(0);

    // Advance 10 full seconds — baseline polled ~83 times (every 120ms); now 0.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(w.posted).toHaveLength(2);

    // Unpausing schedules an immediate frame (0ms) and resumes inference.
    p.setPaused(false);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();
    expect(w.posted).toHaveLength(3);
    p.stop();
  });

  it("fires zero timers while a worker inference is in flight", async () => {
    const p = new DepthAnythingV2Provider();
    const w = await startLive(p, makeReadyVideo());
    // Frame 1 is in flight waiting for worker reply.
    expect(w.posted).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);

    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(w.posted).toHaveLength(2);

    // Reply arrives -> schedules the next frame normally.
    w.onmessage?.(makeMapMsg(3));
    expect(vi.getTimerCount()).toBe(1);
    p.stop();
  });

  it("applies a late worker map reply while paused without scheduling a timer", async () => {
    const p = new DepthAnythingV2Provider();
    const w = await startLive(p, makeReadyVideo());
    expect(w.posted).toHaveLength(2);

    // Pause while frame 1 is still in flight.
    p.setPaused(true);
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");

    // Late reply arrives while paused: map updates, no timer scheduled.
    w.onmessage?.(makeMapMsg(4));
    expect(vi.getTimerCount()).toBe(0);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(p.sample(0.5, 0.5)?.source).toBe("monocular");

    await vi.advanceTimersByTimeAsync(10_000);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(w.posted).toHaveLength(2);

    // Resuming later dispatches the next frame immediately.
    p.setPaused(false);
    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();
    expect(w.posted).toHaveLength(3);
    p.stop();
  });

  it("does not dispatch an overlapping frame if paused and resumed while still in flight", async () => {
    const p = new DepthAnythingV2Provider();
    const w = await startLive(p, makeReadyVideo());
    expect(w.posted).toHaveLength(2);

    p.setPaused(true);
    p.setPaused(false);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.posted).toHaveLength(2);

    // Once the in-flight reply arrives, scheduling resumes cleanly.
    w.onmessage?.(makeMapMsg(2));
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(120);
    await flushMicrotasks();
    expect(w.posted).toHaveLength(3);
    p.stop();
  });

  it("skips initial loop when started while already paused (hidden tab)", async () => {
    const p = new DepthAnythingV2Provider();
    p.setPaused(true);
    const w = await startLive(p, makeReadyVideo());

    expect(p.status).toBe("live");
    expect(w.posted).toEqual([{ type: "init", webgpu: false, dtype: "q8" }]);
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.posted).toEqual([{ type: "init", webgpu: false, dtype: "q8" }]);

    // Becoming visible starts inference immediately.
    p.setPaused(false);
    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();
    expect(w.posted).toHaveLength(2);
    p.stop();
  });

  it("still retries at IDLE_RETRY_MS while active and waiting for video.readyState >= 2", async () => {
    const p = new DepthAnythingV2Provider();
    const video = {
      readyState: 0,
      videoWidth: 0,
      videoHeight: 0,
    } as unknown as HTMLVideoElement;
    const w = await startLive(p, video);

    // Not ready yet -> schedules an IDLE_RETRY_MS (120ms) retry.
    expect(w.posted).toEqual([{ type: "init", webgpu: false, dtype: "q8" }]);
    expect(vi.getTimerCount()).toBe(1);

    // Once video becomes ready, the next retry dispatches a frame.
    Object.assign(video, { readyState: 4, videoWidth: 320, videoHeight: 240 });
    await vi.advanceTimersByTimeAsync(120);
    await flushMicrotasks();
    expect(w.posted).toHaveLength(2);
    p.stop();
  });

  it("stops provider, terminates worker, and leaves zero timers after cameraLost", async () => {
    const rafStub = vi.fn(() => 1);
    vi.stubGlobal("requestAnimationFrame", rafStub);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const listeners = new Set<() => void>();
    const track = {
      stop: vi.fn(),
      addEventListener: vi.fn((ev: string, fn: () => void) => {
        if (ev === "ended") listeners.add(fn);
      }),
      removeEventListener: vi.fn((ev: string, fn: () => void) => {
        if (ev === "ended") listeners.delete(fn);
      }),
      fireEnded: () => {
        for (const fn of [...listeners]) fn();
      },
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream;
    const tracker = {
      start: vi.fn(() => Promise.resolve({ usedCpu: false })),
      submit: vi.fn(),
      onResult: vi.fn(),
      onError: vi.fn(),
      dispose: vi.fn(),
    };

    const video = makeReadyVideo();
    const mono = new DepthAnythingV2Provider();
    const pipeline = new HandCameraPipeline({
      video,
      trackerFactory: () => tracker,
      frameRate: { ideal: 30, max: 30 },
      inlineDelegate: "gpu-first",
      modelLiveLabel: () => "hand model: live",
      liveToast: "live",
      fpsSuffix: " fps",
      setHudText: vi.fn(),
      emitCam: vi.fn(),
      toast: vi.fn(),
      onHands: vi.fn(),
      onHandLost: vi.fn(),
      onCamLive: () => {
        mono.setPaused(document.hidden);
        void mono.start(video);
      },
      onCamLost: () => {
        mono.stop();
      },
      acquireCameraFn: () => Promise.resolve(stream),
      gzAssetsAvailableFn: () => Promise.resolve(false),
    });

    await pipeline.enableWebcam();
    await flushMicrotasks();
    const w1 = FakeWorker.last!;
    w1.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flushMicrotasks();
    expect(mono.status).toBe("live");
    expect(w1.terminated).toBe(false);

    // Camera disconnects -> cameraLost invokes onCamLost -> mono.stop().
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    track.fireEnded();
    expect(mono.status).toBe("off");
    expect(w1.terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    // Zero timer wakeups over 10 seconds after camera loss.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(setTimeoutSpy).not.toHaveBeenCalled();

    // Reconnecting the webcam restarts Depth AI cleanly with a fresh worker.
    await pipeline.enableWebcam();
    await flushMicrotasks();
    const w2 = FakeWorker.last!;
    expect(w2).not.toBe(w1);
    w2.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await flushMicrotasks();
    expect(mono.status).toBe("live");

    mono.stop();
    pipeline.dispose();
  });
});

describe("DepthAnythingV2Provider webgpu init and gzip fallback", () => {
  it("probes WebGPU once on the main thread and forwards { webgpu, dtype } in worker init", async () => {
    const requestAdapter = vi.fn().mockResolvedValue({ name: "mock-gpu" });
    stubNavigator({ gpu: { requestAdapter } });
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;

    const p = new DepthAnythingV2Provider();
    void p.start({ readyState: 0 } as unknown as HTMLVideoElement);
    await flush();

    expect(requestAdapter).toHaveBeenCalledTimes(1);
    const w = FakeWorker.last!;
    expect(w.posted[0]).toEqual({
      type: "init",
      webgpu: true,
      dtype: "q4f16",
    });

    w.onmessage?.({
      data: { type: "ready", device: "webgpu", dtype: "q4f16" },
    });
    await flush();
    expect(p.status).toBe("live");
    expect(requestAdapter).toHaveBeenCalledTimes(1);
    p.stop();
  });

  it("uses shared gzip asset resolution on inline fallback when worker startup fails", async () => {
    (globalThis as { Worker?: unknown }).Worker = class ThrowingWorker {
      constructor() {
        throw new Error("workers unavailable");
      }
    };

    const env: {
      backends: {
        onnx: { wasm: { wasmPaths?: unknown; numThreads?: number } };
      };
      localModelPath?: string;
    } = {
      backends: { onnx: { wasm: {} } },
    };
    const fakeEstimator = vi.fn();
    vi.doMock("@huggingface/transformers", () => ({
      pipeline: vi.fn().mockResolvedValue(fakeEstimator),
      env,
    }));

    // 1. When HEAD probes return 200, inline fallback uses gz paths.
    const fetchOk = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchOk);

    const p1 = new DepthAnythingV2Provider();
    await p1.start({ readyState: 0 } as unknown as HTMLVideoElement);
    expect(p1.status).toBe("live");
    expect(env.backends.onnx.wasm.wasmPaths).toEqual(ORT_WASM_GZ_PATHS);
    expect(env.localModelPath).toBe(DEPTH_LOCAL_MODEL_GZ_PATH);
    p1.stop();

    // 2. When HEAD probes return 404, inline fallback falls back to plain paths.
    const fetch404 = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    vi.stubGlobal("fetch", fetch404);

    const p2 = new DepthAnythingV2Provider();
    await p2.start({ readyState: 0 } as unknown as HTMLVideoElement);
    expect(p2.status).toBe("live");
    expect(env.backends.onnx.wasm.wasmPaths).toEqual(ORT_WASM_PATHS);
    expect(env.localModelPath).toBe(DEPTH_LOCAL_MODEL_PATH);
    p2.stop();
  });
});

describe("DepthAnythingV2Provider constrained device gating and stale-map invalidation", () => {
  const constrainedCases: Array<[string, Record<string, unknown>]> = [
    [
      "iPadOS",
      {
        platform: "MacIntel",
        maxTouchPoints: 5,
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)",
      },
    ],
    ["Save-Data", { hardwareConcurrency: 8, connection: { saveData: true } }],
    [
      "2g network",
      { hardwareConcurrency: 8, connection: { effectiveType: "2g" } },
    ],
    [
      "slow-2g network",
      { hardwareConcurrency: 8, connection: { effectiveType: "slow-2g" } },
    ],
    ["<= 2 CPU cores", { hardwareConcurrency: 2 }],
    ["<= 2 GB RAM", { hardwareConcurrency: 8, deviceMemory: 2 }],
  ];

  it.each(constrainedCases)(
    "skips worker spawn and model fetch silently on constrained device (%s)",
    async (_label, navOverrides) => {
      const requestAdapter = vi.fn().mockResolvedValue({ name: "mock-gpu" });
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      stubNavigator({ ...navOverrides, gpu: { requestAdapter } });
      (globalThis as { Worker?: unknown }).Worker = FakeWorker;

      const p = new DepthAnythingV2Provider();
      const statuses: DepthStatus[] = [];
      p.setStatusListener((s) => statuses.push(s));

      await p.start({ readyState: 4 } as unknown as HTMLVideoElement);

      expect(FakeWorker.last).toBeNull();
      expect(requestAdapter).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(p.status).toBe("off");
      expect(statuses).toEqual([]);
      expect(p.sample(0.5, 0.5)).toBeNull();
    },
  );

  it("rejects stale depth maps before auto-anchoring on resume and clears map on resetAnchor(true)", async () => {
    vi.useFakeTimers();
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    globals.createImageBitmap = vi.fn(async () => ({ close: vi.fn() }));
    stubNavigator({ hardwareConcurrency: 8 });

    const p = new DepthAnythingV2Provider();
    const video = {
      readyState: 4,
      videoWidth: 320,
      videoHeight: 240,
    } as unknown as HTMLVideoElement;

    void p.start(video);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const w = FakeWorker.last!;
    w.onmessage?.({ data: { type: "ready", device: "wasm", dtype: "q8" } });
    await Promise.resolve();
    await Promise.resolve();

    // Deliver an initial map with a high tip value (background/old hand pose).
    const staleData = new Float32Array([1, 1, 10, 10]);
    w.onmessage?.({
      data: {
        type: "map",
        data: staleData,
        w: 2,
        h: 2,
        median: 1,
        std: 4.5,
      },
    });
    expect(p.sample(0.5, 0.5)?.dzMeters).toBe(0);

    // Pause and let the map expire past freshness bounds (> 4s), then resetAnchor().
    p.setPaused(true);
    p.resetAnchor();
    await vi.advanceTimersByTimeAsync(5_000);

    // Must yield null (palm baseline) instead of auto-anchoring on the stale map.
    expect(p.sample(0.5, 0.5)).toBeNull();

    // A fresh post-resume map anchors cleanly at dzMeters === 0.
    const freshData = new Float32Array([2, 2, 4, 4]);
    w.onmessage?.({
      data: {
        type: "map",
        data: freshData,
        w: 2,
        h: 2,
        median: 2,
        std: 1,
      },
    });
    const anchored = p.sample(0.5, 0.5);
    expect(anchored).not.toBeNull();
    expect(anchored?.dzMeters).toBe(0);
    expect(anchored?.confidence).toBe(1);

    // resetAnchor(true) clears even a <1s old map so an empty-background map
    // captured during a hand-loss grace window cannot anchor on resume.
    p.resetAnchor(true);
    expect(p.sample(0.5, 0.5)).toBeNull();

    p.stop();
  });
});
