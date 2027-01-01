import { useCallback, useEffect, useRef, type RefObject } from "react";

export type FocusTargetRef = RefObject<HTMLElement | null>;

function isFocusableCandidate(el: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected) return false;
  if (el.getAttribute("aria-disabled") === "true") return false;
  if (
    el.hasAttribute("disabled") ||
    ("disabled" in el && Boolean((el as { disabled?: unknown }).disabled))
  ) {
    return false;
  }
  return true;
}

/**
 * Transfers focus to the first mounted, enabled candidate element on the next
 * render commit after a user-initiated action disables or unmounts the
 * currently focused control.
 */
export function useFocusTransition(): (
  target: FocusTargetRef | readonly FocusTargetRef[],
) => void {
  const pendingRef = useRef<readonly FocusTargetRef[] | null>(null);

  const requestFocus = useCallback(
    (target: FocusTargetRef | readonly FocusTargetRef[]) => {
      const candidates = Array.isArray(target) ? target : [target];
      pendingRef.current = candidates.length > 0 ? candidates : null;
    },
    [],
  );

  useEffect(() => {
    const targets = pendingRef.current;
    if (!targets) return;
    pendingRef.current = null;
    for (const ref of targets) {
      const el = ref.current;
      if (isFocusableCandidate(el)) {
        el.focus();
        return;
      }
    }
  });

  return requestFocus;
}
