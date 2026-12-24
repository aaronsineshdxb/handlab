import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { HandLabEngine, type ClipAxis, type StudioMaterial } from "./engine";

interface TrackedMaterial {
  mat: THREE.MeshStandardMaterial;
  needsUpdateCount: () => number;
  resetCount: () => void;
}

function createTrackedMaterial(): TrackedMaterial {
  const mat = new THREE.MeshStandardMaterial();
  let count = 0;
  const origDesc = Object.getOwnPropertyDescriptor(
    THREE.Material.prototype,
    "needsUpdate",
  );
  Object.defineProperty(mat, "needsUpdate", {
    configurable: true,
    set(v: boolean) {
      if (v) count += 1;
      origDesc?.set?.call(this, v);
    },
  });
  return {
    mat,
    needsUpdateCount: () => count,
    resetCount: () => {
      count = 0;
    },
  };
}

function fakeStudioEngine(materialCount = 4) {
  const tracked = Array.from({ length: materialCount }, () =>
    createTrackedMaterial(),
  );
  const forEachSpy = vi.fn((fn: (m: THREE.MeshStandardMaterial) => void) => {
    tracked.forEach((t) => fn(t.mat));
  });

  const engine = {
    wireframe: false,
    matMode: "standard" as StudioMaterial,
    detail: 1,
    clipAxis: null as ClipAxis,
    clipPos: 0,
    clipPlane: new THREE.Plane(new THREE.Vector3(0, -1, 0), 0),
    clipHelper: null as THREE.Mesh | null,
    scene: new THREE.Scene(),
    matCache: { forEach: forEachSpy },
    clipPlanesList: HandLabEngine.prototype["clipPlanesList"],
    applyStudioProps: HandLabEngine.prototype["applyStudioProps"],
    setWireframe: HandLabEngine.prototype.setWireframe,
    setMaterialMode: HandLabEngine.prototype.setMaterialMode,
    setClip: HandLabEngine.prototype.setClip,
  };

  const totalNeedsUpdate = () =>
    tracked.reduce((sum, t) => sum + t.needsUpdateCount(), 0);
  const resetCounts = () => {
    tracked.forEach((t) => t.resetCount());
    forEachSpy.mockClear();
  };

  return { engine, tracked, forEachSpy, totalNeedsUpdate, resetCounts };
}

describe("HandLabEngine Studio setters", () => {
  it("skips matCache iteration and needsUpdate when setMaterialMode receives the same mode", () => {
    const { engine, forEachSpy, totalNeedsUpdate } = fakeStudioEngine(6);

    engine.setMaterialMode("standard");
    engine.setMaterialMode("standard");

    expect(forEachSpy).not.toHaveBeenCalled();
    expect(totalNeedsUpdate()).toBe(0);
  });

  it("updates cached materials and sets needsUpdate once per material when matMode changes", () => {
    const { engine, tracked, forEachSpy, totalNeedsUpdate, resetCounts } =
      fakeStudioEngine(4);

    engine.setMaterialMode("clay");
    expect(forEachSpy).toHaveBeenCalledTimes(1);
    expect(totalNeedsUpdate()).toBe(4);
    for (const { mat } of tracked) {
      expect(mat.roughness).toBeCloseTo(0.92);
      expect(mat.metalness).toBe(0);
      expect(mat.flatShading).toBe(false);
    }

    resetCounts();
    engine.setMaterialMode("clay");
    expect(forEachSpy).not.toHaveBeenCalled();
    expect(totalNeedsUpdate()).toBe(0);

    engine.setMaterialMode("flat");
    expect(forEachSpy).toHaveBeenCalledTimes(1);
    expect(totalNeedsUpdate()).toBe(4);
    for (const { mat } of tracked) {
      expect(mat.flatShading).toBe(true);
    }
  });

  it("skips matCache iteration when setWireframe receives the same value", () => {
    const { engine, tracked, forEachSpy, resetCounts } = fakeStudioEngine(3);

    engine.setWireframe(false);
    expect(forEachSpy).not.toHaveBeenCalled();

    engine.setWireframe(true);
    expect(forEachSpy).toHaveBeenCalledTimes(1);
    for (const { mat } of tracked) {
      expect(mat.wireframe).toBe(true);
    }

    resetCounts();
    engine.setWireframe(true);
    expect(forEachSpy).not.toHaveBeenCalled();
  });

  it("preserves setClip on/off shader recompilation guard and avoids needsUpdate over 60 slice ticks", () => {
    const { engine, tracked, totalNeedsUpdate, resetCounts } =
      fakeStudioEngine(6);

    // Toggling clipping on (null -> "y") must mark cached materials dirty.
    engine.setClip("y", 0);
    expect(totalNeedsUpdate()).toBe(6);
    expect(engine.clipHelper?.visible).toBe(true);

    resetCounts();

    // Dragging the slice slider for 60 ticks while clipping stays active must
    // update the shared plane uniform in place with 0 needsUpdate assignments.
    for (let i = 1; i <= 60; i++) {
      const pos = -2 + (4 * i) / 60;
      engine.setWireframe(false);
      engine.setMaterialMode("standard");
      engine.setClip("y", pos);
    }
    expect(totalNeedsUpdate()).toBe(0);
    expect(engine.clipPlane.constant).toBeCloseTo(2, 5);
    expect(engine.clipHelper?.position.y).toBeCloseTo(2, 5);

    // Toggling clipping off ("y" -> null) must mark cached materials dirty again.
    engine.setClip(null, 2);
    expect(totalNeedsUpdate()).toBe(6);
    expect(engine.clipHelper?.visible).toBe(false);
    for (const { mat } of tracked) {
      expect(mat.clippingPlanes).toEqual([]);
    }
  });
});
