"use client";

import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { CloseXIcon } from "../icons";
import { useFocusPanel } from "../../lib/useFocusPanel";
import type { MotionPhase } from "./useAnimatedPresence";

export interface DrawerPanelProps {
  id: string;
  className: string;
  headClassName?: string;
  ariaLabel: string;
  title: ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  closeClassName?: string;
  headerActions?: ReactNode;
  actionsClassName?: string;
  isOpen?: boolean;
  autoFocus?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  motionState?: MotionPhase;
  onMotionEnd?: () => void;
  children: ReactNode;
}

export default function DrawerPanel({
  id,
  className,
  headClassName = "sc-drawer__head",
  ariaLabel,
  title,
  onClose,
  closeLabel = "Close",
  closeClassName,
  headerActions,
  actionsClassName = "solid-math__actions",
  isOpen = true,
  autoFocus = true,
  returnFocusRef,
  motionState,
  onMotionEnd,
  children,
}: DrawerPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);

  const { close } = useFocusPanel({
    isOpen,
    autoFocus,
    onClose,
    panelRef,
    initialFocusRef: headingRef,
    returnFocusRef,
  });

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    let rafId = 0;
    const updateScrollCue = () => {
      const overflow = el.scrollHeight > el.clientHeight + 2;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      setHasMoreBelow(overflow && !atBottom);
    };
    const scheduleUpdate = () => {
      if (typeof window === "undefined") {
        updateScrollCue();
        return;
      }
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        updateScrollCue();
      });
    };
    updateScrollCue();
    el.addEventListener("scroll", updateScrollCue, { passive: true });
    window.addEventListener("resize", scheduleUpdate);
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(scheduleUpdate)
        : null;
    ro?.observe(el);
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(scheduleUpdate)
        : null;
    mo?.observe(el, { childList: true, subtree: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      el.removeEventListener("scroll", updateScrollCue);
      window.removeEventListener("resize", scheduleUpdate);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [isOpen]);

  const closeButton = onClose ? (
    <button
      type="button"
      className={closeClassName}
      aria-label={closeLabel}
      onClick={close}
    >
      <CloseXIcon size={14} />
    </button>
  ) : null;

  return (
    <aside
      ref={panelRef}
      id={id}
      className={className}
      aria-label={ariaLabel}
      tabIndex={-1}
      data-motion={motionState}
      data-scroll-more={hasMoreBelow ? "true" : undefined}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) onMotionEnd?.();
      }}
    >
      <div className={headClassName}>
        <h2 ref={headingRef} tabIndex={-1}>
          {title}
        </h2>
        {headerActions ? (
          <div className={actionsClassName}>
            {headerActions}
            {closeButton}
          </div>
        ) : (
          closeButton
        )}
      </div>
      {children}
      <div className="sc-drawer__scroll-fade" aria-hidden="true" />
    </aside>
  );
}
