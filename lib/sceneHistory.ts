import { showToast, showToastWithUndo } from "./toast";

/**
 * Bounded snapshot history stack for scene undo/redo.
 *
 * Kept dependency-free so desktop 3D (`HandLabEngine`), 2D fallback
 * (`HandLabFallbackEngine`), and VR (`VRHandLabEngine`) share identical
 * history semantics and memory bounds.
 */
export const DEFAULT_HISTORY_LIMIT = 30;

export class SceneHistory<T> {
  private undoStack: T[] = [];
  private redoStack: T[] = [];
  private readonly maxStates: number;

  constructor(maxStates = DEFAULT_HISTORY_LIMIT) {
    this.maxStates = Math.max(1, maxStates);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoCount(): number {
    return this.undoStack.length;
  }

  get redoCount(): number {
    return this.redoStack.length;
  }

  /** Record a snapshot taken before a mutating action; clears redo history. */
  push(snapshot: T): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > this.maxStates) {
      this.undoStack.splice(0, this.undoStack.length - this.maxStates);
    }
    this.redoStack.length = 0;
  }

  /** Step backward: push `current` onto redo stack and return prior snapshot. */
  undo(current: T): T | null {
    const prev = this.undoStack.pop();
    if (prev === undefined) return null;
    this.redoStack.push(current);
    if (this.redoStack.length > this.maxStates) {
      this.redoStack.splice(0, this.redoStack.length - this.maxStates);
    }
    return prev;
  }

  /** Step forward: push `current` onto undo stack and return next snapshot. */
  redo(current: T): T | null {
    const next = this.redoStack.pop();
    if (next === undefined) return null;
    this.undoStack.push(current);
    if (this.undoStack.length > this.maxStates) {
      this.undoStack.splice(0, this.undoStack.length - this.maxStates);
    }
    return next;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}

export function stepHistory<T>(
  history: SceneHistory<T> | null | undefined,
  direction: "undo" | "redo",
  toastEl: HTMLElement | null | undefined,
  capture: () => T,
  apply: (snapshot: T) => void,
): boolean {
  if (!history) return false;
  const target =
    direction === "undo" ? history.undo(capture()) : history.redo(capture());
  if (target === null) return false;
  apply(target);
  showToast(toastEl, direction === "undo" ? "Undone" : "Redone", 1400);
  return true;
}

const CLEAR_COPY = {
  solids: ["no solids to clear", "Scene cleared", "solid", "solids"],
  lines: ["no lines to clear", "Lines cleared", "chain", "chains"],
} as const;

export type ClearKind = keyof typeof CLEAR_COPY;

export function clearWithUndo(
  kind: ClearKind,
  count: number,
  toastEl: HTMLElement | null | undefined,
  onClear: () => void,
  onUndo: () => void,
  afterToast?: () => void,
): boolean {
  const [empty, prefix, singular, plural] = CLEAR_COPY[kind];
  if (count === 0) {
    showToast(toastEl, empty, 1400);
    return false;
  }
  onClear();
  showToastWithUndo(
    toastEl,
    `${prefix} · ${count} ${count === 1 ? singular : plural} removed`,
    onUndo,
  );
  afterToast?.();
  return true;
}
