// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { isSoftwareGLRenderer, isSoftwareWebGL } from "./softwareGl";

interface MockGlOpts {
  unmaskedRenderer?: string | null;
  renderer?: string | null;
  hasDebugExt?: boolean;
  hasLoseExt?: boolean;
  throwOnGetParameter?: boolean;
}

function makeMockGl(opts: MockGlOpts = {}) {
  const {
    unmaskedRenderer = "ANGLE (Apple, Apple M2, OpenGL 4.1)",
    renderer = "WebKit WebGL",
    hasDebugExt = true,
    hasLoseExt = true,
    throwOnGetParameter = false,
  } = opts;
  const loseContext = vi.fn();
  const UNMASKED_RENDERER_WEBGL = 37446;
  const RENDERER = 7937;

  const gl = {
    RENDERER,
    getExtension: vi.fn((name: string) => {
      if (name === "WEBGL_debug_renderer_info") {
        return hasDebugExt ? { UNMASKED_RENDERER_WEBGL } : null;
      }
      if (name === "WEBGL_lose_context") {
        return hasLoseExt ? { loseContext } : null;
      }
      return null;
    }),
    getParameter: vi.fn((param: number) => {
      if (throwOnGetParameter) throw new Error("getParameter failed");
      if (param === UNMASKED_RENDERER_WEBGL) return unmaskedRenderer;
      if (param === RENDERER) return renderer;
      return null;
    }),
  };

  return { gl, loseContext };
}

describe("isSoftwareGLRenderer", () => {
  it.each([
    "Google SwiftShader",
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
    "llvmpipe (LLVM 15.0.7, 256 bits)",
    "softpipe",
    "Software Rasterizer",
    "Microsoft Basic Render Driver",
    "Mesa OffScreen",
  ])("identifies software renderer: %s", (renderer) => {
    expect(isSoftwareGLRenderer(renderer)).toBe(true);
  });

  it.each([
    "ANGLE (Apple, Apple M2, OpenGL 4.1)",
    "ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Direct3D11 vs_5_0 ps_5_0)",
    "Mesa Intel(R) Iris(R) Xe Graphics (ADL GT2)",
    "AMD Radeon Pro 5500M OpenGL Engine",
    "",
  ])(
    "identifies hardware or unknown renderer as non-software: %s",
    (renderer) => {
      expect(isSoftwareGLRenderer(renderer)).toBe(false);
    },
  );
});

describe("isSoftwareWebGL", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("returns true for a software WebGL2 renderer and releases the context", () => {
    const { gl, loseContext } = makeMockGl({
      unmaskedRenderer:
        "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader)",
    });
    const getContext = vi.fn((type: string) => (type === "webgl2" ? gl : null));
    vi.spyOn(document, "createElement").mockReturnValue({
      getContext,
    } as unknown as HTMLCanvasElement);

    expect(isSoftwareWebGL()).toBe(true);
    expect(getContext).toHaveBeenCalledWith("webgl2");
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("returns false for a hardware WebGL2 renderer and releases the context", () => {
    const { gl, loseContext } = makeMockGl({
      unmaskedRenderer: "ANGLE (Apple, Apple M2, OpenGL 4.1)",
    });
    const getContext = vi.fn((type: string) => (type === "webgl2" ? gl : null));
    vi.spyOn(document, "createElement").mockReturnValue({
      getContext,
    } as unknown as HTMLCanvasElement);

    expect(isSoftwareWebGL()).toBe(false);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("falls back to webgl context and gl.RENDERER when webgl2 and debug info are unavailable", () => {
    const { gl, loseContext } = makeMockGl({
      hasDebugExt: false,
      renderer: "Mesa OffScreen",
    });
    const getContext = vi.fn((type: string) => (type === "webgl" ? gl : null));
    vi.spyOn(document, "createElement").mockReturnValue({
      getContext,
    } as unknown as HTMLCanvasElement);

    expect(isSoftwareWebGL()).toBe(true);
    expect(getContext).toHaveBeenCalledWith("webgl2");
    expect(getContext).toHaveBeenCalledWith("webgl");
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("returns false when no WebGL context is available", () => {
    const getContext = vi.fn(() => null);
    vi.spyOn(document, "createElement").mockReturnValue({
      getContext,
    } as unknown as HTMLCanvasElement);

    expect(isSoftwareWebGL()).toBe(false);
  });

  it("returns false and still releases the context when getParameter throws", () => {
    const { gl, loseContext } = makeMockGl({ throwOnGetParameter: true });
    vi.spyOn(document, "createElement").mockReturnValue({
      getContext: vi.fn(() => gl),
    } as unknown as HTMLCanvasElement);

    expect(isSoftwareWebGL()).toBe(false);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("returns false when document.createElement throws", () => {
    vi.spyOn(document, "createElement").mockImplementation(() => {
      throw new Error("canvas unavailable");
    });

    expect(isSoftwareWebGL()).toBe(false);
  });

  it("returns false safely when document is undefined (SSR or worker scope)", () => {
    vi.stubGlobal("document", undefined);
    expect(isSoftwareWebGL()).toBe(false);
  });
});
