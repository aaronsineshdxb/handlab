import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { cycleSelectionIndex } from "../sceneControl";
import type { ShapeName } from "../engine";
import type { VrShapeName } from "../vr-engine";
import {
  ORBIT_CONTROLS_EPSILON,
  buildSceneObjectSummaries,
  cycleMeshSelection,
  findNearestMesh,
  orbitThreeCamera,
  selectMeshByIndex,
  serializeSceneMeshes,
  updateOrbitControlsDirty,
  zoomThreeCamera,
} from "./sceneHelpers";

function makeMesh(
  colorHex: number,
  pos: [number, number, number] = [0, 0, 0],
  rot: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] = [1, 1, 1],
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(),
    new THREE.MeshStandardMaterial({ color: colorHex }),
  );
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.rotation.set(rot[0], rot[1], rot[2]);
  mesh.scale.set(scale[0], scale[1], scale[2]);
  return mesh;
}

describe("cycleSelectionIndex", () => {
  it("returns null when count is zero or negative", () => {
    expect(cycleSelectionIndex(0, -1, 1)).toBeNull();
    expect(cycleSelectionIndex(0, 0, -1)).toBeNull();
    expect(cycleSelectionIndex(-2, 0, 1)).toBeNull();
  });

  it("picks first or last index when nothing is currently selected", () => {
    expect(cycleSelectionIndex(3, -1, 1)).toBe(0);
    expect(cycleSelectionIndex(3, -1, 0)).toBe(0);
    expect(cycleSelectionIndex(3, -1, -1)).toBe(2);
    expect(cycleSelectionIndex(3, 99, 1)).toBe(0);
    expect(cycleSelectionIndex(3, 99, -1)).toBe(2);
  });

  it("wraps around in both directions", () => {
    expect(cycleSelectionIndex(3, 0, 1)).toBe(1);
    expect(cycleSelectionIndex(3, 2, 1)).toBe(0);
    expect(cycleSelectionIndex(3, 0, -1)).toBe(2);
    expect(cycleSelectionIndex(3, 1, -1)).toBe(0);
    expect(cycleSelectionIndex(1, 0, 1)).toBe(0);
    expect(cycleSelectionIndex(1, 0, -1)).toBe(0);
  });
});

describe("buildSceneObjectSummaries", () => {
  it("maps spawnables with hex colors, positions, selection flag, and fallback color", () => {
    const m1 = makeMesh(0x2563eb, [1, 2, 3]);
    const m2 = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshNormalMaterial(),
    );
    m2.position.set(-1, 0.5, 4);

    const summaries = buildSceneObjectSummaries(
      [m1, m2],
      m2,
      (m) => (m === m1 ? "cube" : "sphere"),
      "#ef4444",
    );

    expect(summaries).toEqual([
      {
        index: 0,
        shape: "cube",
        color: "#2563eb",
        position: [1, 2, 3],
        selected: false,
      },
      {
        index: 1,
        shape: "sphere",
        color: "#ef4444",
        position: [-1, 0.5, 4],
        selected: true,
      },
    ]);
  });
});

