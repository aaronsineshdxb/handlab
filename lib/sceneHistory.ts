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
