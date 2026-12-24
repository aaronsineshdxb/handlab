import { describe, expect, it, vi } from "vitest";
import type { ClipAxis, StudioMaterial } from "./engine";
import { HandLabFallbackEngine } from "./fallback2d";

function fakeFallbackStudioEngine() {
  const syncSw3dFlags = vi.fn();
  const engine = {
    wireframe: false,
    matMode: "standard" as StudioMaterial,
    detail: 1,
    clipAxis: null as ClipAxis,
    clipPos: 0,
    syncSw3dFlags,
    setWireframe: HandLabFallbackEngine.prototype.setWireframe,
    setMaterialMode: HandLabFallbackEngine.prototype.setMaterialMode,
    setDetail: HandLabFallbackEngine.prototype.setDetail,
    setClip: HandLabFallbackEngine.prototype.setClip,
  };
  return { engine, syncSw3dFlags };
}

describe("HandLabFallbackEngine Studio setters", () => {
  it("skips syncSw3dFlags when setWireframe receives the same value", () => {
    const { engine, syncSw3dFlags } = fakeFallbackStudioEngine();

    engine.setWireframe(false);
    expect(syncSw3dFlags).not.toHaveBeenCalled();

    engine.setWireframe(true);
    expect(engine.wireframe).toBe(true);
    expect(syncSw3dFlags).toHaveBeenCalledTimes(1);

    engine.setWireframe(true);
    expect(syncSw3dFlags).toHaveBeenCalledTimes(1);
  });

  it("skips syncSw3dFlags when setMaterialMode receives the same mode", () => {
    const { engine, syncSw3dFlags } = fakeFallbackStudioEngine();

    engine.setMaterialMode("standard");
    expect(syncSw3dFlags).not.toHaveBeenCalled();

    engine.setMaterialMode("clay");
    expect(engine.matMode).toBe("clay");
    expect(syncSw3dFlags).toHaveBeenCalledTimes(1);

    engine.setMaterialMode("clay");
    expect(syncSw3dFlags).toHaveBeenCalledTimes(1);
  });

  it("clamps and rounds detail before comparing in setDetail", () => {
    const { engine, syncSw3dFlags } = fakeFallbackStudioEngine();

    // Default detail is 1; values rounding to 1 should skip syncSw3dFlags.
    engine.setDetail(1);
    engine.setDetail(1.2);
    expect(syncSw3dFlags).not.toHaveBeenCalled();

    engine.setDetail(5); // clamps to 2
    expect(engine.detail).toBe(2);
    expect(syncSw3dFlags).toHaveBeenCalledTimes(1);

    engine.setDetail(10); // still clamps to 2
    expect(syncSw3dFlags).toHaveBeenCalledTimes(1);

    engine.setDetail(-3); // clamps to 0
    expect(engine.detail).toBe(0);
    expect(syncSw3dFlags).toHaveBeenCalledTimes(2);
  });

  it("clamps pos before comparing in setClip", () => {
    const { engine, syncSw3dFlags } = fakeFallbackStudioEngine();

    // Default is axis=null, pos=0; NaN/Infinity coerce to 0 and skip sync.
    engine.setClip(null, 0);
    engine.setClip(null, Number.NaN);
    engine.setClip(null, Number.POSITIVE_INFINITY);
    expect(syncSw3dFlags).not.toHaveBeenCalled();

    engine.setClip("y", 5); // clamps to 3
    expect(engine.clipAxis).toBe("y");
    expect(engine.clipPos).toBe(3);
    expect(syncSw3dFlags).toHaveBeenCalledTimes(1);

    // Out-of-range values that clamp to the same 3 must skip syncSw3dFlags.
    engine.setClip("y", 3);
    engine.setClip("y", 99);
    expect(syncSw3dFlags).toHaveBeenCalledTimes(1);

    engine.setClip("y", -5); // clamps to -3
    expect(engine.clipPos).toBe(-3);
    expect(syncSw3dFlags).toHaveBeenCalledTimes(2);

    engine.setClip("y", -12); // still clamps to -3
    expect(syncSw3dFlags).toHaveBeenCalledTimes(2);
  });

  it("invokes syncSw3dFlags once per tick over 60 slice slider ticks", () => {
    const { engine, syncSw3dFlags } = fakeFallbackStudioEngine();

    engine.setClip("y", 0);
    syncSw3dFlags.mockClear();

    for (let i = 1; i <= 60; i++) {
      const pos = -2 + (4 * i) / 60;
      engine.setWireframe(false);
      engine.setMaterialMode("standard");
      engine.setDetail(1);
      engine.setClip("y", pos);
    }

    expect(syncSw3dFlags).toHaveBeenCalledTimes(60);
    expect(engine.clipPos).toBeCloseTo(2, 5);
  });
});
