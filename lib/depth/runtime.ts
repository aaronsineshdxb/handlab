import type { DepthDtype } from "../caps";
import {
  DA_V2_MODEL_ID,
  DEPTH_ENV_OVERRIDES,
  DEPTH_LOCAL_MODEL_GZ_PATH,
  DEPTH_LOCAL_MODEL_PATH,
  DEPTH_MODEL_GZ_PROBE_URL,
  ORT_WASM_GZ_PATHS,
  ORT_WASM_PATHS,
  supportsWasmSimd,
} from "./config";
import type { DepthEstimator } from "./inferFrame";

export const DEPTH_UNSUPPORTED_ERROR =
  "Depth AI requires WebGPU or WebAssembly SIMD (unsupported in this browser)";

export type DepthDevice = "webgpu" | "wasm";

export interface DepthWorkerReadyMsg {
  type: "ready";
  device: DepthDevice;
  dtype: DepthDtype;
}

export interface DepthWorkerErrorMsg {
  type: "error";
  msg: string;
}

export interface DepthWorkerInferErrorMsg {
  type: "inferError";
  /** Why it failed — the provider gives up after repeated failures and
   *  shows this, so a broken inference is never a silent retry loop. */
  msg: string;
}

export interface DepthWorkerMapMsg {
  type: "map";
  data: Float32Array;
  w: number;
  h: number;
  median: number;
  std: number;
  ms: number;
}

/** Messages posted back from workers/depth.worker.ts. */
export type DepthWorkerOutMsg =
  | DepthWorkerReadyMsg
  | DepthWorkerErrorMsg
  | DepthWorkerInferErrorMsg
  | DepthWorkerMapMsg;

export interface DepthWorkerInitInMsg {
  type: "init";
  webgpu: boolean;
  dtype: DepthDtype;
}

export interface DepthWorkerInferInMsg {
  type: "infer";
  bitmap: ImageBitmap;
}

/** Messages posted from the main thread to workers/depth.worker.ts. */
export type DepthWorkerInMsg = DepthWorkerInitInMsg | DepthWorkerInferInMsg;

export async function hasWebGPU(): Promise<boolean> {
  if (typeof navigator === "undefined") return false;
  const gpu = (
    navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }
  ).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

/**
 * Prefer the precompressed ONNX Runtime (26.9MB -> ~6.6MB over the wire).
 *
 * next.config.ts serves /ort/gz/* with Content-Encoding: gzip, so the
 * browser decodes it transparently and ORT still receives the raw binary.
 * Falls back to the plain runtime if scripts/compress-assets.mjs has not run.
 */
export async function resolveOrtWasmPaths(
  fetchImpl: typeof fetch = fetch,
): Promise<typeof ORT_WASM_PATHS> {
  try {
    const res = await fetchImpl(ORT_WASM_GZ_PATHS.wasm, { method: "HEAD" });
    if (res.ok) return ORT_WASM_GZ_PATHS;
  } catch {
    /* fall through to the plain runtime */
  }
  return ORT_WASM_PATHS;
}

/**
 * Prefer precompressed Depth Anything V2 model assets under /models/gz/.
 * Falls back to /models/ when generated gzip siblings are absent.
 */
export async function resolveDepthModelPath(
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  try {
    const res = await fetchImpl(DEPTH_MODEL_GZ_PROBE_URL, { method: "HEAD" });
    if (res.ok) return DEPTH_LOCAL_MODEL_GZ_PATH;
  } catch {
    /* fall through to the plain model tree */
  }
  return DEPTH_LOCAL_MODEL_PATH;
}

export interface LoadDepthEstimatorOptions {
  webgpu: boolean;
  dtype: DepthDtype;
  wasmPaths?: typeof ORT_WASM_PATHS;
  fetchImpl?: typeof fetch;
  onFallbackToWasm?: () => void;
}

export interface LoadedDepthEstimator {
  estimator: DepthEstimator;
  device: DepthDevice;
  dtype: DepthDtype;
}

export async function loadDepthEstimator(
  opts: LoadDepthEstimatorOptions,
): Promise<LoadedDepthEstimator> {
  const [{ pipeline, env }, wasmPaths, localModelPath] = await Promise.all([
    import("@huggingface/transformers"),
    opts.wasmPaths
      ? Promise.resolve(opts.wasmPaths)
      : resolveOrtWasmPaths(opts.fetchImpl),
    resolveDepthModelPath(opts.fetchImpl),
  ]);
  if (env.backends?.onnx?.wasm) {
    env.backends.onnx.wasm.wasmPaths = wasmPaths;
    env.backends.onnx.wasm.numThreads = 1;
  }
  Object.assign(env, DEPTH_ENV_OVERRIDES, { localModelPath });

  const load = (device: DepthDevice, dtype: DepthDtype) =>
    pipeline("depth-estimation", DA_V2_MODEL_ID, {
      device,
      dtype,
    }) as Promise<DepthEstimator>;

  const initialDevice: DepthDevice = opts.webgpu ? "webgpu" : "wasm";
  try {
    const estimator = await load(initialDevice, opts.dtype);
    return { estimator, device: initialDevice, dtype: opts.dtype };
  } catch (err) {
    if (!opts.webgpu || !supportsWasmSimd()) throw err;
    opts.onFallbackToWasm?.();
    const estimator = await load("wasm", "q8");
    return { estimator, device: "wasm", dtype: "q8" };
  }
}
