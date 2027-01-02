import type { DepthDtype } from "../caps";

export const DA_V2_MODEL_ID = "onnx-community/depth-anything-v2-small";

export const DEPTH_BYTES: Record<DepthDtype, string> = {
  q4f16: "~19MB",
  q8: "~27MB",
};

export const DEPTH_LOCAL_MODEL_PATH = "/models/";

/**
 * Precompressed Depth Anything V2 model tree (scripts/compress-assets.mjs).
 * next.config.ts serves /models/gz/* with Content-Encoding: gzip so the
 * browser decodes transparently while keeping connect-src 'self'.
 */
export const DEPTH_LOCAL_MODEL_GZ_PATH = "/models/gz/";

export const DEPTH_MODEL_GZ_PROBE_URL = `${DEPTH_LOCAL_MODEL_GZ_PATH}${DA_V2_MODEL_ID}/config.json`;

export const DEPTH_ENV_OVERRIDES = {
  allowLocalModels: true,
  allowRemoteModels: false,
  localModelPath: DEPTH_LOCAL_MODEL_PATH,
  useBrowserCache: false,
  useWasmCache: false,
} as const;

export const ORT_WASM_PATHS = {
  mjs: "/ort/ort-wasm-simd-threaded.asyncify.mjs",
  wasm: "/ort/ort-wasm-simd-threaded.asyncify.wasm",
};

/**
 * Precompressed ONNX Runtime build (scripts/compress-assets.mjs).
 *
 * The runtime is 25MB raw and ~6MB gzipped; next.config.ts serves the
 * /ort/gz/ tree with Content-Encoding: gzip, so the browser decodes it
 * transparently and ORT still gets the raw binary. Only the .wasm is worth
 * compressing — the .mjs glue loader is 52KB.
 */
export const ORT_WASM_GZ_PATHS = {
  mjs: ORT_WASM_PATHS.mjs,
  wasm: "/ort/gz/ort-wasm-simd-threaded.asyncify.wasm",
};

// Minimal valid WASM module using a v128 instruction — instantiates iff the
// engine has wasm SIMD. Matches lib/handAssets.ts SIMD_PROBE.
const WASM_SIMD_PROBE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00,
  0x01, 0x7b, 0x03, 0x02, 0x01, 0x00, 0x0a, 0x0a, 0x01, 0x08, 0x00, 0x41, 0x00,
  0xfd, 0x0f, 0xfd, 0x62, 0x0b,
]);

export function supportsWasmSimd(): boolean {
  try {
    return (
      typeof WebAssembly !== "undefined" &&
      typeof WebAssembly.validate === "function" &&
      WebAssembly.validate(WASM_SIMD_PROBE)
    );
  } catch {
    return false;
  }
}
