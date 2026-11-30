import { describe, expect, it } from "vitest";
import { PR_FLOOR, PR_MAX_CAP, PR_STEP, nextPixelRatio } from "./adaptivePr";

describe("adaptivePr constants", () => {
  it("uses 0.25 steps, a 0.75 floor and a 1.5x cap", () => {
    expect(PR_STEP).toBe(0.25);
    expect(PR_FLOOR).toBe(0.75);
    expect(PR_MAX_CAP).toBe(1.5);
  });
});

describe("nextPixelRatio", () => {
  it("steps down when frame time is above the slow threshold", () => {
    // 30ms ≈ 33fps. The comparison is strictly `>`, matching the existing
    // engine behaviour, so exactly the threshold value holds steady.
    expect(nextPixelRatio(1, 30)).toBe(0.75);
  });

  it("holds steady at exactly the slow threshold", () => {
    expect(nextPixelRatio(1, 26)).toBe(1);
  });

  it("never goes below the floor", () => {
    expect(nextPixelRatio(0.75, 40)).toBe(PR_FLOOR);
    expect(nextPixelRatio(0.75, 200)).toBe(PR_FLOOR);
  });

  it("holds steady inside the target band", () => {
    expect(nextPixelRatio(1, 21)).toBe(1);
    expect(nextPixelRatio(1, 18)).toBe(1);
    expect(nextPixelRatio(1.5, 18)).toBe(1.5);
  });

  it("steps up when running smoothly at 60Hz or faster", () => {
    expect(nextPixelRatio(1, 16.67)).toBe(1.25);
    expect(nextPixelRatio(1, 10)).toBe(1.25);
  });

  it("never exceeds the device cap", () => {
    expect(nextPixelRatio(2, 10)).toBe(PR_MAX_CAP);
  });

  it("respects a 1x device ceiling instead of supersampling", () => {
    // Regression guard: without the explicit cap a standard 1x display would
    // climb 1.25 -> 2.0 and render 4x the pixels it needs.
    expect(nextPixelRatio(1, 10, 1)).toBe(1);
    expect(nextPixelRatio(1.5, 10, 1.5)).toBe(1.5);
  });

  it("still steps down below a 1x ceiling when slow", () => {
    expect(nextPixelRatio(1, 40, 1)).toBe(PR_FLOOR);
  });

  it("is stable at the floor when slow, and recovers when fast", () => {
    // A device that cannot hold up: sits at the floor rather than oscillating.
    let pr = 1;
    for (let i = 0; i < 20; i++) pr = nextPixelRatio(pr, 40);
    expect(pr).toBe(PR_FLOOR);
    for (let i = 0; i < 20; i++) pr = nextPixelRatio(pr, 8);
    expect(pr).toBe(PR_MAX_CAP);
  });
});
