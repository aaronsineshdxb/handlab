import type * as THREE from "three";
import type { ShapeName } from "../engine";
import {
  cycleSelectionIndex,
  formatCoords,
  type SceneObjectSummary,
} from "../sceneControl";

export const ORBIT_CONTROLS_EPSILON = 1e-10;

export interface OrbitCameraControls {
  target: THREE.Vector3;
  minDistance?: number;
  maxDistance?: number;
  update: () => boolean | void;
}

export interface SelectMeshCallbacks {
  setSelected: (mesh: THREE.Mesh | null) => void;
  shapeOf: (mesh: THREE.Mesh) => ShapeName;
  toast: (message: string) => void;
}

export interface SerializedSceneMesh<TShape extends ShapeName = ShapeName> {
  s: TShape;
  c: string;
  p: [number, number, number];
  r: [number, number, number];
  k: [number, number, number];
}

export function buildSceneObjectSummaries(
  spawnables: readonly THREE.Mesh[],
  selected: THREE.Mesh | null,
  shapeOf: (mesh: THREE.Mesh) => ShapeName,
  fallbackColor: string,
): SceneObjectSummary[] {
  return spawnables.map((m, index) => {
    const mat = m.material as THREE.MeshStandardMaterial | undefined;
    const color = mat?.color ? `#${mat.color.getHexString()}` : fallbackColor;
    return {
      index,
      shape: shapeOf(m),
      color,
      position: [m.position.x, m.position.y, m.position.z],
      selected: m === selected,
    };
  });
}

export function selectMeshByIndex(
  spawnables: readonly THREE.Mesh[],
  index: number | null,
  callbacks: SelectMeshCallbacks,
): void {
  if (index === null) {
    callbacks.setSelected(null);
    callbacks.toast("selection cleared");
    return;
  }
  const target = spawnables[index];
  if (!target) return;
  callbacks.setSelected(target);
  const shape = callbacks.shapeOf(target);
  const p = target.position;
  callbacks.toast(
    `selected #${index + 1} ${shape} at ${formatCoords(p.x, p.y, p.z)}`,
  );
}

export function cycleMeshSelection(
  spawnables: readonly THREE.Mesh[],
  selected: THREE.Mesh | null,
  delta: number,
  selectByIndex: (index: number) => void,
  toast: (message: string) => void,
): void {
  const next = cycleSelectionIndex(
    spawnables.length,
    selected ? spawnables.indexOf(selected) : -1,
    delta,
  );
  if (next === null) toast("no placed solids to select");
  else selectByIndex(next);
}

export function updateOrbitControlsDirty(
  camera: Pick<THREE.Camera, "position" | "quaternion">,
  controls: Pick<OrbitCameraControls, "target" | "update">,
  setInTick: (inTick: boolean) => void,
  epsilon = ORBIT_CONTROLS_EPSILON,
): boolean {
  const { x: px, y: py, z: pz } = camera.position;
  const { x: qx, y: qy, z: qz, w: qw } = camera.quaternion;
  const { x: tx, y: ty, z: tz } = controls.target;
  setInTick(true);
  let updated = false;
  try {
    updated = Boolean(controls.update());
  } finally {
    setInTick(false);
  }
  const { position: p, quaternion: q } = camera;
  const t = controls.target;
  return (
    updated ||
    (p.x - px) ** 2 + (p.y - py) ** 2 + (p.z - pz) ** 2 > epsilon ||
    (t.x - tx) ** 2 + (t.y - ty) ** 2 + (t.z - tz) ** 2 > epsilon ||
    1 - Math.abs(q.x * qx + q.y * qy + q.z * qz + q.w * qw) > epsilon
  );
}

export function orbitThreeCamera(
  camera: Pick<THREE.Camera, "position">,
  controls: OrbitCameraControls,
  scratchVec: THREE.Vector3,
  scratchSpherical: THREE.Spherical,
  dAzimuth: number,
  dPolar: number,
  fallbackOffset: readonly [number, number, number],
): void {
  scratchVec.copy(camera.position).sub(controls.target);
  if (scratchVec.lengthSq() < 1e-6) {
    scratchVec.set(fallbackOffset[0], fallbackOffset[1], fallbackOffset[2]);
  }
  scratchSpherical.setFromVector3(scratchVec);
  scratchSpherical.theta += dAzimuth;
  scratchSpherical.phi = Math.max(
    0.15,
    Math.min(Math.PI - 0.15, scratchSpherical.phi + dPolar),
  );
  scratchVec.setFromSpherical(scratchSpherical);
  camera.position.copy(controls.target).add(scratchVec);
  controls.update();
}

export function zoomThreeCamera(
  camera: Pick<THREE.Camera, "position">,
  controls: OrbitCameraControls,
  scratchVec: THREE.Vector3,
  delta: number,
  fallbackOffset: readonly [number, number, number],
  defaultMinDistance: number,
  defaultMaxDistance = 16,
): void {
  scratchVec.copy(camera.position).sub(controls.target);
  if (scratchVec.lengthSq() < 1e-6) {
    scratchVec.set(fallbackOffset[0], fallbackOffset[1], fallbackOffset[2]);
  }
  const minD = controls.minDistance || defaultMinDistance;
  const maxD = controls.maxDistance || defaultMaxDistance;
  const nextDist = Math.max(minD, Math.min(maxD, scratchVec.length() + delta));
  scratchVec.setLength(nextDist);
  camera.position.copy(controls.target).add(scratchVec);
  controls.update();
}

export function findNearestMesh(
  spawnables: readonly THREE.Mesh[],
  p: THREE.Vector3,
  r = 1.0,
): THREE.Mesh | null {
  if (r <= 0) return null;
  let best: THREE.Mesh | null = null;
  // Squared comparison: distanceTo does a sqrt per object, and this runs on
  // the frame path.
  let bd2 = r * r;
  for (const m of spawnables) {
    const d2 = m.position.distanceToSquared(p);
    if (d2 < bd2) {
      bd2 = d2;
      best = m;
    }
  }
  return best;
}

export function serializeSceneMeshes<TShape extends ShapeName>(
  spawnables: readonly THREE.Mesh[],
  shapeOf: (mesh: THREE.Mesh) => TShape,
): SerializedSceneMesh<TShape>[] {
  return spawnables.map((m) => ({
    s: shapeOf(m),
    c: `#${(m.material as THREE.MeshStandardMaterial).color.getHexString()}`,
    p: [m.position.x, m.position.y, m.position.z],
    r: [m.rotation.x, m.rotation.y, m.rotation.z],
    k: [m.scale.x, m.scale.y, m.scale.z],
  }));
}
