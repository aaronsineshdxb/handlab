import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEPTH_LOCAL_MODEL_GZ_PATH,
  DEPTH_LOCAL_MODEL_PATH,
  DepthAnythingV2Provider,
  ORT_WASM_GZ_PATHS,
  ORT_WASM_PATHS,
  supportsWasmSimd,
} from "./monocular";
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
  terminated = false;
  constructor(public url: string | URL) {
    FakeWorker.last = this;
  }
  postMessage(m: unknown): void {
    this.posted.push(m);
  }
  terminate(): void {
    this.terminated = true;
  }
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const prevWorker = (globalThis as { Worker?: unknown }).Worker;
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
  (globalThis as { Worker?: unknown }).Worker = prevWorker;
  if (origNavigatorDesc) {
    Object.defineProperty(globalThis, "navigator", origNavigatorDesc);
  } else {
    delete (globalThis as { navigator?: unknown }).navigator;
  }
  FakeWorker.last = null;
  vi.doUnmock("@huggingface/transformers");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
      dtype: "fp16",
    });

    w.onmessage?.({ data: { type: "ready", device: "webgpu", dtype: "fp16" } });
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
      backends: { onnx: { wasm: { wasmPaths?: unknown; numThreads?: number } } };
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
