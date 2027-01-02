import type { ShapeName } from "./engine";
import { handleSharedLabShortcut } from "./labShortcuts";
import { canFireSingleKeyShortcut } from "./shortcuts";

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

export type SceneKeyboardApi<TShape = ShapeName> = Pick<
  SceneControlApi,
  | "nudgeSelectedOrCursor"
  | "orbitCameraBy"
  | "zoomCameraBy"
  | "cycleSelection"
  | "dropLinePointAtCursor"
  | "resetCameraView"
  | "deleteSelected"
> & {
  placeCurrentShape: () => void;
  setShape?: (shape: TShape) => void;
  recenter?: () => void;
  setLineMode?: (on: boolean) => void;
  undo?: () => void;
  redo?: () => void;
};

export interface SceneKeyboardDispatchOptions<TShape = ShapeName> {
  lineMode: boolean;
  shapes?: readonly TShape[];
  shortcutsEnabled?: boolean;
  onEscape?: () => void;
  onEnter?: (e: KeyboardEvent) => void;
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

/**
 * Stateless keyboard dispatcher shared by WebGL, 2D fallback, and VR engines.
 * Preserves modifier/editable-target guards, canvas-focused repeating
 * non-character navigation, single-key shortcut gating (including repeating
 * camera keys and non-repeating `[`, `]`, `0`, and optional shared lab
 * shortcuts, with `0` camera reset ahead of shared lab shortcuts), Space
 * placement/line-point dropping, engine-specific Escape/Enter hooks, and
 * Delete/Backspace removal.
 */
export function dispatchSceneKeyDown<TShape = ShapeName>(
  e: KeyboardEvent,
  canvas: HTMLElement | null,
  api: SceneKeyboardApi<TShape>,
  options: SceneKeyboardDispatchOptions<TShape>,
): void {
  if (isEditableEventTarget(e.target)) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey && api.undo) {
      e.preventDefault();
      api.undo();
      return;
    }
    if (
      ((k === "z" && e.shiftKey) || (k === "y" && !e.shiftKey && e.ctrlKey)) &&
      api.redo
    ) {
      e.preventDefault();
      api.redo();
      return;
    }
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  const canvasFocused =
    typeof document !== "undefined" &&
    canvas !== null &&
    document.activeElement === canvas;
  const shortcutsEnabled = options.shortcutsEnabled ?? true;

  // Continuous non-character navigation shortcuts (allowed to repeat while canvas is focused)
  if (canvasFocused) {
    const step = e.shiftKey ? KEYBOARD_FINE_STEP : KEYBOARD_STEP;
    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault();
        api.nudgeSelectedOrCursor(-step, 0, 0);
        return;
      case "ArrowRight":
        e.preventDefault();
        api.nudgeSelectedOrCursor(step, 0, 0);
        return;
      case "ArrowUp":
        e.preventDefault();
        api.nudgeSelectedOrCursor(0, step, 0);
        return;
      case "ArrowDown":
        e.preventDefault();
        api.nudgeSelectedOrCursor(0, -step, 0);
        return;
      case "PageUp":
        e.preventDefault();
        api.nudgeSelectedOrCursor(0, 0, step);
        return;
      case "PageDown":
        e.preventDefault();
        api.nudgeSelectedOrCursor(0, 0, -step);
        return;
    }
  }

  // Continuous single-key camera shortcuts (gated by shortcutsEnabled, allowed to repeat)
  if (canFireSingleKeyShortcut(e, canvas, shortcutsEnabled, true)) {
    const orbitStep = e.shiftKey ? ORBIT_FINE_STEP : ORBIT_STEP;
    const zoomStep = e.shiftKey ? ZOOM_FINE_STEP : ZOOM_STEP;
    switch (e.key) {
      case "w":
      case "W":
        e.preventDefault();
        api.orbitCameraBy(0, -orbitStep);
        return;
      case "s":
      case "S":
        e.preventDefault();
        api.orbitCameraBy(0, orbitStep);
        return;
      case "a":
      case "A":
        e.preventDefault();
        api.orbitCameraBy(orbitStep, 0);
        return;
      case "d":
      case "D":
        e.preventDefault();
        api.orbitCameraBy(-orbitStep, 0);
        return;
      case "+":
      case "=":
        e.preventDefault();
        api.zoomCameraBy(-zoomStep);
        return;
      case "-":
      case "_":
        e.preventDefault();
        api.zoomCameraBy(zoomStep);
        return;
    }
  }

  if (e.repeat) return;

  if (canvasFocused && (e.key === " " || e.code === "Space")) {
    e.preventDefault();
    if (options.lineMode) api.dropLinePointAtCursor();
    else api.placeCurrentShape();
    return;
  }

  if (canFireSingleKeyShortcut(e, canvas, shortcutsEnabled)) {
    if (e.key === "[") {
      e.preventDefault();
      api.cycleSelection(-1);
      return;
    }
    if (e.key === "]") {
      e.preventDefault();
      api.cycleSelection(1);
      return;
    }
    if (e.key === "0") {
      e.preventDefault();
      api.resetCameraView();
      return;
    }
    if (
      options.shapes &&
      handleSharedLabShortcut(e, {
        shapes: options.shapes,
        setShape: (s) => api.setShape?.(s),
        recenter: () => api.recenter?.(),
        toggleLineMode: () => api.setLineMode?.(!options.lineMode),
        placeCurrentShape: () => api.placeCurrentShape(),
      })
    ) {
      return;
    }
  }

  if (e.key === "Escape") {
    options.onEscape?.();
  } else if (e.key === "Enter") {
    options.onEnter?.(e);
  } else if (e.key === "Delete" || e.key === "Backspace") {
    if (api.deleteSelected()) {
      e.preventDefault();
    }
  }
}

export function formatCoords(x: number, y: number, z: number): string {
  return `(${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)})`;
}

export function cycleSelectionIndex(
  count: number,
  currentIndex: number,
  delta = 1,
): number | null {
  if (count <= 0) return null;
  const step = delta >= 0 ? 1 : -1;
  if (currentIndex < 0 || currentIndex >= count) {
    return step > 0 ? 0 : count - 1;
  }
  return (currentIndex + step + count) % count;
}
