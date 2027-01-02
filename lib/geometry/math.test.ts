import { describe, expect, it } from "vitest";
import {
  SHAPE_DEFS,
  dimsFromScale,
  metricsFor,
  spawnScaleFor,
  type ShapeDims,
  type ShowcaseShapeId,
} from "./math";

describe("geometry math engine", () => {
  it("cube: V=s^3, A=6s^2, euler=2", () => {
    const m = metricsFor("cube", { a: 3 });
    expect(m.volume).toBeCloseTo(27, 6);
    expect(m.area).toBeCloseTo(54, 6);
    expect(m.euler).toBe(2);
  });
  it("cylinder substitution", () => {
    const m = metricsFor("cylinder", { r: 3, h: 8 });
    expect(m.volume).toBeCloseTo(Math.PI * 9 * 8, 6);
    expect(m.volumeSub).toContain("226.19");
  });
  it("cone is 1/3 of cylinder", () => {
    const c = metricsFor("cone", { r: 2, h: 6 });
    const cyl = metricsFor("cylinder", { r: 2, h: 6 });
    expect(c.volume).toBeCloseTo(cyl.volume / 3, 6);
  });
  it("pyramid euler = 2", () => {
    expect(metricsFor("pyramid", { a: 4, h: 5 }).euler).toBe(2);
  });
  it("torus uses Pappus centroid theorem", () => {
    const m = metricsFor("torus", { R: 4, r: 1 });
    expect(m.volume).toBeCloseTo(2 * Math.PI * Math.PI * 4 * 1, 6);
    expect(m.euler).toBeNull();
  });
  it("sphere formulas", () => {
    const m = metricsFor("sphere", { r: 2 });
    expect(m.volume).toBeCloseTo((4 / 3) * Math.PI * 8, 6);
    expect(m.area).toBeCloseTo(16 * Math.PI, 6);
  });
  it("tetra/octa euler = 2", () => {
    const t = metricsFor("tetra", { a: 3 });
    expect(t.volume).toBeCloseTo(27 / (6 * Math.sqrt(2)), 6);
    expect(t.area).toBeCloseTo(Math.sqrt(3) * 9, 6);
    expect(t.euler).toBe(2);
    const o = metricsFor("octa", { a: 3 });
    expect(o.volume).toBeCloseTo((Math.sqrt(2) / 3) * 27, 6);
    expect(o.euler).toBe(2);
  });
  it("spawn scale is 1 at defaults", () => {
    expect(spawnScaleFor("cylinder", { r: 2, h: 5 })).toEqual([1, 1, 1]);
    expect(spawnScaleFor("cube", { a: 6 })).toEqual([2, 2, 2]);
  });

  it("spawnScaleFor and dimsFromScale round-trip accurately for every shape in SHAPE_DEFS", () => {
    const ids = Object.keys(SHAPE_DEFS) as ShowcaseShapeId[];
    for (const id of ids) {
      const def = SHAPE_DEFS[id];

      // 1. Defaults round-trip through [1, 1, 1]
      const defaultScale = spawnScaleFor(id, def.defaults);
      expect(defaultScale).toEqual([1, 1, 1]);
      const fromDefault = dimsFromScale(id, defaultScale);
      for (const param of def.params) {
        expect(fromDefault[param.key]).toBeCloseTo(def.defaults[param.key], 6);
      }

      // 2. Non-default in-range dims round-trip accurately (upper and lower points)
      for (const t of [0.35, 0.78]) {
        const input: ShapeDims = {};
        for (const param of def.params) {
          // Stay within the [0.2, 4.0] scale ratio range of spawnScaleFor
          const minByScale = def.defaults[param.key] * 0.2;
          const maxByScale = def.defaults[param.key] * 4.0;
          const lo = Math.max(param.min, minByScale);
          const hi = Math.min(param.max, maxByScale);
          input[param.key] = lo + (hi - lo) * t;
        }
        const scale = spawnScaleFor(id, input);
        const recovered = dimsFromScale(id, scale);
        for (const param of def.params) {
          expect(recovered[param.key]).toBeCloseTo(input[param.key]!, 5);
        }
      }
    }
  });

  it("dimsFromScale clamps out-of-range and non-finite scales to param bounds", () => {
    const huge = dimsFromScale("cylinder", [100, 100, 100]);
    expect(huge.r).toBe(SHAPE_DEFS.cylinder.params[0].max);
    expect(huge.h).toBe(SHAPE_DEFS.cylinder.params[1].max);

    const tiny = dimsFromScale("cylinder", [0.001, 0.001, 0.001]);
    expect(tiny.r).toBe(SHAPE_DEFS.cylinder.params[0].min);
    expect(tiny.h).toBe(SHAPE_DEFS.cylinder.params[1].min);

    const nan = dimsFromScale("prism", [Number.NaN, Infinity, -Infinity]);
    expect(nan.w).toBe(SHAPE_DEFS.prism.defaults.w);
    expect(nan.h).toBe(SHAPE_DEFS.prism.defaults.h);
    expect(nan.d).toBe(SHAPE_DEFS.prism.defaults.d);
  });
});
