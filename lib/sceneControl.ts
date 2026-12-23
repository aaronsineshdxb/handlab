import type { ShapeName } from "./engine";

export interface SceneObjectSummary {
  index: number;
  shape: ShapeName;
  color: string;
  position: [number, number, number];
  selected: boolean;
}

export interface SceneControlApi {
  selectObjectByIndex: (index: number | null) => void;
  cycleSelection: (delta?: number) => void;
  nudgeSelectedOrCursor: (dx: number, dy: number, dz: number) => void;
  deleteSelected: () => boolean;
  dropLinePointAtCursor: () => void;
  finishLine: () => void;
  orbitCameraBy: (dAzimuth: number, dPolar: number) => void;
  zoomCameraBy: (delta: number) => void;
  resetCameraView: () => void;
  getSceneObjects: () => SceneObjectSummary[];
}

export const KEYBOARD_STEP = 0.35;
export const KEYBOARD_FINE_STEP = 0.1;
export const ORBIT_STEP = 0.22;
export const ORBIT_FINE_STEP = 0.08;
export const ZOOM_STEP = 0.7;
export const ZOOM_FINE_STEP = 0.25;

export function isEditableEventTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    el.isContentEditable
  );
}

export function formatCoords(x: number, y: number, z: number): string {
  return `(${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)})`;
}
