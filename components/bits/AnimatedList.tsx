"use client";

import type { CSSProperties, ReactNode } from "react";
import { useReducedMotion } from "../../lib/useReducedMotion";

/** React Bits AnimatedList pattern, one-shot stagger via CSS keyframes.
 *  Static list under reduced-motion. Items keep their own semantics — this
 *  only staggers. */
export default function AnimatedList({
  children,
  className = "alist",
  itemClassName = "alist__item",
}: {
  children: ReactNode[];
  className?: string;
  itemClassName?: string;
}) {
  const reduce = useReducedMotion();
  if (reduce) {
    return (
      <ul className={className}>
        {children.map((child, i) => (
          <li key={i} className={itemClassName}>
            {child}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul className={className}>
      {children.map((child, i) => (
        <li
          key={i}
          className={`${itemClassName} alist__item--stagger`}
          style={{ "--alist-index": i } as CSSProperties}
        >
          {child}
        </li>
      ))}
    </ul>
  );
}
