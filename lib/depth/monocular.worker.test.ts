import { afterEach, describe, expect, it } from "vitest";
import { DepthAnythingV2Provider, supportsWasmSimd } from "./monocular";
import type { DepthStatus } from "./monocular";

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

afterEach(() => {
  globals.Worker = prevWorker;
  globals.createImageBitmap = prevCreateImageBitmap;
  globals.document = prevDocument;
  FakeWorker.last = null;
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
    expect(w!.posted[0]).toEqual({ type: "init" });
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

  it("gives up with the reason after repeated inference failures instead of retrying behind \"live\"", async () => {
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
      data: { type: "map", data: new Float32Array([1]), w: 1, h: 1, median: 1, std: 1, ms: 5 },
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
    w.onmessage?.({ data: { type: "ready", device: "webgpu", dtype: "fp16" } });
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
    w.onmessage?.({ data: { type: "ready", device: "webgpu", dtype: "fp16" } });
    await flush();

    expect(resolveBitmap).not.toBeNull();
    p.stop();
    resolveBitmap!(fakeBitmap);
    await flush();

    expect(fakeBitmap.closed).toBe(true);
    // Only the initial "init" message should have been posted.
    expect(w.posted).toEqual([{ type: "init" }]);
  });
});
