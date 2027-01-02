import { showToast, showToastWithUndo, type ToastOptions } from "./toast";

/**
 * Bounded snapshot history stack for scene undo/redo.
 *
 * Kept dependency-free so desktop 3D (`HandLabEngine`), 2D fallback
 * (`HandLabFallbackEngine`), and VR (`VRHandLabEngine`) share identical
 * history semantics and memory bounds.
 */
export const DEFAULT_HISTORY_LIMIT = 30;
export const DEFAULT_COALESCE_WINDOW_MS = 400;

export interface SceneHistoryOptions {
  /** Sliding time window (ms) for coalescing repeated actions on the same target. */
  coalesceWindowMs?: number;
  /** Clock function returning milliseconds (injectable for deterministic tests). */
  now?: () => number;
}

export interface CoalesceKey {
  action: string;
  target: unknown;
}

export class SceneHistory<T> {
  private undoStack: T[] = [];
  private redoStack: T[] = [];
  private readonly maxStates: number;
  private readonly coalesceWindowMs: number;
  private readonly now: () => number;
  private lastCoalesceAction: string | null = null;
  private lastCoalesceTarget: unknown = null;
  private lastCoalesceAt = -Infinity;

  constructor(
    maxStates = DEFAULT_HISTORY_LIMIT,
    options?: SceneHistoryOptions,
  ) {
    this.maxStates = Math.max(1, maxStates);
    this.coalesceWindowMs = Math.max(
      0,
      options?.coalesceWindowMs ?? DEFAULT_COALESCE_WINDOW_MS,
    );
    this.now = options?.now ?? (() => Date.now());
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

  /**
   * Check whether a repeated action on the same `target` falls within the
   * active coalescing window. When true, refreshes the sliding window
   * timestamp so callers can skip capturing and pushing a new snapshot.
   */
  shouldCoalesce(
    action: string,
    target: unknown,
    windowMs = this.coalesceWindowMs,
  ): boolean {
    if (
      this.undoStack.length === 0 ||
      this.lastCoalesceAction !== action ||
      this.lastCoalesceTarget !== target
    ) {
      return false;
    }
    const current = this.now();
    const elapsed = current - this.lastCoalesceAt;
    if (elapsed >= 0 && elapsed < windowMs) {
      this.lastCoalesceAt = current;
      return true;
    }
    return false;
  }

  /** Clear active coalescing state so subsequent edits start a new snapshot. */
  resetCoalescing(): void {
    this.lastCoalesceAction = null;
    this.lastCoalesceTarget = null;
    this.lastCoalesceAt = -Infinity;
  }

  /** Record a snapshot taken before a mutating action; clears redo history. */
  push(snapshot: T, coalesce?: CoalesceKey): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > this.maxStates) {
      this.undoStack.splice(0, this.undoStack.length - this.maxStates);
    }
    this.redoStack.length = 0;
    if (coalesce) {
      this.lastCoalesceAction = coalesce.action;
      this.lastCoalesceTarget = coalesce.target;
      this.lastCoalesceAt = this.now();
    } else {
      this.resetCoalescing();
    }
  }

  /** Step backward: push `current` onto redo stack and return prior snapshot. */
  undo(current: T): T | null {
    this.resetCoalescing();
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
    this.resetCoalescing();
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
    this.resetCoalescing();
  }
}

export function stepHistory<T>(
  history: SceneHistory<T> | null | undefined,
  direction: "undo" | "redo",
  toastEl: HTMLElement | null | undefined,
  capture: () => T,
  apply: (snapshot: T) => void,
  toastOptions?: ToastOptions,
): boolean {
  if (!history) return false;
  const target =
    direction === "undo" ? history.undo(capture()) : history.redo(capture());
  if (target === null) return false;
  apply(target);
  showToast(
    toastEl,
    direction === "undo" ? "Undone" : "Redone",
    1400,
    undefined,
    toastOptions,
  );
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
  toastOptions?: ToastOptions,
): boolean {
  const [empty, prefix, singular, plural] = CLEAR_COPY[kind];
  if (count === 0) {
    showToast(toastEl, empty, 1400, undefined, toastOptions);
    return false;
  }
  onClear();
  showToastWithUndo(
    toastEl,
    `${prefix} · ${count} ${count === 1 ? singular : plural} removed`,
    onUndo,
    toastOptions,
  );
  afterToast?.();
  return true;
}
