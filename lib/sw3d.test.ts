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
