import type { DepthDtype } from "../caps";
import {
  DA_V2_MODEL_ID,
  DEPTH_ENV_OVERRIDES,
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

export interface DepthWorkerInferInMsg {
  type: "infer";
  bitmap: ImageBitmap;
}

/** Messages posted from the main thread to workers/depth.worker.ts. */
export type DepthWorkerInMsg = { type: "init" } | DepthWorkerInferInMsg;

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

export interface LoadDepthEstimatorOptions {
  webgpu: boolean;
  dtype: DepthDtype;
  wasmPaths: typeof ORT_WASM_PATHS;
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
  const { pipeline, env } = await import("@huggingface/transformers");
  if (env.backends?.onnx?.wasm) {
    env.backends.onnx.wasm.wasmPaths = opts.wasmPaths;
    env.backends.onnx.wasm.numThreads = 1;
  }
  Object.assign(env, DEPTH_ENV_OVERRIDES);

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
