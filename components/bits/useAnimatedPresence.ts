"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type MotionPhase = "enter" | "exit" | "static";

/**
 * Fallback duration (ms) in case `onAnimationEnd` does not fire (e.g. jsdom,
 * backgrounded tab, or suppressed CSS animations). Slightly exceeds the 180 ms
 * drawer keyframes so real animations complete on `animationend`.
 */
const EXIT_FALLBACK_MS = 220;

/**
 * Boolean mount/unmount presence with CSS exit sequencing.
 * Under reduced motion, unmounts immediately with `motionState: "static"`.
 */
export function useAnimatedPresence(
  open: boolean,
  reduceMotion: boolean,
): {
  mounted: boolean;
  motionState: MotionPhase;
  onMotionEnd: () => void;
} {
  const [mounted, setMounted] = useState(open);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    if (reduceMotion) {
      setMounted(false);
      return;
    }
    const timer = window.setTimeout(() => {
      if (!openRef.current) setMounted(false);
    }, EXIT_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [open, mounted, reduceMotion]);

  const onMotionEnd = useCallback(() => {
    if (!openRef.current) setMounted(false);
  }, []);

  if (reduceMotion) {
    return {
      mounted: open,
      motionState: "static",
      onMotionEnd,
    };
  }

  return {
    mounted: open || mounted,
    motionState: open ? "enter" : "exit",
    onMotionEnd,
  };
}

/**
 * Keyed presence with `mode="wait"` semantics: when `activeKey` changes from
 * one key to another (or to `null`), the outgoing item plays its exit
 * animation before unmounting or mounting the incoming item.
 * Under reduced motion, swaps immediately with `motionState: "static"`.
 */
export function useKeyedPresence<T extends string>(
  activeKey: T | null,
  reduceMotion: boolean,
): {
  displayedKey: T | null;
  motionState: MotionPhase;
  onMotionEnd: () => void;
} {
  const [displayedKey, setDisplayedKey] = useState<T | null>(activeKey);
  const activeKeyRef = useRef<T | null>(activeKey);
  activeKeyRef.current = activeKey;

  const isExiting =
    !reduceMotion && displayedKey !== null && displayedKey !== activeKey;

  useEffect(() => {
    if (reduceMotion) {
      setDisplayedKey(activeKey);
      return;
    }
    if (displayedKey === null && activeKey !== null) {
      setDisplayedKey(activeKey);
      return;
    }
    if (!isExiting) return;

    const timer = window.setTimeout(() => {
      setDisplayedKey(activeKeyRef.current);
    }, EXIT_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [activeKey, displayedKey, isExiting, reduceMotion]);

  const onMotionEnd = useCallback(() => {
    setDisplayedKey((cur) =>
      cur !== activeKeyRef.current ? activeKeyRef.current : cur,
    );
  }, []);

  if (reduceMotion) {
    return {
      displayedKey: activeKey,
      motionState: "static",
      onMotionEnd,
    };
  }

  const effectiveKey = displayedKey ?? activeKey;
  return {
    displayedKey: effectiveKey,
    motionState: isExiting ? "exit" : "enter",
    onMotionEnd,
  };
}
