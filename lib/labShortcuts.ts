/* Shared keyboard shortcut helpers for HandLab engines.
 * Keeps WebGL and 2D fallback palette/mode shortcuts in lockstep without
 * importing engine modules (avoiding circular dependencies).
 */

export interface ShortcutKeyEvent {
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  repeat: boolean;
  shiftKey: boolean;
  code: string;
  key: string;
  target: EventTarget | null;
}

export interface SharedLabShortcutHandlers<TShape> {
  shapes: readonly TShape[];
  setShape: (shape: TShape) => void;
  recenter: () => void;
  toggleLineMode: () => void;
  placeCurrentShape: () => void;
}

/** Returns true when keyboard focus is inside a text-entry control. */
export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(
    el &&
      (el.tagName === "INPUT" ||
        el.tagName === "TEXTAREA" ||
        el.isContentEditable),
  );
}

/**
 * Handles keyboard shortcuts shared by HandLabEngine and Fallback2DEngine.
 * Returns true if the event was handled or suppressed (modifiers, key repeat,
 * editable focus, or a matched shared shortcut); returns false if the caller
 * should continue to engine-specific key handling.
 */
export function handleSharedLabShortcut<TShape>(
  e: ShortcutKeyEvent,
  handlers: SharedLabShortcutHandlers<TShape>,
): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return true;
  if (isEditableTarget(e.target)) return true;

  if (e.shiftKey && e.code.startsWith("Digit")) {
    // Shift+1..5 reach the 11th..15th palette shapes, which `1–0` cannot
    // select. Shift+6..9 fall through the shapes.length guard.
    const i = 9 + +e.code.slice(5);
    if (i > 9 && i < handlers.shapes.length) {
      handlers.setShape(handlers.shapes[i]);
    }
    return true;
  }

  if ((e.key >= "1" && e.key <= "9") || e.key === "0") {
    const i = e.key === "0" ? 9 : +e.key - 1;
    if (i < handlers.shapes.length) handlers.setShape(handlers.shapes[i]);
    return true;
  }

  if (e.key === "r" || e.key === "R") {
    handlers.recenter();
    return true;
  }
  if (e.key === "l" || e.key === "L") {
    handlers.toggleLineMode();
    return true;
  }
  // Place the current solid without leaving line mode (same as the
  // toolbar "place" button; Shift+click is the mouse equivalent).
  if (e.key === "p" || e.key === "P") {
    handlers.placeCurrentShape();
    return true;
  }

  return false;
}
