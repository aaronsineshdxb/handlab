import { useCallback, useEffect, useRef, type RefObject } from "react";

/**
 * Transfers focus to a replacement element on the next render commit after a
 * user-initiated action unmounts the currently focused control.
 */
export function useFocusTransition(): (
  target: RefObject<HTMLElement | null>,
) => void {
  const pendingRef = useRef<RefObject<HTMLElement | null> | null>(null);

  const requestFocus = useCallback((target: RefObject<HTMLElement | null>) => {
    pendingRef.current = target;
  }, []);

  useEffect(() => {
    const target = pendingRef.current;
    if (!target?.current) return;
    pendingRef.current = null;
    target.current.focus();
  });

  return requestFocus;
}
