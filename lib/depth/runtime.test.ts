import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DA_V2_MODEL_ID,
  DEPTH_ENV_OVERRIDES,
  DEPTH_LOCAL_MODEL_GZ_PATH,
  DEPTH_LOCAL_MODEL_PATH,
  DEPTH_MODEL_GZ_PROBE_URL,
  ORT_WASM_GZ_PATHS,
  ORT_WASM_PATHS,
} from "./config";
import type { DepthEstimator } from "./inferFrame";
import {
  hasWebGPU,
  loadDepthEstimator,
  resolveDepthModelPath,
  resolveOrtWasmPaths,
} from "./runtime";

type MockEnv = {
  backends: {
    onnx: {
      wasm: {
        wasmPaths?: unknown;
        numThreads?: number;
      };
    };
  };
  [key: string]: unknown;
};

const origNavigatorDesc = Object.getOwnPropertyDescriptor(
  globalThis,
  "navigator",
);
const origWasmValidate = WebAssembly.validate;

function stubNavigator(value: unknown): void {
  Object.defineProperty(globalThis, "navigator", {
    value,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  if (origNavigatorDesc) {
    Object.defineProperty(globalThis, "navigator", origNavigatorDesc);
  } else {
    delete (globalThis as { navigator?: unknown }).navigator;
  }
  WebAssembly.validate = origWasmValidate;
  vi.doUnmock("@huggingface/transformers");
  vi.restoreAllMocks();
});

describe("hasWebGPU", () => {
  it("returns false when navigator.gpu is absent", async () => {
    stubNavigator({});
    expect(await hasWebGPU()).toBe(false);
  });

  it("returns true when requestAdapter resolves to an adapter", async () => {
    stubNavigator({
      gpu: { requestAdapter: vi.fn().mockResolvedValue({ name: "gpu" }) },
    });
    expect(await hasWebGPU()).toBe(true);
  });

  it("returns false when requestAdapter resolves to null", async () => {
    stubNavigator({
      gpu: { requestAdapter: vi.fn().mockResolvedValue(null) },
    });
    expect(await hasWebGPU()).toBe(false);
  });

  it("returns false when requestAdapter rejects", async () => {
    stubNavigator({
      gpu: {
        requestAdapter: vi.fn().mockRejectedValue(new Error("blocked")),
      },
    });
    expect(await hasWebGPU()).toBe(false);
  });
});

describe("loadDepthEstimator", () => {
  function mockTransformers(pipelineImpl: ReturnType<typeof vi.fn>): {
    env: MockEnv;
  } {
    const env: MockEnv = {
      backends: { onnx: { wasm: {} } },
    };
    vi.doMock("@huggingface/transformers", () => ({
      pipeline: pipelineImpl,
      env,
    }));
    return { env };
  }

  it("configures ONNX Runtime with custom wasmPaths, numThreads=1, and DEPTH_ENV_OVERRIDES", async () => {
    const fakeEstimator = vi.fn() as unknown as DepthEstimator;
    const pipelineMock = vi.fn().mockResolvedValue(fakeEstimator);
    const { env } = mockTransformers(pipelineMock);
    const customPaths = {
      mjs: "/custom/ort.mjs",
      wasm: "/custom/ort.wasm",
    };

    const result = await loadDepthEstimator({
      webgpu: true,
      dtype: "q4f16",
      wasmPaths: customPaths,
    });

    expect(env.backends.onnx.wasm.wasmPaths).toEqual(customPaths);
    expect(env.backends.onnx.wasm.numThreads).toBe(1);
    expect(env).toMatchObject(DEPTH_ENV_OVERRIDES);
    expect(pipelineMock).toHaveBeenCalledTimes(1);
    expect(pipelineMock).toHaveBeenCalledWith(
      "depth-estimation",
      DA_V2_MODEL_ID,
      { device: "webgpu", dtype: "q4f16" },
    );
    expect(result).toEqual({
      estimator: fakeEstimator,
      device: "webgpu",
      dtype: "q4f16",
    });
  });

  it("falls back from WebGPU to WASM q8 and invokes onFallbackToWasm", async () => {
    const fallbackEstimator = vi.fn() as unknown as DepthEstimator;
    const pipelineMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("WebGPU init failed"))
      .mockResolvedValueOnce(fallbackEstimator);
    mockTransformers(pipelineMock);
    const onFallbackToWasm = vi.fn();

    const result = await loadDepthEstimator({
      webgpu: true,
      dtype: "q4f16",
      wasmPaths: { mjs: "/ort/a.mjs", wasm: "/ort/a.wasm" },
      onFallbackToWasm,
    });

    expect(onFallbackToWasm).toHaveBeenCalledTimes(1);
    expect(pipelineMock).toHaveBeenCalledTimes(2);
    expect(pipelineMock).toHaveBeenNthCalledWith(
      1,
      "depth-estimation",
      DA_V2_MODEL_ID,
      { device: "webgpu", dtype: "q4f16" },
    );
    expect(pipelineMock).toHaveBeenNthCalledWith(
      2,
      "depth-estimation",
      DA_V2_MODEL_ID,
      { device: "wasm", dtype: "q8" },
    );
    expect(result).toEqual({
      estimator: fallbackEstimator,
      device: "wasm",
      dtype: "q8",
    });
  });

  it("rethrows without falling back when already targeting WASM", async () => {
    const pipelineMock = vi.fn().mockRejectedValue(new Error("wasm failed"));
    mockTransformers(pipelineMock);
    const onFallbackToWasm = vi.fn();

    await expect(
      loadDepthEstimator({
        webgpu: false,
        dtype: "q8",
        wasmPaths: { mjs: "/ort/a.mjs", wasm: "/ort/a.wasm" },
        onFallbackToWasm,
      }),
    ).rejects.toThrow("wasm failed");

    expect(onFallbackToWasm).not.toHaveBeenCalled();
    expect(pipelineMock).toHaveBeenCalledTimes(1);
  });

  it("rethrows without falling back when WebGPU fails and WASM SIMD is unsupported", async () => {
    WebAssembly.validate = () => false;
    const pipelineMock = vi.fn().mockRejectedValue(new Error("webgpu failed"));
    mockTransformers(pipelineMock);
    const onFallbackToWasm = vi.fn();

    await expect(
      loadDepthEstimator({
        webgpu: true,
        dtype: "q4f16",
        wasmPaths: { mjs: "/ort/a.mjs", wasm: "/ort/a.wasm" },
        onFallbackToWasm,
      }),
    ).rejects.toThrow("webgpu failed");

    expect(onFallbackToWasm).not.toHaveBeenCalled();
    expect(pipelineMock).toHaveBeenCalledTimes(1);
  });

  it("uses precompressed ORT and /models/gz/ when both HEAD probes return 200", async () => {
    const fakeEstimator = vi.fn() as unknown as DepthEstimator;
    const pipelineMock = vi.fn().mockResolvedValue(fakeEstimator);
    const { env } = mockTransformers(pipelineMock);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });

    await loadDepthEstimator({
      webgpu: false,
      dtype: "q8",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledWith(ORT_WASM_GZ_PATHS.wasm, {
      method: "HEAD",
    });
    expect(fetchMock).toHaveBeenCalledWith(DEPTH_MODEL_GZ_PROBE_URL, {
      method: "HEAD",
    });
    expect(env.backends.onnx.wasm.wasmPaths).toEqual(ORT_WASM_GZ_PATHS);
    expect(env.localModelPath).toBe(DEPTH_LOCAL_MODEL_GZ_PATH);
    expect(env.allowRemoteModels).toBe(false);
    expect(env.allowLocalModels).toBe(true);
  });

  it("falls back to uncompressed ORT and /models/ when HEAD probes return 404 or reject", async () => {
    const fakeEstimator = vi.fn() as unknown as DepthEstimator;
    const pipelineMock = vi.fn().mockResolvedValue(fakeEstimator);
    const { env } = mockTransformers(pipelineMock);
    const fetch404 = vi.fn().mockResolvedValue({ ok: false, status: 404 });

    await loadDepthEstimator({
      webgpu: false,
      dtype: "q8",
      fetchImpl: fetch404 as unknown as typeof fetch,
    });
    expect(env.backends.onnx.wasm.wasmPaths).toEqual(ORT_WASM_PATHS);
    expect(env.localModelPath).toBe(DEPTH_LOCAL_MODEL_PATH);

    const fetchErr = vi.fn().mockRejectedValue(new Error("offline"));
    await loadDepthEstimator({
      webgpu: false,
      dtype: "q8",
      fetchImpl: fetchErr as unknown as typeof fetch,
    });
    expect(env.backends.onnx.wasm.wasmPaths).toEqual(ORT_WASM_PATHS);
    expect(env.localModelPath).toEqual(DEPTH_LOCAL_MODEL_PATH);
  });

  it("runs transformers import and both gzip HEAD probes concurrently", async () => {
    const fakeEstimator = vi.fn() as unknown as DepthEstimator;
    const pipelineMock = vi.fn().mockResolvedValue(fakeEstimator);
    const { env } = mockTransformers(pipelineMock);

    let resolveOrt!: (res: { ok: boolean }) => void;
    let resolveModel!: (res: { ok: boolean }) => void;
    const started: string[] = [];

    const fetchMock = vi.fn((url: string) => {
      started.push(url);
      if (url === ORT_WASM_GZ_PATHS.wasm) {
        return new Promise<{ ok: boolean }>((r) => {
          resolveOrt = r;
        });
      }
      if (url === DEPTH_MODEL_GZ_PROBE_URL) {
        return new Promise<{ ok: boolean }>((r) => {
          resolveModel = r;
        });
      }
      return Promise.resolve({ ok: false });
    });

    const pending = loadDepthEstimator({
      webgpu: false,
      dtype: "q8",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // Both HEAD probes must have started immediately before either resolves.
    expect(started).toEqual([ORT_WASM_GZ_PATHS.wasm, DEPTH_MODEL_GZ_PROBE_URL]);
    expect(pipelineMock).not.toHaveBeenCalled();

    resolveModel({ ok: true });
    resolveOrt({ ok: true });
    await pending;

    expect(env.backends.onnx.wasm.wasmPaths).toEqual(ORT_WASM_GZ_PATHS);
    expect(env.localModelPath).toBe(DEPTH_LOCAL_MODEL_GZ_PATH);
    expect(pipelineMock).toHaveBeenCalledTimes(1);
  });
});

describe("gzip asset HEAD probes", () => {
  it("resolveOrtWasmPaths returns gz paths on 200 and plain paths on 404 or error", async () => {
    expect(
      await resolveOrtWasmPaths(
        vi.fn().mockResolvedValue({ ok: true }) as unknown as typeof fetch,
      ),
    ).toEqual(ORT_WASM_GZ_PATHS);
    expect(
      await resolveOrtWasmPaths(
        vi.fn().mockResolvedValue({
          ok: false,
          status: 404,
        }) as unknown as typeof fetch,
      ),
    ).toEqual(ORT_WASM_PATHS);
    expect(
      await resolveOrtWasmPaths(
        vi.fn().mockRejectedValue(new Error("net")) as unknown as typeof fetch,
      ),
    ).toEqual(ORT_WASM_PATHS);
  });

  it("resolveDepthModelPath returns /models/gz/ on 200 and /models/ on 404 or error", async () => {
    expect(
      await resolveDepthModelPath(
        vi.fn().mockResolvedValue({ ok: true }) as unknown as typeof fetch,
      ),
    ).toBe(DEPTH_LOCAL_MODEL_GZ_PATH);
    expect(
      await resolveDepthModelPath(
        vi.fn().mockResolvedValue({
          ok: false,
          status: 404,
        }) as unknown as typeof fetch,
      ),
    ).toBe(DEPTH_LOCAL_MODEL_PATH);
    expect(
      await resolveDepthModelPath(
        vi.fn().mockRejectedValue(new Error("net")) as unknown as typeof fetch,
      ),
    ).toBe(DEPTH_LOCAL_MODEL_PATH);
  });
});
