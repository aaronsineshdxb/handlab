"use client";

import { useSyncExternalStore } from "react";
import { onReducedMotionChange, prefersReducedMotion } from "./motion";

function subscribe(onStoreChange: () => void): () => void {
  return onReducedMotionChange(() => onStoreChange());
}

function getServerSnapshot(): boolean {
  return false;
}

/**
 * SSR-safe React hook subscribing to OS `prefers-reduced-motion: reduce`.
 * Backed by `lib/motion.ts` so UI components never pull in a third-party
 * animation runtime.
 */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribe,
    prefersReducedMotion,
    getServerSnapshot,
  );
}
