import { describe, expect, it } from "vitest";
import { DEPTH_RANGE, PALM_GAIN } from "./fusion";
import { PalmDepthProvider } from "./palm";

/**
 * The palm baseline is the depth signal that always runs (no model, no
 * worker). It has to behave like a slider: proportional across the whole
 * documented palm span, with no dead zone at either end.
 */
describe("PalmDepthProvider", () => {
  it("anchors on the first observed size and reports zero", () => {
    const p = new PalmDepthProvider();
    p.observe(0.22);
    expect(p.sample()?.dzMeters).toBe(0);
  });

  it("scales the palm delta proportionally instead of saturating", () => {
    const p = new PalmDepthProvider();
    p.observe(0.22);
    expect(p.sample()?.dzMeters).toBe(0); // anchors here
    p.observe(0.27);
    const dz = p.sample()?.dzMeters ?? 0;
    expect(dz).toBeCloseTo(0.05 * PALM_GAIN, 6);
    expect(dz).toBeGreaterThan(0);
    expect(dz).toBeLessThan(DEPTH_RANGE);
  });

  it("reaches the full range at the near end without over-driving it", () => {
    const p = new PalmDepthProvider();
    p.observe(0.12);
    expect(p.sample()?.dzMeters).toBe(0);
    p.observe(0.32);
    const dz = p.sample()?.dzMeters ?? 0;
    expect(dz).toBeCloseTo(DEPTH_RANGE, 6);
    expect(dz).toBeLessThanOrEqual(DEPTH_RANGE);
  });

  it("pulls back over the same span", () => {
    const p = new PalmDepthProvider();
    p.observe(0.32);
    expect(p.sample()?.dzMeters).toBe(0);
    p.observe(0.12);
    expect(p.sample()?.dzMeters ?? 0).toBeCloseTo(-DEPTH_RANGE, 6);
  });

  it("forgets the anchor on reset", () => {
    const p = new PalmDepthProvider();
    p.observe(0.22);
    expect(p.sample()?.dzMeters).toBe(0);
    p.observe(0.32);
    expect(p.sample()?.dzMeters ?? 0).toBeGreaterThan(0);
    p.reset();
    p.observe(0.32);
    expect(p.sample()?.dzMeters).toBe(0);
  });
});
