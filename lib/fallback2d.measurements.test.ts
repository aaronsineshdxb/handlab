import { describe, expect, it } from "vitest";
import { HandLabFallbackEngine } from "./fallback2d";

/**
 * HandLabFallbackEngine.getMeasurements tested via prototype call with a
 * minimal fake — `measure` only reads its arguments and delegates to pure
 * chainMath helpers.
 */
function fakeFallbackEngine(
  chains: { id: number; pts: { x: number; y: number }[]; closed: boolean }[],
): unknown {
  return {
    chains,
    measure: HandLabFallbackEngine.prototype["measure"],
  };
}

describe("HandLabFallbackEngine.getMeasurements", () => {
  it("open 3-point right chain: length, 90° angle, null angleSum, pythag triple", () => {
    const [m] = HandLabFallbackEngine.prototype.getMeasurements.call(
      fakeFallbackEngine([
        {
          id: 1,
          pts: [
            { x: 0, y: 0 },
            { x: 3, y: 0 },
            { x: 3, y: 4 },
          ],
          closed: false,
        },
      ]),
    );
    expect(m.closed).toBe(false);
    expect(m.total).toBeCloseTo(7, 5);
    expect(m.perimeter).toBe(0);
    expect(m.angles).toHaveLength(1);
    expect(m.angles[0]).toBeCloseTo(90, 5);
    expect(m.angleSum).toBeNull();
    expect(m.pythag).not.toBeNull();
    expect(m.pythag!.right).toBe(true);
    expect(m.pythag!.c).toBeCloseTo(5, 5);
  });

  it("open multi-segment chain computes length and interior angles", () => {
    const [m] = HandLabFallbackEngine.prototype.getMeasurements.call(
      fakeFallbackEngine([
        {
          id: 2,
          pts: [
            { x: 0, y: 0 },
            { x: 2, y: 0 },
            { x: 2, y: 2 },
            { x: 4, y: 2 },
          ],
          closed: false,
        },
      ]),
    );
    expect(m.total).toBeCloseTo(6, 5);
    expect(m.angles).toHaveLength(2);
    expect(m.angles[0]).toBeCloseTo(90, 5);
    expect(m.angles[1]).toBeCloseTo(90, 5);
    expect(m.angleSum).toBeNull();
    expect(m.pythag).toBeNull();
  });

  it("closed square chain: perimeter, 4 right angles, angleSum = 360, pythag null", () => {
    const [m] = HandLabFallbackEngine.prototype.getMeasurements.call(
      fakeFallbackEngine([
        {
          id: 3,
          pts: [
            { x: 0, y: 0 },
            { x: 2, y: 0 },
            { x: 2, y: 2 },
            { x: 0, y: 2 },
          ],
          closed: true,
        },
      ]),
    );
    expect(m.closed).toBe(true);
    expect(m.total).toBeCloseTo(8, 5);
    expect(m.perimeter).toBeCloseTo(8, 5);
    expect(m.area).toBeCloseTo(4, 5);
    expect(m.angles).toHaveLength(4);
    expect(m.angleSum).toBeCloseTo(360, 4);
    expect(m.pythag).toBeNull();
  });

  it("short chains (0, 1, 2 points) return empty angles and null angleSum", () => {
    const measurements = HandLabFallbackEngine.prototype.getMeasurements.call(
      fakeFallbackEngine([
        { id: 1, pts: [], closed: false },
        { id: 2, pts: [{ x: 1, y: 2 }], closed: true },
        {
          id: 3,
          pts: [
            { x: 0, y: 0 },
            { x: 3, y: 4 },
          ],
          closed: true,
        },
      ]),
    );
    expect(measurements[0].total).toBe(0);
    expect(measurements[0].angles).toEqual([]);
    expect(measurements[0].angleSum).toBeNull();

    expect(measurements[1].total).toBe(0);
    expect(measurements[1].angles).toEqual([]);
    expect(measurements[1].angleSum).toBeNull();

    expect(measurements[2].total).toBeCloseTo(5, 5);
    expect(measurements[2].angles).toEqual([]);
    expect(measurements[2].angleSum).toBeNull();
    expect(measurements[2].pythag).toBeNull();
  });

  it("closed chain with repeated closing vertex collapses duplicate in interiorAnglesDeg", () => {
    const [m] = HandLabFallbackEngine.prototype.getMeasurements.call(
      fakeFallbackEngine([
        {
          id: 4,
          pts: [
            { x: 0, y: 0 },
            { x: 3, y: 0 },
            { x: 3, y: 4 },
            { x: 0, y: 0 },
          ],
          closed: true,
        },
      ]),
    );
    expect(m.total).toBeCloseTo(12, 5);
    expect(m.angles).toHaveLength(3);
    expect(m.angleSum).toBeCloseTo(180, 4);
    expect(m.pythag).toBeNull();
  });

  it("degenerate 3-point closed chain with repeated endpoint yields no angles", () => {
    const [m] = HandLabFallbackEngine.prototype.getMeasurements.call(
      fakeFallbackEngine([
        {
          id: 5,
          pts: [
            { x: 0, y: 0 },
            { x: 2, y: 0 },
            { x: 0, y: 0 },
          ],
          closed: true,
        },
      ]),
    );
    expect(m.total).toBeCloseTo(4, 5);
    expect(m.angles).toEqual([]);
    expect(m.angleSum).toBeNull();
  });

  it("zero-length segments report 0 degrees instead of 90 degrees", () => {
    const [open] = HandLabFallbackEngine.prototype.getMeasurements.call(
      fakeFallbackEngine([
        {
          id: 6,
          pts: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 2 },
          ],
          closed: false,
        },
      ]),
    );
    expect(open.total).toBeCloseTo(3, 5);
    expect(open.angles).toEqual([0, 0]);
    expect(open.minAngle).toBe(0);
    expect(open.maxAngle).toBe(0);

    const [closed] = HandLabFallbackEngine.prototype.getMeasurements.call(
      fakeFallbackEngine([
        {
          id: 7,
          pts: [
            { x: 0, y: 0 },
            { x: 0, y: 0 },
            { x: 2, y: 0 },
            { x: 2, y: 2 },
          ],
          closed: true,
        },
      ]),
    );
    expect(closed.angles[0]).toBe(0);
    expect(closed.angles[1]).toBe(0);
    expect(closed.angles[2]).toBeCloseTo(90, 5);
    expect(closed.angles[3]).toBeCloseTo(45, 5);
  });
});
