/**
 * Shared software-WebGL detection used by ShowcaseLab and the detector worker.
 *
 * `isSoftwareWebGL` routes the main-thread engine to the Rust/WASM fallback
 * when WebGL is software-rendered; the detector worker calls
 * `isSoftwareGLRenderer` on its own OffscreenCanvas context — a GPU MediaPipe
 * delegate on top of SwiftShader "succeeds" but pays a GL texture round-trip
 * per frame, measured ~16x slower than the CPU delegate.
 */

const SOFTWARE_GL_RE =
  /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen/i;

export function isSoftwareGLRenderer(renderer: string): boolean {
  return SOFTWARE_GL_RE.test(renderer);
}

/** True when WebGL is backed by a slow CPU software rasterizer (SwiftShader,
 *  llvmpipe, softpipe, WARP, Mesa Offscreen) where the Rust/WASM 3D engine is
 *  significantly faster. */
export function isSoftwareWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const cv = document.createElement("canvas");
    const gl =
      (cv.getContext("webgl2") as WebGLRenderingContext | null) ??
      (cv.getContext("webgl") as WebGLRenderingContext | null);
    if (!gl) return false;
    try {
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? "")
        : String(gl.getParameter(gl.RENDERER) ?? "");
      return isSoftwareGLRenderer(renderer);
    } finally {
      const lose = gl.getExtension("WEBGL_lose_context");
      lose?.loseContext();
    }
  } catch {
    return false;
  }
}
