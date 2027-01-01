"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useReducedMotion } from "../../lib/useReducedMotion";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** Animate UI Tabs pattern: single sliding indicator animated via
 *  transform (`translate3d` + `scaleX`) only. Buttons keep native semantics +
 *  aria-pressed. */
export default function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  className = "seg",
}: {
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const groupRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  const btnRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const measuredRef = useRef(false);
  const [ready, setReady] = useState(false);

  const syncThumb = useCallback(() => {
    const thumb = thumbRef.current;
    const activeBtn = btnRefs.current.get(value);
    if (!thumb || !activeBtn) return;

    const btnWidth = activeBtn.offsetWidth;
    const thumbWidth = thumb.offsetWidth;
    const x = activeBtn.offsetLeft;
    const sx = thumbWidth > 0 && btnWidth > 0 ? btnWidth / thumbWidth : 1;
    thumb.style.transform = `translate3d(${x}px, 0, 0) scaleX(${sx})`;

    if (!measuredRef.current) {
      measuredRef.current = true;
      setReady(true);
    }
  }, [value]);

  useIsomorphicLayoutEffect(() => {
    syncThumb();
  }, [syncThumb, options]);

  useEffect(() => {
    const group = groupRef.current;
    if (!group || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      syncThumb();
    });
    ro.observe(group);
    return () => ro.disconnect();
  }, [syncThumb]);

  const thumbClass =
    "seg__thumb" + (ready && !reduce ? " seg__thumb--animated" : "");

  return (
    <div
      ref={groupRef}
      className={className}
      role="group"
      aria-label={label}
      style={{ "--seg-count": Math.max(options.length, 1) } as CSSProperties}
    >
      <span ref={thumbRef} className={thumbClass} aria-hidden="true" />
      {options.map(({ id, label: text }) => {
        const pressed = value === id;
        return (
          <button
            key={id}
            ref={(el) => {
              if (el) btnRefs.current.set(id, el);
              else btnRefs.current.delete(id);
            }}
            type="button"
            className="seg__btn"
            aria-pressed={pressed}
            onClick={() => onChange(id)}
          >
            <span style={{ position: "relative", zIndex: 1 }}>{text}</span>
          </button>
        );
      })}
    </div>
  );
}