describe("selectMeshByIndex", () => {
  it("clears selection and toasts when index is null", () => {
    const calls: string[] = [];
    const m1 = makeMesh(0x2563eb, [1.25, -0.5, 2.0]);
    selectMeshByIndex([m1], null, {
      setSelected: (m) => calls.push(`select:${m === null ? "null" : "mesh"}`),
      shapeOf: () => "cube",
      toast: (msg) => calls.push(`toast:${msg}`),
    });

    expect(calls).toEqual(["select:null", "toast:selection cleared"]);
  });

  it("returns early without side effects for out-of-bounds indices", () => {
    const setSelected = vi.fn();
    const shapeOf = vi.fn<() => ShapeName>(() => "cube");
    const toast = vi.fn();
    const m1 = makeMesh(0x2563eb);

    selectMeshByIndex([m1], -1, { setSelected, shapeOf, toast });
    selectMeshByIndex([m1], 1, { setSelected, shapeOf, toast });
    selectMeshByIndex([m1], Number.NaN, { setSelected, shapeOf, toast });

    expect(setSelected).not.toHaveBeenCalled();
    expect(shapeOf).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("selects target mesh and emits formatted coordinate toast in order", () => {
    const events: string[] = [];
    const m1 = makeMesh(0x2563eb, [0, 0, 0]);
    const m2 = makeMesh(0xef4444, [1.24, -0.56, 3]);

    selectMeshByIndex([m1, m2], 1, {
      setSelected: (m) => events.push(`select:${m === m2 ? "m2" : "other"}`),
      shapeOf: () => "torus",
      toast: (msg) => events.push(`toast:${msg}`),
    });

    expect(events).toEqual([
      "select:m2",
      "toast:selected #2 torus at (1.2, -0.6, 3.0)",
    ]);
  });
});

describe("orbitThreeCamera", () => {
  it("applies fallback offset when camera is at controls target and clamps polar angle", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(1, 2, 3);
    const controls = {
      target: new THREE.Vector3(1, 2, 3),
      update: vi.fn(),
    };
    const scratchVec = new THREE.Vector3();
    const scratchSph = new THREE.Spherical();

    // Degenerate zero offset falls back to [0, 1.2, 3.2], then clamps phi to upper bound.
    orbitThreeCamera(
      camera,
      controls,
      scratchVec,
      scratchSph,
      0.5,
      10,
      [0, 1.2, 3.2],
    );

    expect(controls.update).toHaveBeenCalledTimes(1);
    const offset = camera.position.clone().sub(controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    expect(sph.phi).toBeCloseTo(Math.PI - 0.15, 5);
    expect(sph.radius).toBeCloseTo(Math.hypot(0, 1.2, 3.2), 5);

    // Extreme negative dPolar clamps to lower bound 0.15.
    orbitThreeCamera(
      camera,
      controls,
      scratchVec,
      scratchSph,
      0,
      -10,
      [0, 1.2, 3.2],
    );
    const sph2 = new THREE.Spherical().setFromVector3(
      camera.position.clone().sub(controls.target),
    );
    expect(sph2.phi).toBeCloseTo(0.15, 5);
    expect(controls.update).toHaveBeenCalledTimes(2);
  });
});

describe("zoomThreeCamera", () => {
  it("clamps zoom distance to controls bounds and falls back when controls bounds are 0 or omitted", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 0, 5);
    const controls = {
      target: new THREE.Vector3(0, 0, 0),
      minDistance: 0,
      maxDistance: 0,
      update: vi.fn(),
    };
    const scratchVec = new THREE.Vector3();

    // Zoom in past fallback minDistance (3)
    zoomThreeCamera(camera, controls, scratchVec, -10, [0, 0.3, 8.5], 3, 16);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(3, 5);

    // Zoom out past fallback maxDistance (16)
    zoomThreeCamera(camera, controls, scratchVec, 50, [0, 0.3, 8.5], 3, 16);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(16, 5);
    expect(controls.update).toHaveBeenCalledTimes(2);
  });

  it("uses fallback offset when camera coincides with target", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 0.4, 0);
    const controls = {
      target: new THREE.Vector3(0, 0.4, 0),
      minDistance: 1,
      maxDistance: 16,
      update: vi.fn(),
    };
    const scratchVec = new THREE.Vector3();

    zoomThreeCamera(camera, controls, scratchVec, 0, [0, 1.2, 3.2], 1, 16);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(
      Math.hypot(0, 1.2, 3.2),
      5,
    );
    expect(controls.update).toHaveBeenCalledTimes(1);
  });
});

