/* Shared single-key shortcut preference and focus guard for WCAG 2.2 SC 2.1.4
 * (Character Key Shortcuts). Single-character shortcuts only fire when enabled
 * AND the interactive workspace canvas has keyboard focus. */

export const SHORTCUTS_KEY = "handlab-single-key-shortcuts";

let memoryShortcutsEnabled: boolean | null = null;

const INTERACTIVE_SELECTOR =
  'input, textarea, select, button, a[href], [contenteditable], [contenteditable="true"], [role="button"], [role="slider"], [role="textbox"], [role="combobox"]';

function isInteractiveElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  if (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.tagName === "BUTTON" ||
    el.tagName === "A"
  ) {
    return true;
  }
  if (typeof el.matches === "function" && el.matches(INTERACTIVE_SELECTOR)) {
    return true;
  }
  return false;
}

/** Read the persisted single-key shortcuts preference, defaulting to `true`.
 *  Falls back to in-memory state when `localStorage` throws (e.g. SecurityError). */
export function loadShortcutsEnabled(): boolean {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(SHORTCUTS_KEY);
      if (raw === "false" || raw === "0") return false;
      if (raw === "true" || raw === "1") return true;
      return true;
    }
  } catch {
    return memoryShortcutsEnabled ?? true;
  }
  return memoryShortcutsEnabled ?? true;
}

/** Persist the single-key shortcuts preference. Updates an in-memory fallback
 *  so toggling still works when `localStorage` is unavailable or throws. */
export function saveShortcutsEnabled(enabled: boolean): void {
  memoryShortcutsEnabled = enabled;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(SHORTCUTS_KEY, enabled ? "true" : "false");
    }
  } catch {
    /* private mode / sandboxed iframe: in-memory state still applies */
  }
}

/** Reset the in-memory fallback (intended for tests). */
export function resetShortcutsMemory(): void {
  memoryShortcutsEnabled = null;
}

export type ShortcutKeyEvent = Pick<
  KeyboardEvent,
  "metaKey" | "ctrlKey" | "altKey" | "repeat" | "target"
>;

/** Returns true only when single-key shortcuts are enabled, no non-shift
 *  modifier or (unless `allowRepeat` is true) key repeat is active, no
 *  interactive control is targeted, and the workspace canvas itself holds
 *  keyboard focus. */
export function canFireSingleKeyShortcut(
  e: ShortcutKeyEvent,
  canvas: HTMLElement | null,
  enabled: boolean,
  allowRepeat = false,
): boolean {
  if (!enabled) return false;
  if (e.metaKey || e.ctrlKey || e.altKey || (!allowRepeat && e.repeat)) {
    return false;
  }
  if (!canvas || typeof document === "undefined") return false;
  if (isInteractiveElement(e.target)) return false;
  if (document.activeElement !== canvas) return false;
  return true;
}
