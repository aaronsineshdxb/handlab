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
 *   main → worker   { type: "init", webgpu, dtype }   { type: "infer", bitmap }
 *   worker → main   { type: "ready", device, dtype }
 *                   { type: "map", data, w, h, median, std, ms }
 *                   { type: "error", msg }  (init failure)
 *                   { type: "inferError", msg }  (one inference failed)
 *
 * Capability probing (WebGPU, wasm SIMD, dtype choice) happens once on the
 * main thread in DepthAnythingV2Provider.start and is forwarded in the init
 * message so startup never pays for a second WebGPU adapter probe.
 */

import { inferDepth, type DepthEstimator } from "../lib/depth/inferFrame";
import {
  loadDepthEstimator,
  type DepthWorkerInMsg,
  type DepthWorkerInferInMsg,
  type DepthWorkerInitInMsg,
  type DepthWorkerOutMsg,
} from "../lib/depth/runtime";

// Minimal worker-scope typing (repo tsconfig uses the "dom" lib).
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<DepthWorkerInMsg>) => void) | null;
  postMessage: (msg: DepthWorkerOutMsg, transfer?: Transferable[]) => void;
};

let estimator: DepthEstimator | null = null;

async function init(msg: DepthWorkerInitInMsg): Promise<void> {
  const loaded = await loadDepthEstimator({
    webgpu: msg.webgpu,
    dtype: msg.dtype,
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
    init(msg).catch((err) =>
      ctx.postMessage({
        type: "error",
        msg: err instanceof Error ? err.message : String(err),
      }),
    );
  } else if (msg.type === "infer") {
    infer(msg);
  }
};
