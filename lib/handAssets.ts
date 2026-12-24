/**
 * URLs and cache-warming for the vendored hand-tracking payload
 * (~19.5MB: MediaPipe tasks-vision runtime + hand-landmarker model).
 *
 * Supply-chain hardening (audit §2.1): WASM runtime + hand-landmarker model
 * are vendored under /public so no third-party CDN executes WASM at runtime.
 *   public/wasm/  <- copy of node_modules/@mediapipe/tasks-vision@1.0.1/wasm/
 *   public/models/hand_landmarker.task <- float16/1 from GCS, md5 15318430ea3851670fe9914116a9cfad
 * Re-vendor with: cp node_modules/@mediapipe/tasks-vision/wasm/* public/wasm/
 * and re-download the .task URL below, verifying the md5 against x-goog-hash.
 */

/** Hand-landmarker model (float16, ~7.8MB). */
export const MODEL_URL = "/models/hand_landmarker.task";

/** Directory holding the vendored tasks-vision binaries. */
export const WASM_URL = "/wasm";

/**
 * Precompressed variants (scripts/compress-assets.mjs + Content-Encoding:
 * gzip via next.config.ts). Same bytes; ~13MB less over the wire cold.
 * The engines probe once and fall back to the plain URLs when the generated
 * siblings are missing.
 */
export const WASM_GZ_URL = "/wasm/gz";
export const MODEL_GZ_URL = "/models/gz/hand_landmarker.task";

let gzProbe: Promise<boolean> | null = null;

/** True when the precompressed /gz/ siblings exist (HEAD probe, cached). */
export function gzAssetsAvailable(
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  gzProbe ??= fetchImpl("/wasm/gz/vision_wasm_internal.js", { method: "HEAD" })
    .then((r) => r.ok)
    .catch(() => false);
  return gzProbe;
}

/** Test hook: forget the cached probe result (per-test isolation). */
export function resetGzProbe(): void {
  gzProbe = null;
}

/** The files `FilesetResolver.forVisionTasks` will fetch for this browser —
 *  wasm SIMD support picks the variant, the same check tasks-vision makes. */
export function handAssetUrls(simd: boolean, gz = false): string[] {
  const flavor = simd ? "" : "nosimd_";
  const dir = gz ? WASM_GZ_URL : WASM_URL;
  return [
    `${dir}/vision_wasm_${flavor}internal.js`,
    `${dir}/vision_wasm_${flavor}internal.wasm`,
    gz ? MODEL_GZ_URL : MODEL_URL,
  ];
}

/** 16-byte wasm module using v128 — instantiates iff the engine has wasm SIMD. */
export const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8,
  0, 65, 0, 253, 15, 253, 98, 11,
]);

/**
 * Warm the HTTP cache for the hand-tracking payload while the student is
 * still reading onboarding, instead of on the camera click. Assets are
 * immutable-cached, so MediaPipe's own later fetches hit the cache. Reading
 * each body is what stores it; failures are irrelevant by design.
 *
 * Scheduled at idle: ~13MB of fetches competes with first-paint work for
 * bandwidth otherwise.
 */
export function prefetchHandAssets(fetchImpl: typeof fetch = fetch): void {
  if (typeof WebAssembly === "undefined") return;
  const run = (): void => {
    const simd = WebAssembly.validate(SIMD_PROBE);
    void gzAssetsAvailable(fetchImpl)
      .then((gz) => {
        for (const url of handAssetUrls(simd, gz)) {
          void fetchImpl(url)
            .then((r) => r.arrayBuffer())
            .catch(() => {});
        }
      })
      .catch(() => {});
  };
  const ric =
    typeof window !== "undefined"
      ? (
          window as {
            requestIdleCallback?: (
              cb: () => void,
              opts?: { timeout: number },
            ) => number;
          }
        ).requestIdleCallback
      : undefined;
  // The timeout matters: under a busy render loop or in a throttled tab the
  // browser may never report idle, and a bare requestIdleCallback then
  // starves the prefetch for the whole session.
  if (typeof ric === "function") ric(() => run(), { timeout: 3000 });
  else run();
}
