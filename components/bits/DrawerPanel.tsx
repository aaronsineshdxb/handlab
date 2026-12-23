"use client";

import { useRef, type ReactNode, type RefObject } from "react";
import { motion, type HTMLMotionProps } from "motion/react";
import { CloseXIcon } from "../icons";
import { useFocusPanel } from "../../lib/useFocusPanel";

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
  autoFocus?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  motionProps?: Pick<
    HTMLMotionProps<"aside">,
    "initial" | "animate" | "exit" | "transition"
  >;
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
  autoFocus = true,
  returnFocusRef,
  motionProps,
  children,
}: DrawerPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const { close } = useFocusPanel({
    isOpen: true,
    autoFocus,
    onClose,
    panelRef,
    initialFocusRef: headingRef,
    returnFocusRef,
  });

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
    <motion.aside
      ref={panelRef}
      id={id}
      className={className}
      aria-label={ariaLabel}
      tabIndex={-1}
      {...motionProps}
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
    </motion.aside>
  );
}