describe("findNearestMesh", () => {
  it("returns the closest mesh strictly inside radius r using distanceToSquared", () => {
    const mBoundary = makeMesh(0x2563eb, [1.0, 0, 0]);
    const mFar = makeMesh(0x22c55e, [0.8, 0, 0]);
    const mNear = makeMesh(0xef4444, [0.3, 0, 0]);

    const distSqSpy = vi.spyOn(THREE.Vector3.prototype, "distanceToSquared");
    const distSpy = vi.spyOn(THREE.Vector3.prototype, "distanceTo");

    const origin = new THREE.Vector3(0, 0, 0);
    expect(findNearestMesh([mBoundary, mFar, mNear], origin, 1.0)).toBe(mNear);
    // Exact boundary distance === r is excluded (strictly inside radius).
    expect(findNearestMesh([mBoundary], origin, 1.0)).toBeNull();
    // Non-positive radius never matches.
    expect(findNearestMesh([mNear], origin, 0)).toBeNull();
    expect(findNearestMesh([mNear], origin, -1)).toBeNull();

    expect(distSqSpy).toHaveBeenCalled();
    expect(distSpy).not.toHaveBeenCalled();
    distSqSpy.mockRestore();
    distSpy.mockRestore();
  });
});

describe("serializeSceneMeshes", () => {
  it("serializes meshes to v1 { s, c, p, r, k } records and preserves VrShapeName typing", () => {
    const m1 = makeMesh(0x2563eb, [1, 2, 3], [0.1, 0.2, 0.3], [1, 1.5, 2]);
    const m2 = makeMesh(0xef4444, [-1, 0, 4], [0, 0, 0], [0.5, 0.5, 0.5]);

    const records = serializeSceneMeshes<VrShapeName>([m1, m2], (m) =>
      m === m1 ? "capsule" : "sphere",
    );

    const typedShape: VrShapeName = records[0].s;
    expect(typedShape).toBe("capsule");
    expect(records).toEqual([
      {
        s: "capsule",
        c: "#2563eb",
        p: [1, 2, 3],
        r: [0.1, 0.2, 0.3],
        k: [1, 1.5, 2],
      },
      {
        s: "sphere",
        c: "#ef4444",
        p: [-1, 0, 4],
        r: [0, 0, 0],
        k: [0.5, 0.5, 0.5],
      },
    ]);
  });
});

describe("cycleMeshSelection", () => {
  it("toasts when empty and cycles selection forward when meshes exist", () => {
    const selectByIndex = vi.fn();
    const toast = vi.fn();

    cycleMeshSelection([], null, 1, selectByIndex, toast);
    expect(toast).toHaveBeenCalledWith("no placed solids to select");
    expect(selectByIndex).not.toHaveBeenCalled();

    const m1 = makeMesh(0x2563eb);
    const m2 = makeMesh(0xef4444);
    cycleMeshSelection([m1, m2], null, 1, selectByIndex, toast);
    expect(selectByIndex).toHaveBeenCalledWith(0);

    cycleMeshSelection([m1, m2], m1, 1, selectByIndex, toast);
    expect(selectByIndex).toHaveBeenLastCalledWith(1);
  });
});

describe("updateOrbitControlsDirty", () => {
  it("guards inTick and detects position, target, and quaternion changes above epsilon", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 2, 8);
    const controls = {
      target: new THREE.Vector3(0, 0, 0),
      update: vi.fn(() => false),
    };
    const ticks: boolean[] = [];

    expect(
      updateOrbitControlsDirty(camera, controls, (v) => ticks.push(v)),
    ).toBe(false);
    expect(ticks).toEqual([true, false]);

    controls.update.mockImplementationOnce(() => {
      camera.position.x += Math.sqrt(ORBIT_CONTROLS_EPSILON) * 2;
      return false;
    });
    expect(updateOrbitControlsDirty(camera, controls, () => {})).toBe(true);

    controls.update.mockImplementationOnce(() => {
      controls.target.y += Math.sqrt(ORBIT_CONTROLS_EPSILON) * 2;
      return false;
    });
    expect(updateOrbitControlsDirty(camera, controls, () => {})).toBe(true);

    controls.update.mockImplementationOnce(() => {
      camera.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.01);
      return false;
    });
    expect(updateOrbitControlsDirty(camera, controls, () => {})).toBe(true);

    const throwTicks: boolean[] = [];
    controls.update.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    expect(() =>
      updateOrbitControlsDirty(camera, controls, (v) => throwTicks.push(v)),
    ).toThrow("boom");
    expect(throwTicks).toEqual([true, false]);
  });
});
