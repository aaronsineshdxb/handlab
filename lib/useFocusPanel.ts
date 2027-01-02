import { useCallback, useEffect, useRef, type RefObject } from "react";

interface ActivePanel {
  id: symbol;
  getElement: () => HTMLElement | null;
  close: () => void;
}

const activePanels: ActivePanel[] = [];
let escapeListenerAttached = false;

function handleWindowKeyDown(e: KeyboardEvent): void {
  if (e.key !== "Escape" || activePanels.length === 0) return;

  const activeEl =
    typeof document !== "undefined" ? document.activeElement : null;
  if (activeEl instanceof Element && activeEl.closest(".toast--action")) {
    return;
  }
  let target: ActivePanel | undefined;

  if (activeEl) {
    for (let i = activePanels.length - 1; i >= 0; i -= 1) {
      const candidate = activePanels[i];
      if (candidate?.getElement()?.contains(activeEl)) {
        target = candidate;
        break;
      }
    }
  }

  if (!target) {
    target = activePanels[activePanels.length - 1];
  }

  if (!target) return;
  e.stopPropagation();
  target.close();
}

function attachEscapeListener(): void {
  if (escapeListenerAttached || typeof window === "undefined") return;
  window.addEventListener("keydown", handleWindowKeyDown, true);
  escapeListenerAttached = true;
}

function detachEscapeListenerIfEmpty(): void {
  if (
    !escapeListenerAttached ||
    activePanels.length > 0 ||
    typeof window === "undefined"
  ) {
    return;
  }
  window.removeEventListener("keydown", handleWindowKeyDown, true);
  escapeListenerAttached = false;
}

export interface UseFocusPanelOptions {
  /** Whether the panel is currently open. Defaults to true for conditionally mounted panels. */
  isOpen?: boolean;
  /** Whether opening/mounting the panel should move focus into it. Defaults to true. */
  autoFocus?: boolean;
  /** Callback invoked when the panel is dismissed (Close button or Escape). */
  onClose?: () => void;
  /** Root element of the panel (used for activeElement containment and fallback focus). */
  panelRef: RefObject<HTMLElement | null>;
  /** Optional heading or element inside the panel to focus on open. Falls back to panelRef. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Optional trigger element to restore focus to when closed via the returned close helper. */
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * Shared focus management for non-modal workbench drawers and side panels:
 * - Moves focus into the panel heading or container when opened by user action
 *   (and skips auto-focus when `autoFocus` is false, e.g. initial desktop load).
 * - Coordinates Escape dismissal across all open panels: closes the panel
 *   containing `document.activeElement`, or the most recently opened panel.
 * - Restores focus to `returnFocusRef` when provided.
 */
export function useFocusPanel({
  isOpen = true,
  autoFocus = true,
  onClose,
  panelRef,
  initialFocusRef,
  returnFocusRef,
}: UseFocusPanelOptions): { close: () => void } {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const returnFocusRefRef = useRef(returnFocusRef);
  returnFocusRefRef.current = returnFocusRef;

  const panelRefRef = useRef(panelRef);
  panelRefRef.current = panelRef;

  const initialFocusRefRef = useRef(initialFocusRef);
  initialFocusRefRef.current = initialFocusRef;

  const close = useCallback(() => {
    const trigger = returnFocusRefRef.current?.current ?? null;
    onCloseRef.current?.();
    if (trigger) {
      queueMicrotask(() => trigger.focus());
    }
  }, []);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current && autoFocus) {
      const target =
        initialFocusRefRef.current?.current ?? panelRefRef.current.current;
      target?.focus();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, autoFocus]);

  useEffect(() => {
    if (!isOpen) return;
    const id = Symbol("focus-panel");
    const entry: ActivePanel = {
      id,
      getElement: () => panelRefRef.current.current,
      close,
    };
    activePanels.push(entry);
    attachEscapeListener();

    return () => {
      const idx = activePanels.findIndex((item) => item.id === id);
      if (idx >= 0) {
        activePanels.splice(idx, 1);
      }
      detachEscapeListenerIfEmpty();
    };
  }, [isOpen, close]);

  return { close };
}
