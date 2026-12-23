import { describe, expect, it, vi } from "vitest";
import {
  TwoHandScaleController,
  interPinchDist,
  type PinchPoint,
} from "./twoHandScale";

function makeHand(x: number, y: number): PinchPoint[] {
  const pts: PinchPoint[] = Array.from({ length: 9 }, () => ({ x: 0, y: 0 }));
  pts[4] = { x, y };
  pts[8] = { x, y };
  return pts;
}

describe("interPinchDist", () => {
  it("computes distance between two hands' thumb-index midpoints", () => {
    const a = makeHand(0.1, 0.2);
    const b = makeHand(0.4, 0.6);
    expect(interPinchDist(a, b)).toBeCloseTo(0.5, 5);
  });
});

describe("TwoHandScaleController", () => {
  it("refuses to arm when there is no target or spread is below MIN_BASELINE_DIST", () => {
    const onStart = vi.fn();
    const ctrlNoTarget = new TwoHandScaleController<{ id: number }, number>({
      pickTarget: () => null,
      isTargetAlive: () => true,
      captureStart: () => 1,
      applyScale: vi.fn(),
      onStart,
    });
    expect(ctrlNoTarget.update(makeHand(0, 0), makeHand(0.2, 0))).toBe(false);
    expect(ctrlNoTarget.active).toBe(false);
    expect(onStart).not.toHaveBeenCalled();

    const target = { id: 1 };
    const ctrlTooClose = new TwoHandScaleController<{ id: number }, number>({
      pickTarget: () => target,
      isTargetAlive: () => true,
      captureStart: () => 1,
      applyScale: vi.fn(),
      onStart,
    });
    expect(ctrlTooClose.update(makeHand(0, 0), makeHand(0.01, 0))).toBe(false);
    expect(ctrlTooClose.active).toBe(false);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("arms above baseline, smooths with 0.5 EMA, applies deadzone, and notifies on end", () => {
    const target = { id: 1, k: 2 };
    const applyScale = vi.fn((t: typeof target, start: number, f: number) => {
      t.k = start * f;
    });
    const onStart = vi.fn();
    const onEnd = vi.fn();

    const ctrl = new TwoHandScaleController<typeof target, number>({
      pickTarget: () => target,
      isTargetAlive: () => true,
      captureStart: (t) => t.k,
      applyScale,
      onStart,
      onEnd,
    });

    // Arm at dist = 0.2
    expect(ctrl.update(makeHand(0, 0), makeHand(0.2, 0))).toBe(true);
    expect(ctrl.active).toBe(true);
    expect(ctrl.target).toBe(target);
    expect(ctrl.factor).toBe(1);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(applyScale).not.toHaveBeenCalled();

    // Tiny tremor within 0.005 deadzone: smooth = 0.2 + (0.201 - 0.2) * 0.5 = 0.2005 -> factor = 1.0025
    expect(ctrl.update(makeHand(0, 0), makeHand(0.201, 0))).toBe(true);
    expect(applyScale).not.toHaveBeenCalled();
    expect(ctrl.factor).toBe(1);

    // Spread to 0.4 -> smooth = 0.2005 + (0.4 - 0.2005) * 0.5 = 0.30025 -> factor = 1.50125
    expect(ctrl.update(makeHand(0, 0), makeHand(0.4, 0))).toBe(true);
    expect(applyScale).toHaveBeenCalledTimes(1);
    expect(ctrl.factor).toBeCloseTo(1.50125, 5);
    expect(target.k).toBeCloseTo(2 * 1.50125, 5);

    // Non-silent end fires onEnd with finished factor and resets state
    ctrl.end(false);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0][0]).toBe(target);
    expect(onEnd.mock.calls[0][1]).toBeCloseTo(1.50125, 5);
    expect(ctrl.active).toBe(false);
    expect(ctrl.target).toBeNull();
    expect(ctrl.factor).toBe(1);
  });

  it("resets silently when target leaves the scene or end(true) is called", () => {
    const target = { id: 1 };
    let alive = true;
    const onEnd = vi.fn();

    const ctrl = new TwoHandScaleController<typeof target, number>({
      pickTarget: () => target,
      isTargetAlive: () => alive,
      captureStart: () => 1,
      applyScale: vi.fn(),
      onEnd,
    });

    expect(ctrl.update(makeHand(0, 0), makeHand(0.2, 0))).toBe(true);
    alive = false;
    expect(ctrl.update(makeHand(0, 0), makeHand(0.4, 0))).toBe(false);
    expect(ctrl.active).toBe(false);
    expect(ctrl.target).toBeNull();
    expect(onEnd).not.toHaveBeenCalled();

    // Re-arm and end silently
    alive = true;
    expect(ctrl.update(makeHand(0, 0), makeHand(0.2, 0))).toBe(true);
    ctrl.end(true);
    expect(ctrl.active).toBe(false);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("preserves current active state when landmark distance is non-finite", () => {
    const target = { id: 1 };
    const ctrl = new TwoHandScaleController<typeof target, number>({
      pickTarget: () => target,
      isTargetAlive: () => true,
      captureStart: () => 1,
      applyScale: vi.fn(),
    });

    expect(ctrl.update(makeHand(NaN, 0), makeHand(0.2, 0))).toBe(false);
    expect(ctrl.update(makeHand(0, 0), makeHand(0.2, 0))).toBe(true);
    expect(ctrl.update(makeHand(NaN, 0), makeHand(0.2, 0))).toBe(true);
    expect(ctrl.active).toBe(true);
  });
});
