import { afterEach, describe, expect, it, vi } from "vitest";
import { onReducedMotionChange, prefersReducedMotion } from "./motion";

const realWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (realWindow === undefined)
    delete (globalThis as { window?: unknown }).window;
  else (globalThis as { window?: unknown }).window = realWindow;
  vi.restoreAllMocks();
});

describe("prefersReducedMotion", () => {
  it("is false when there is no window (SSR)", () => {
    delete (globalThis as { window?: unknown }).window;
    expect(prefersReducedMotion()).toBe(false);
  });

  it("is false when matchMedia is unavailable", () => {
    (globalThis as { window?: unknown }).window = {};
    expect(prefersReducedMotion()).toBe(false);
  });

  it("reflects the media query result", () => {
    const matchMedia = vi.fn().mockReturnValue({ matches: true });
    (globalThis as { window?: unknown }).window = { matchMedia };
    expect(prefersReducedMotion()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
  });
});

describe("onReducedMotionChange", () => {
  it("returns a no-op unsubscribe when there is no window (SSR)", () => {
    delete (globalThis as { window?: unknown }).window;
    const cb = vi.fn();
    const unsubscribe = onReducedMotionChange(cb);
    expect(() => unsubscribe()).not.toThrow();
    expect(cb).not.toHaveBeenCalled();
  });

  it("returns a no-op unsubscribe when matchMedia is unavailable", () => {
    (globalThis as { window?: unknown }).window = {};
    const cb = vi.fn();
    const unsubscribe = onReducedMotionChange(cb);
    expect(() => unsubscribe()).not.toThrow();
    expect(cb).not.toHaveBeenCalled();
  });

  it("subscribes to change events, forwards matches, and cleans up on unsubscribe", () => {
    let listener: ((e: MediaQueryListEvent) => void) | undefined;
    const addEventListener = vi.fn(
      (event: string, fn: (e: MediaQueryListEvent) => void) => {
        if (event === "change") listener = fn;
      },
    );
    const removeEventListener = vi.fn();
    const matchMedia = vi.fn().mockReturnValue({
      addEventListener,
      removeEventListener,
    });
    (globalThis as { window?: unknown }).window = { matchMedia };

    const cb = vi.fn();
    const unsubscribe = onReducedMotionChange(cb);

    expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
    expect(addEventListener).toHaveBeenCalledTimes(1);
    expect(addEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
    expect(listener).toBeTypeOf("function");

    listener?.({ matches: true } as MediaQueryListEvent);
    listener?.({ matches: false } as MediaQueryListEvent);
    expect(cb).toHaveBeenNthCalledWith(1, true);
    expect(cb).toHaveBeenNthCalledWith(2, false);

    unsubscribe();
    expect(removeEventListener).toHaveBeenCalledTimes(1);
    expect(removeEventListener).toHaveBeenCalledWith("change", listener);
  });
});
