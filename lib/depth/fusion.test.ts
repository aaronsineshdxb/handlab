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
  it("maps the documented palm span onto the usable depth range", () => {
    // The palm scale runs ~.12 (far) to ~.32 (near) — see lib/engine.ts.
    // The whole span must reach the usable range without over-driving it:
    // a gain that pushes past it pins the cursor against the scene box, and
    // depth reads as a near/far switch instead of a slider.
    const span = 0.32 - 0.12;
    expect(span * PALM_GAIN).toBeCloseTo(DEPTH_RANGE, 6);
    expect(span * PALM_GAIN).toBeLessThanOrEqual(DEPTH_RANGE);
  });

  it("maps a normal push to a usable fraction of the range", () => {
    // A fingertip z-score rising by ~1.5 on a push toward the camera should
    // travel about half the range — and must not reach the limit.
    const dz = 1.5 * MONO_GAIN;
    expect(dz).toBeGreaterThan(DEPTH_RANGE * 0.25);
    expect(dz).toBeLessThan(DEPTH_RANGE);
  });

  it("clamps to the usable range", () => {
    expect(clampDepth(1e6)).toBe(DEPTH_RANGE);
    expect(clampDepth(-1e6)).toBe(-DEPTH_RANGE);
    expect(clampDepth(0)).toBe(0);
  });
});
