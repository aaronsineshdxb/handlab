/**
 * Dedicated worker owning Depth Anything V2 inference (Transformers.js + ORT).
 *
 * On non-WebGPU devices the q8/WASM pipeline runs on the CPU — on the main
 * thread each ~700ms inference froze the whole UI, and those devices are
 * exactly the ones the q8 path targets. Here the pipeline lives in its own
 * thread: the main thread ships a 256px crop as a transferable ImageBitmap
 * every INFER_MS, and receives a packed Float32Array depth map with
 * median/std precomputed (lib/depth/fusion.ts mapDistribution), so the 30Hz
 * sample() stays O(1) on the main thread.
 *
 * Protocol (main-side client: DepthAnythingV2Provider in
 * lib/depth/monocular.ts):
 *   main → worker   { type: "init" }        { type: "infer", bitmap }
 *   worker → main   { type: "ready", device, dtype }
 *                   { type: "map", data, w, h, median, std, ms }
 *                   { type: "error", msg }  (init failure)
 *                   { type: "inferError", msg }  (one inference failed)
 *
 * Capability probing (WebGPU, wasm SIMD, dtype choice) happens in the worker
 * — navigator.gpu and WebAssembly exist in dedicated worker scope — so the
 * main thread pays nothing for depth until the user enables it.
 */

import { isConstrainedDevice, pickDepthDtype, readDeviceSignals } from "../lib/caps";
import {
  ORT_WASM_GZ_PATHS,
  ORT_WASM_PATHS,
  supportsWasmSimd,
} from "../lib/depth/config";
import { inferDepth, type DepthEstimator } from "../lib/depth/inferFrame";
import {
  DEPTH_UNSUPPORTED_ERROR,
  hasWebGPU,
  loadDepthEstimator,
  type DepthWorkerInMsg,
  type DepthWorkerInferInMsg,
  type DepthWorkerOutMsg,
} from "../lib/depth/runtime";

// Minimal worker-scope typing (repo tsconfig uses the "dom" lib).
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<DepthWorkerInMsg>) => void) | null;
  postMessage: (msg: DepthWorkerOutMsg, transfer?: Transferable[]) => void;
};

let estimator: DepthEstimator | null = null;

/**
 * Prefer the precompressed ONNX Runtime (25MB -> ~6MB over the wire).
 *
 * next.config.ts serves /ort/gz/* with Content-Encoding: gzip, so the
 * browser decodes it transparently and ORT still receives the raw binary.
 * The generated sibling is missing on a checkout that never ran
 * scripts/compress-assets.mjs, so probe once and fall back to the plain file.
 */
async function ortWasmPaths(): Promise<typeof ORT_WASM_PATHS> {
  try {
    const res = await fetch(ORT_WASM_GZ_PATHS.wasm, { method: "HEAD" });
    if (res.ok) return ORT_WASM_GZ_PATHS;
  } catch {
    /* fall through to the plain runtime */
  }
  return ORT_WASM_PATHS;
}

async function init(): Promise<void> {
  const webgpu = await hasWebGPU();
  if (!webgpu && !supportsWasmSimd()) {
    ctx.postMessage({
      type: "error",
      msg: DEPTH_UNSUPPORTED_ERROR,
    });
    return;
  }
  const dtype = pickDepthDtype({
    hasWebGPU: webgpu,
    constrained: isConstrainedDevice(readDeviceSignals()),
  });
  const loaded = await loadDepthEstimator({
    webgpu,
    dtype,
    wasmPaths: await ortWasmPaths(),
  });
  estimator = loaded.estimator;
  ctx.postMessage({
    type: "ready",
    device: loaded.device,
    dtype: loaded.dtype,
  });
}

async function infer(msg: DepthWorkerInferInMsg): Promise<void> {
  const est = estimator;
  if (!est) {
    msg.bitmap.close();
    ctx.postMessage({ type: "inferError", msg: "depth model not ready" });
    return;
  }
  const t0 = performance.now();
  try {
    // Transformers.js cannot read an ImageBitmap: inferDepth decodes the
    // frame onto an OffscreenCanvas the pipeline accepts.
    const { data, w, h, median, std } = await inferDepth(est, msg.bitmap);
    ctx.postMessage(
      {
        type: "map",
        data,
        w,
        h,
        median,
        std,
        ms: performance.now() - t0,
      },
      [data.buffer],
    );
  } catch (err) {
    ctx.postMessage({
      type: "inferError",
      msg: err instanceof Error ? err.message : String(err),
    });
  } finally {
    msg.bitmap.close();
  }
}

ctx.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "init") {
    init().catch((err) =>
      ctx.postMessage({
        type: "error",
        msg: err instanceof Error ? err.message : String(err),
      }),
    );
  } else if (msg.type === "infer") {
    infer(msg);
  }
};
