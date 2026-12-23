import { mapDistribution } from "./fusion";

/** One depth map as workers/depth.worker.ts posts it to the main thread. */
export interface PackedDepthMap {
  data: Float32Array;
  w: number;
  h: number;
  median: number;
  std: number;
}

/**
 * The transformers.js `depth-estimation` pipeline callable. Its inputs are
 * `RawImage | string | URL | Blob | HTMLCanvasElement | OffscreenCanvas`
 * (RawImage.read) — an ImageBitmap is none of those.
 */
export type DepthEstimator = (
  input: OffscreenCanvas | HTMLCanvasElement,
) => Promise<{
  predicted_depth: { data: Float32Array | ArrayLike<number>; dims: number[] };
}>;

/**
 * Normalise one pipeline output into a map that owns its buffer (so it can
 * be transferred) plus its distribution. Median/std are computed once per
 * inference rather than on the main thread, so the 30Hz sample() never
 * re-sorts (see mapDistribution).
 */
export function packDepth(
  out: Awaited<ReturnType<DepthEstimator>>,
): PackedDepthMap {
  const dims = out.predicted_depth.dims; // [H, W]
  const h = dims[0];
  const w = dims[1];
  const src = out.predicted_depth.data;
  const data =
    src instanceof Float32Array &&
    src.byteOffset === 0 &&
    src.byteLength === src.buffer.byteLength
      ? src
      : Float32Array.from(src);
  const { median, std } = mapDistribution(data, w, h);
  return { data, w, h, median, std };
}

/**
 * Run one inference on a decoded video frame and pack the result.
 *
 * The frame is an ImageBitmap, which the pipeline rejects with "Unsupported
 * input type: object" — it is drawn onto an OffscreenCanvas first. That
 * rejection is invisible from the main thread (every inference simply fails),
 * so inferFrame.test.ts pins the accepted input type.
 */
export async function inferDepth(
  est: DepthEstimator,
  frame: ImageBitmap,
): Promise<PackedDepthMap> {
  const canvas = new OffscreenCanvas(frame.width, frame.height);
  const g = canvas.getContext("2d");
  if (!g) throw new Error("depth worker: no 2d context");
  g.drawImage(frame, 0, 0);
  return packDepth(await est(canvas));
}
