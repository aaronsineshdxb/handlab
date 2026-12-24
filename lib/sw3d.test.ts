import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The committed WASM binary is compiled from rust/sw3d, so its bytes change
 * with the Rust source while its URL does not — and /wasm/* is served
 * immutable for a year. The build stamps the content hash into the URL; this
 * guards that stamp, because losing it means returning browsers keep running
 * a rasterizer that no longer matches the source.
 */
const VERSION_ENV = "NEXT_PUBLIC_SW3D_WASM_VERSION";

async function loadWith(version: string | undefined) {
  vi.resetModules();
  if (version === undefined) delete process.env[VERSION_ENV];
  else process.env[VERSION_ENV] = version;
  return await import("./sw3d");
}

afterEach(() => {
  delete process.env[VERSION_ENV];
  vi.resetModules();
});

describe("sw3d wasm URLs", () => {
  it("stamps the build version onto both URLs", async () => {
    const { SW3D_WASM_URL, SW3D_WASM_GZ_URL } = await loadWith("abc123def456");
    expect(SW3D_WASM_URL).toBe("/wasm/handlab_sw3d.wasm?v=abc123def456");
    expect(SW3D_WASM_GZ_URL).toBe("/wasm/gz/handlab_sw3d.wasm?v=abc123def456");
  });

  it("serves the plain URL when no version is available", async () => {
    const { SW3D_WASM_URL, SW3D_WASM_GZ_URL } = await loadWith(undefined);
    expect(SW3D_WASM_URL).toBe("/wasm/handlab_sw3d.wasm");
    expect(SW3D_WASM_GZ_URL).toBe("/wasm/gz/handlab_sw3d.wasm");
  });
});

describe("sw3d adaptive resolution scaling", () => {
  it("steps down on sustained slow frames, holds in deadband, and steps back up when fast", async () => {
    const { nextSw3dAdaptiveScale } = await import("./fallback2d");
    // Slow frame (>14ms) steps down monotonically to 0.5 floor
    expect(nextSw3dAdaptiveScale(1, 18)).toBe(0.85);
    expect(nextSw3dAdaptiveScale(0.85, 18)).toBe(0.72);
    expect(nextSw3dAdaptiveScale(0.72, 18)).toBe(0.6);
    expect(nextSw3dAdaptiveScale(0.6, 18)).toBe(0.5);
    expect(nextSw3dAdaptiveScale(0.5, 18)).toBe(0.5);

    // Hysteresis deadband (7..14ms) holds steady
    expect(nextSw3dAdaptiveScale(0.72, 10)).toBe(0.72);

    // Fast frame (<7ms) steps back up to 1.0 ceiling
    expect(nextSw3dAdaptiveScale(0.5, 4)).toBe(0.6);
    expect(nextSw3dAdaptiveScale(0.85, 4)).toBe(1);
    expect(nextSw3dAdaptiveScale(1, 4)).toBe(1);
  });
});
