// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { HandLabFallbackEngine } from "./fallback2d";
import type { HudNodes, UiState } from "./engine";
import {
  DEFAULT_COALESCE_WINDOW_MS,
  DEFAULT_HISTORY_LIMIT,
  SceneHistory,
} from "./sceneHistory";

interface FallbackInternals {
  objs: Array<{
    id: number;
    s: string;
    c: string;
    x: number;
    y: number;
    z: number;
    rot: number;
    k: number;
  }>;
  selected: unknown;
  history: SceneHistory<unknown>;
}

function makeHud(): HudNodes {
  const el = () => document.createElement("span");
  return {
    "d-hand": el(),
    "t-hand": el(),
    "t-pinch": el(),
    "t-count": el(),
    "t-fps": el(),
    "t-xyz": el(),
    "t-model": el(),
    "t-detect": el(),
    "t-pr": el(),
    "t-z": el(),
    depthi: el(),
  };
}

function makeMock2dContext(): CanvasRenderingContext2D {
  return new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === "createImageData") {
          return (w: number, h: number) => ({
            width: w,
            height: h,
            data: new Uint8ClampedArray(w * h * 4),
          });
        }
        if (prop === "measureText") {
          return () => ({ width: 0 });
        }
        return vi.fn();
      },
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D;
}

function makeFallbackEngine() {
  const canvas = document.createElement("canvas");
  vi.spyOn(canvas, "getContext").mockReturnValue(makeMock2dContext());
  const video = document.createElement("video");
  const skel = document.createElement("canvas");
  vi.spyOn(skel, "getContext").mockReturnValue(makeMock2dContext());
  const toast = document.createElement("div");
  const cursor2d = document.createElement("div");
  document.body.append(canvas, toast);

  const states: UiState[] = [];
  const emit = vi.fn<(s: UiState) => void>((s) => states.push(s));
  const engine = new HandLabFallbackEngine({
    canvas,
    video,
    skel,
    toast,
    cursor2d,
    hud: makeHud(),
    emit,
  });
  emit.mockClear();

  return {
    engine,
    internals: engine as unknown as FallbackInternals,
    emit,
    lastState: () => states[states.length - 1],
    cleanup() {
      engine.dispose();
      canvas.remove();
      toast.remove();
    },
  };
}

describe("HandLabFallbackEngine nudge coalescing and history emit gating", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("coalesces 30 consecutive nudges on one solid into 1 snapshot and undoes back to original position", () => {
    const ctx = makeFallbackEngine();
    cleanups.push(ctx.cleanup);

    let now = 1000;
    ctx.internals.history = new SceneHistory(DEFAULT_HISTORY_LIMIT, {
      coalesceWindowMs: DEFAULT_COALESCE_WINDOW_MS,
      now: () => now,
    });

    ctx.engine.placeCenter();
    ctx.engine.selectObjectByIndex(0);
    const startX = ctx.internals.objs[0].x;
    const exportSpy = vi.spyOn(ctx.engine, "exportScene");
    ctx.emit.mockClear();

    for (let i = 0; i < 30; i++) {
      now += 30;
      ctx.engine.nudgeSelectedOrCursor(0.05, 0, 0);
    }

    expect(exportSpy).toHaveBeenCalledTimes(1);
    expect(ctx.internals.history.undoCount).toBe(1);
    expect(ctx.internals.objs[0].x).toBeCloseTo(startX + 1.5, 4);
    // First nudge flipped canUndo from false -> true, firing 1 history emit.
    expect(ctx.emit).toHaveBeenCalledTimes(1);

    ctx.engine.undo();
    expect(ctx.internals.objs[0].x).toBeCloseTo(startX, 4);
    expect(ctx.internals.history.canUndo).toBe(false);
  });

  it("starts a new snapshot after coalescing window expires, when switching solids, or after an intervening edit", () => {
    const ctx = makeFallbackEngine();
    cleanups.push(ctx.cleanup);

    let now = 1000;
    ctx.internals.history = new SceneHistory(DEFAULT_HISTORY_LIMIT, {
      coalesceWindowMs: DEFAULT_COALESCE_WINDOW_MS,
      now: () => now,
    });

    ctx.engine.placeCenter();
    ctx.engine.placeCurrentShape();
    ctx.engine.selectObjectByIndex(0);
    const baseCount = ctx.internals.history.undoCount;

    // 1. Nudge solid 0 twice within window -> +1 snapshot.
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    now += 50;
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    expect(ctx.internals.history.undoCount).toBe(baseCount + 1);

    // 2. Advance past coalescing window -> +1 snapshot.
    now += DEFAULT_COALESCE_WINDOW_MS;
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    expect(ctx.internals.history.undoCount).toBe(baseCount + 2);

    // 3. Switch selection to solid 1 -> +1 snapshot.
    ctx.engine.selectObjectByIndex(1);
    now += 10;
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    expect(ctx.internals.history.undoCount).toBe(baseCount + 3);

    // 4. Deselect and reselect same solid -> resets coalescing -> +1 snapshot.
    ctx.engine.selectObjectByIndex(null);
    ctx.engine.selectObjectByIndex(1);
    now += 10;
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    expect(ctx.internals.history.undoCount).toBe(baseCount + 4);

    // 5. Intervening edit resets coalescing -> +1 for place + +1 for next nudge.
    ctx.engine.placeCurrentShape();
    now += 10;
    ctx.engine.nudgeSelectedOrCursor(0.1, 0, 0);
    expect(ctx.internals.history.undoCount).toBe(baseCount + 6);
  });

  it("gates pushHistory emit on canUndo and canRedo flag changes", () => {
    const ctx = makeFallbackEngine();
    cleanups.push(ctx.cleanup);

    ctx.emit.mockClear();

    // First edit flips canUndo false -> true: emits once.
    ctx.engine.placeCurrentShape();
    expect(ctx.emit).toHaveBeenCalledTimes(1);
    expect(ctx.lastState().canUndo).toBe(true);
    expect(ctx.lastState().canRedo).toBe(false);

    // Consecutive edits keep canUndo=true, canRedo=false: 0 emits.
    ctx.emit.mockClear();
    ctx.engine.placeCurrentShape();
    ctx.engine.placeCurrentShape();
    expect(ctx.emit).toHaveBeenCalledTimes(0);

    // Undo sets canRedo=true (emits once via applySceneSnapshot).
    ctx.engine.undo();
    expect(ctx.lastState().canRedo).toBe(true);

    // New edit flips canRedo true -> false: emits once.
    ctx.emit.mockClear();
    ctx.engine.placeCurrentShape();
    expect(ctx.emit).toHaveBeenCalledTimes(1);
    expect(ctx.lastState().canRedo).toBe(false);
  });
});
