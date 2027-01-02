import { describe, expect, it } from "vitest";
import {
  DEPTH_RANGE,
  MONO_GAIN,
  MONO_WEIGHT,
  PALM_GAIN,
  clampDepth,
  freshness,
  fuseDepth,
  mapDistribution,
  sampleTip,
  tipZ,
} from "./fusion";

describe("mapDistribution and sampleTip", () => {
  it("computes median/std and reads the bilinear tip value on a gradient map", () => {
    // 4x4 gradient map: values 0..15
    const data = Float32Array.from({ length: 16 }, (_, i) => i);
    const { median, std } = mapDistribution(data, 4, 4);
    const tip = sampleTip(data, 4, 4, 0, 0, median);
    expect(tip).toBeCloseTo(0, 6);
    expect(median).toBe(8);
    expect(std).toBeGreaterThan(0);
  });

  it("samples the center peak and background median of a flat-near-hand map", () => {
    const data = new Float32Array(16 * 16).fill(10);
    data[8 * 16 + 8] = 50; // near fingertip pixel
    const { median } = mapDistribution(data, 16, 16);
    const tip = sampleTip(data, 16, 16, 8 / 16, 8 / 16, median);
    expect(tip).toBeCloseTo(50, 6);
    expect(median).toBe(10);
  });
});

describe("tipZ", () => {
  it("is positive when the tip is nearer (bigger) than the background", () => {
    expect(tipZ(50, 10, 5)).toBeCloseTo(8, 4);
  });
});

describe("fuseDepth", () => {
  const palm = 2;
  it("passes palm through when mono is missing", () => {
    expect(fuseDepth(palm, null)).toBe(palm);
  });
  it("ignores low-confidence mono samples", () => {
    expect(
      fuseDepth(palm, { dzMeters: 100, confidence: 0.1, source: "monocular" }),
    ).toBe(palm);
  });
  it("blends 70/30 palm/mono at the given weight", () => {
    const out = fuseDepth(
      palm,
      { dzMeters: 6, confidence: 1, source: "monocular" },
      0.3,
    );
    // The mono term is clamped to the usable depth range before blending,
    // so an over-driven sample cannot drag the cursor past the scene box.
    expect(out).toBeCloseTo(palm * 0.7 + clampDepth(6) * 0.3, 6);
  });
  it("weights the monocular sample above the palm baseline by default", () => {
    const out = fuseDepth(palm, {
      dzMeters: 2,
      confidence: 1,
      source: "monocular",
    });
    expect(out).toBeCloseTo(palm * (1 - MONO_WEIGHT) + 2 * MONO_WEIGHT, 6);
  });
  it("clamps wild mono values before blending", () => {
    const out = fuseDepth(
      0,
      { dzMeters: 1e6, confidence: 1, source: "monocular" },
      0.3,
    );
    expect(Math.abs(out)).toBeLessThanOrEqual(
      Math.abs(clampDepth(1e6)) * 0.3 + 1e-9,
    );
  });
});

describe("freshness", () => {
  it("is 1 when fresh, 0 when stale", () => {
    expect(freshness(1000, 500)).toBe(1);
    expect(freshness(10000, 1000)).toBe(0);
  });
});

describe("gain sanity", () => {
  it("moves the cursor most of the way, not past the limit, on a normal push", () => {
    // From the middle of the palm span (~.22) to fully near (~.32), and a
    // fingertip z-score rise of ~1.5. Reaching the limit would make depth
    // read as a near/far switch; half the range felt sluggish.
    for (const dz of [0.1 * PALM_GAIN, 1.5 * MONO_GAIN]) {
      expect(dz).toBeGreaterThan(DEPTH_RANGE * 0.6);
      expect(dz).toBeLessThan(DEPTH_RANGE);
    }
  });

  it("clamps to the usable range", () => {
    expect(clampDepth(1e6)).toBe(DEPTH_RANGE);
    expect(clampDepth(-1e6)).toBe(-DEPTH_RANGE);
    expect(clampDepth(0)).toBe(0);
  });
});
