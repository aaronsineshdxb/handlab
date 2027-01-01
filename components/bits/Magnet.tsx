"use client";

import { memo, useEffect, useRef, type ReactNode } from "react";
import { useFinePointer } from "../../lib/useFinePointer";
import { useReducedMotion } from "../../lib/useReducedMotion";

/** React Bits Magnet pattern, tokenized. Pulls the child toward the cursor
 *  with a CSS transform transition, releases on leave. Plain passthrough on
 *  touch / reduced-motion so the affordance never depends on the effect. */
function Magnet({
  children,
  strength = 0.3,
  className = "magnet",
  style,
}: {
  children: ReactNode;
  strength?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const rafRef = useRef(0);
  const fine = useFinePointer();
  const reduce = useReducedMotion();

  const coordsRef = useRef({ x: 0, y: 0 });

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  if (!fine || reduce)
    return (
      <div className={className} style={style}>
        {children}
      </div>
    );

  return (
    <div
      ref={ref}
      className={className}
      style={style}
      onMouseMove={(e) => {
        coordsRef.current = { x: e.clientX, y: e.clientY };
        if (rafRef.current) return;
        // getBoundingClientRect is a forced layout read, and this handler runs
        // on every mousemove. Coalesce to one read per frame instead.
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = 0;
          const el = ref.current;
          if (!el) return;
          const r = el.getBoundingClientRect();
          const dx = (coordsRef.current.x - (r.left + r.width / 2)) * strength;
          const dy = (coordsRef.current.y - (r.top + r.height / 2)) * strength;
          el.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;
        });
      }}
      onMouseLeave={() => {
        if (rafRef.current) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = 0;
        }
        const el = ref.current;
        if (el) el.style.transform = "translate3d(0, 0, 0)";
      }}
    >
      {children}
    </div>
  );
}

export default memo(Magnet);
