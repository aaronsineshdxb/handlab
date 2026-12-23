import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { HandLabEngine } from "./engine";

/**
 * getMeasurements math tested via prototype calls with a minimal fake —
 * getMeasurements only resolves `isClosed` off `this`; the rest delegates to
 * pure chainMath helpers over plain points.
 */
function fakeEngine(polylines: unknown): unknown {
  return {
    polylines,
    isClosed: HandLabEngine.prototype["isClosed"],
  };
}

const v = THREE.Vector3;

describe("HandLabEngine.getMeasurements ext fields", () => {
  it("closed square: angleSum = 360 and five fields stay unchanged", () => {
    // Real closed chains repeat the first point (addPoint pushes a clone when
    // tapping near the first handle), which also satisfies CLOSE_R closure.
    const pts = [
      new v(0, 0, 0),
      new v(1, 0, 0),
      new v(1, 1, 0),
      new v(0, 1, 0),
      new v(0, 0, 0),
    ];
    const engine = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(engine[0].closed).toBe(true);
    expect(engine[0].total).toBeCloseTo(4, 5);
    expect(engine[0].perimeter).toBeCloseTo(4, 5);
    expect(engine[0].angles).toHaveLength(4);
    expect(engine[0].angleSum).toBeCloseTo(360, 2);
    expect(engine[0].pythag).toBeNull();
  });

  it("open 3-point right chain: angleSum null, pythag describes the triple", () => {
    const pts = [new v(0, 0, 0), new v(3, 0, 0), new v(3, 4, 0)];
    const engine = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(engine[0].closed).toBe(false);
    expect(engine[0].total).toBeCloseTo(7, 5);
    expect(engine[0].perimeter).toBe(0);
    expect(engine[0].angles).toHaveLength(1);
    expect(engine[0].angles[0]).toBeCloseTo(90, 5);
    expect(engine[0].angleSum).toBeNull();
    expect(engine[0].pythag!.right).toBe(true);
    expect(engine[0].pythag!.c).toBeCloseTo(5);
  });

  it("closed chains never report pythag; open non-3-pt chains report neither", () => {
    const open = [new v(0, 0, 0), new v(1, 0, 0)];
    const engine = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts: open }]),
    );
    expect(engine[0].angleSum).toBeNull();
    expect(engine[0].pythag).toBeNull();
  });

  it("open multi-segment chain computes length and interior angles", () => {
    const pts = [
      new v(0, 0, 0),
      new v(2, 0, 0),
      new v(2, 2, 0),
      new v(4, 2, 0),
    ];
    const [m] = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(m.closed).toBe(false);
    expect(m.total).toBeCloseTo(6, 5);
    expect(m.angles).toHaveLength(2);
    expect(m.angles[0]).toBeCloseTo(90, 5);
    expect(m.angles[1]).toBeCloseTo(90, 5);
    expect(m.minAngle).toBeCloseTo(90, 5);
    expect(m.maxAngle).toBeCloseTo(90, 5);
    expect(m.angleSum).toBeNull();
    expect(m.pythag).toBeNull();
  });

  it("short chains (0, 1, 2 points) return empty angles and null angleSum", () => {
    const measurements = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([
        { pts: [] },
        { pts: [new v(1, 2, 3)] },
        { pts: [new v(0, 0, 0), new v(3, 4, 0)] },
      ]),
    );
    expect(measurements[0].total).toBe(0);
    expect(measurements[0].angles).toEqual([]);
    expect(measurements[0].angleSum).toBeNull();
    expect(measurements[0].minAngle).toBeNull();
    expect(measurements[0].maxAngle).toBeNull();

    expect(measurements[1].total).toBe(0);
    expect(measurements[1].angles).toEqual([]);
    expect(measurements[1].angleSum).toBeNull();

    expect(measurements[2].total).toBeCloseTo(5, 5);
    expect(measurements[2].angles).toEqual([]);
    expect(measurements[2].angleSum).toBeNull();
  });

  it("collapses near-duplicate closing vertex (< 0.001) consistently with newellArea", () => {
    // Closing vertex is 0.0005 away from start (< 0.001, >= 1e-6).
    const pts = [
      new v(0, 0, 0),
      new v(3, 0, 0),
      new v(3, 4, 0),
      new v(0.0005, 0, 0),
    ];
    const [m] = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(m.closed).toBe(true);
    expect(m.angles).toHaveLength(3);
    expect(m.angleSum).toBeCloseTo(180, 3);
    expect(m.area).toBeCloseTo(6, 5);
  });

  it("degenerate 3-point closed chain with repeated endpoint yields no angles", () => {
    const pts = [new v(0, 0, 0), new v(2, 0, 0), new v(0, 0, 0)];
    const [m] = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(m.closed).toBe(true);
    expect(m.total).toBeCloseTo(4, 5);
    expect(m.angles).toEqual([]);
    expect(m.angleSum).toBeNull();
  });

  it("zero-length segments report 0 degrees instead of 90 degrees", () => {
    const pts = [new v(0, 0, 0), new v(1, 0, 0), new v(1, 0, 0), new v(1, 2, 0)];
    const [m] = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(m.closed).toBe(false);
    expect(m.total).toBeCloseTo(3, 5);
    expect(m.angles).toEqual([0, 0]);
    expect(m.minAngle).toBe(0);
    expect(m.maxAngle).toBe(0);
  });
});
