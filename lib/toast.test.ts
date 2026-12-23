// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToast, showToast } from "./toast";

describe("toast helper", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("updates textContent, sets opacity to 1, and fades out after default 1400ms", () => {
    const el = document.createElement("div");

    showToast(el, "Placed cube");
    expect(el.textContent).toBe("Placed cube");
    expect(el.style.opacity).toBe("1");

    vi.advanceTimersByTime(1399);
    expect(el.style.opacity).toBe("1");

    vi.advanceTimersByTime(1);
    expect(el.style.opacity).toBe("0");
  });

  it("supports custom 2600ms UI toast duration", () => {
    const el = document.createElement("div");

    showToast(el, "Lesson imported", 2600);
    expect(el.textContent).toBe("Lesson imported");
    expect(el.style.opacity).toBe("1");

    vi.advanceTimersByTime(2599);
    expect(el.style.opacity).toBe("1");

    vi.advanceTimersByTime(1);
    expect(el.style.opacity).toBe("0");
  });

  it("cancels an earlier timer when another caller writes to the same element", () => {
    const el = document.createElement("div");

    // Engine shows a 1400ms toast.
    showToast(el, "Cleared scene", 1400);
    vi.advanceTimersByTime(1000);
    expect(el.style.opacity).toBe("1");

    // Component shows a 2600ms toast on the same element before 1400ms elapses.
    showToast(el, "Invalid scene JSON file", 2600);
    expect(el.textContent).toBe("Invalid scene JSON file");
    expect(el.style.opacity).toBe("1");

    // Advancing past the original 1400ms mark must NOT hide the newer toast.
    vi.advanceTimersByTime(500);
    expect(el.style.opacity).toBe("1");

    // Fades out at 2600ms from the second call (500 + 2100 = 2600).
    vi.advanceTimersByTime(2099);
    expect(el.style.opacity).toBe("1");
    vi.advanceTimersByTime(1);
    expect(el.style.opacity).toBe("0");
  });

  it("cancels a longer UI timer when a shorter engine toast replaces it", () => {
    const el = document.createElement("div");

    showToast(el, "UI notice", 2600);
    vi.advanceTimersByTime(500);

    showToast(el, "Engine notice", 1400);
    expect(el.textContent).toBe("Engine notice");
    expect(el.style.opacity).toBe("1");

    vi.advanceTimersByTime(1400);
    expect(el.style.opacity).toBe("0");
  });

  it("tracks timers independently for distinct elements", () => {
    const el1 = document.createElement("div");
    const el2 = document.createElement("div");

    showToast(el1, "First", 1400);
    vi.advanceTimersByTime(500);
    showToast(el2, "Second", 2600);

    vi.advanceTimersByTime(900);
    expect(el1.style.opacity).toBe("0");
    expect(el2.style.opacity).toBe("1");

    vi.advanceTimersByTime(1700);
    expect(el2.style.opacity).toBe("0");
  });

  it("safely ignores null and undefined elements", () => {
    expect(() => showToast(null, "No-op")).not.toThrow();
    expect(() => showToast(undefined, "No-op", 2600)).not.toThrow();
    expect(() => clearToast(null)).not.toThrow();
    expect(() => clearToast(undefined)).not.toThrow();
  });

  it("cancels pending fade-out via clearToast and stays idempotent", () => {
    const el = document.createElement("div");

    showToast(el, "Visible", 1400);
    vi.advanceTimersByTime(700);
    clearToast(el);
    // Repeated cleanup (e.g., component unmount + engine.dispose()) is safe.
    clearToast(el);

    vi.advanceTimersByTime(5000);
    expect(el.style.opacity).toBe("1");
  });
});
