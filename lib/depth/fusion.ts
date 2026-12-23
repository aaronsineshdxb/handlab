import type { DepthSample } from "./types";

/**
 * Pure depth-fusion helpers (DOM-free, unit-tested).
 *
 * Units: cursor depth is measured in WORLD units along the camera's forward
 * axis, because that is how the engine applies it
 * (`addScaledVector(camForward, -smoothZ)`) and how the scene box limits
 * it. The classic palm-size baseline yields `(size - anchor) * PALM_GAIN`;
 * the monocular provider converts its z-score deltas with MONO_GAIN so both
 * samples share the same scale and can be blended directly.
 */

/**
 * Usable cursor-depth range, in world units.
 *
 * The cursor is clamped to the scene box (z: -4..4) and the second-hand
 * height slider spans exactly this range, so it is also the depth the
 * palm/monocular providers can actually deliver. Everything below is scaled
 * against this number: a gain that over-drives it just pins the cursor
 * against the wall (the old ±9 clamp against a ±4 box did exactly that —
 * depth read as a near/far switch instead of a slider).
 */
export const DEPTH_RANGE = 4;

/**
 * Palm-size delta to cursor-depth gain.
 *
 * The palm scale runs ~.12 (far) to ~.32 (near) — a span of 0.2. Mapping
 * that whole span onto the usable range gives 4 / 0.2 = 20: a hand pushed
 * all the way from far to near travels the full depth, and nothing over-
 * drives it. The old gain of 45 pushed the same span to 9 units, i.e. 2.25x
 * more than the box allows, so half the gesture was dead zone.
 */
export const PALM_GAIN = 20;

/**
 * Maps a fingertip z-score delta to cursor-depth units. Tunable.
 *
 * A normal push toward the camera moves the fingertip z-score by ~1.5, which
 * should travel about half the range; ~3 (a big lunge) reaches the limit.
 */
export const MONO_GAIN = 1.3;
export const MONO_WEIGHT = 0.55;
export const MIN_CONFIDENCE = 0.25;

export function clampDepth(v: number, lo = -DEPTH_RANGE, hi = DEPTH_RANGE): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Compute strided median and standard deviation for a depth map once per
 * inference (~1k reads on a 256px-wide map). Caching these on the DepthMap
 * avoids sorting ~1k floats on every 30Hz hand-tracking tick.
 */
export function mapDistribution(
  data: ArrayLike<number>,
  w: number,
  h: number,
): { median: number; std: number } {
  const n = w * h;
  const stride = Math.max(1, Math.floor(n / 1024));
  const count = Math.ceil(n / stride);
  const vals = new Float32Array(count);
  let mean = 0;
  let k = 0;
  for (let i = 0; i < n; i += stride) {
    const v = data[i];
    vals[k++] = v;
    mean += v;
  }
  const len = Math.max(1, k);
  mean /= len;
  let va = 0;
  for (let i = 0; i < k; i++) {
    const d = vals[i] - mean;
    va += d * d;
  }
  const std = Math.sqrt(va / len);
  vals.subarray(0, k).sort();
  const median = vals[Math.floor(k / 2)] ?? 0;
  return { median, std };
}

/**
 * Bilinear tip sample (u,v in 0..1, unmirrored video space).
 * Depth Anything V2: bigger predicted_depth = nearer.
 */
export function sampleTip(
  data: ArrayLike<number>,
  w: number,
  h: number,
  u: number,
  v: number,
  fallback = 0,
): number {
  if (w <= 0 || h <= 0) return fallback;
  const fx = Math.min(Math.max(0, w - 1), Math.max(0, u * w));
  const fy = Math.min(Math.max(0, h - 1), Math.max(0, v * h));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const row0 = y0 * w;
  const row1 = y1 * w;
  const v00 = data[row0 + x0] ?? fallback;
  const v10 = data[row0 + x1] ?? fallback;
  const v01 = data[row1 + x0] ?? fallback;
  const v11 = data[row1 + x1] ?? fallback;
  const ix0 = v00 + (v10 - v00) * tx;
  const ix1 = v01 + (v11 - v01) * tx;
  return ix0 + (ix1 - ix0) * ty;
}

/**
 * Frame statistics for a cached depth map. Returns median + std of the frame
 * plus the bilinear tip value.
 */
export function frameStats(
  data: ArrayLike<number>,
  w: number,
  h: number,
  u: number,
  v: number,
): { tip: number; median: number; std: number } {
  const { median, std } = mapDistribution(data, w, h);
  const tip = sampleTip(data, w, h, u, v, median);
  return { tip, median, std };
}

/** Scale-invariant fingertip closeness: z-score of the tip vs the frame. */
export function tipZ(tip: number, median: number, std: number): number {
  return (tip - median) / (std + 1e-6);
}

/**
 * Blend the palm baseline with an optional monocular sample.
 * Low-confidence (< MIN_CONFIDENCE) or missing mono samples are ignored,
 * so the cursor never depends on a stale neural net.
 */
export function fuseDepth(
  palmDz: number,
  mono: DepthSample | null,
  weight = MONO_WEIGHT,
): number {
  if (!mono || !Number.isFinite(mono.dzMeters) || mono.confidence < MIN_CONFIDENCE)
    return palmDz;
  const w = Math.min(0.75, Math.max(0, weight));
  return palmDz * (1 - w) + clampDepth(mono.dzMeters) * w;
}

/** Confidence from map age: fresh (<1s) = 1, stale (>4s) = 0. */
export function freshness(nowMs: number, mapMs: number): number {
  const age = nowMs - mapMs;
  if (age < 1000) return 1;
  if (age > 4000) return 0;
  return 1 - (age - 1000) / 3000;
}
