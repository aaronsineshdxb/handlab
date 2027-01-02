// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_COALESCE_WINDOW_MS,
  DEFAULT_HISTORY_LIMIT,
  SceneHistory,
  clearWithUndo,
  stepHistory,
} from "./sceneHistory";

describe("SceneHistory", () => {
  it("starts empty with canUndo and canRedo false", () => {
    const h = new SceneHistory<string>();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
    expect(h.undo("cur")).toBeNull();
    expect(h.redo("cur")).toBeNull();
  });

  it("steps backward and forward and clears redo on new push", () => {
    const h = new SceneHistory<string>();
    h.push("s0");
    h.push("s1");
    expect(h.canUndo).toBe(true);
    expect(h.canRedo).toBe(false);

    expect(h.undo("s2")).toBe("s1");
    expect(h.canRedo).toBe(true);
    expect(h.undo("s1")).toBe("s0");
    expect(h.canUndo).toBe(false);

    expect(h.redo("s0")).toBe("s1");
    expect(h.canUndo).toBe(true);
    expect(h.canRedo).toBe(true);

    // New mutation discards remaining redo branch ("s2").
    h.push("s1");
    expect(h.canRedo).toBe(false);
    expect(h.redo("s1b")).toBeNull();
  });

  it("bounds undo and redo history to 30 snapshots by default", () => {
    expect(DEFAULT_HISTORY_LIMIT).toBe(30);
    const h = new SceneHistory<number>();
    for (let i = 0; i < 45; i++) {
      h.push(i);
    }
    expect(h.undoCount).toBe(30);
    const popped: number[] = [];
    let cur = 45;
    while (h.canUndo) {
      const prev = h.undo(cur);
      if (prev === null) break;
      popped.push(prev);
      cur = prev;
    }
    expect(popped).toHaveLength(30);
    // Most recent 30 states: 44 down to 15.
    expect(popped[0]).toBe(44);
    expect(popped[29]).toBe(15);
    expect(h.redoCount).toBe(30);
  });

  it("steps undo/redo via stepHistory and skips capture when history is absent", () => {
    const toastEl = document.createElement("div");
    const capture = vi.fn(() => "cur");
    const apply = vi.fn();

    expect(stepHistory(null, "undo", toastEl, capture, apply)).toBe(false);
    expect(capture).not.toHaveBeenCalled();

    const h = new SceneHistory<string>();
    expect(stepHistory(h, "undo", toastEl, capture, apply)).toBe(false);
    expect(apply).not.toHaveBeenCalled();

    h.push("prev");
    expect(stepHistory(h, "undo", toastEl, capture, apply)).toBe(true);
    expect(apply).toHaveBeenCalledWith("prev");
    expect(toastEl.textContent).toBe("Undone");

    expect(stepHistory(h, "redo", toastEl, () => "prev", apply)).toBe(true);
    expect(apply).toHaveBeenLastCalledWith("cur");
    expect(toastEl.textContent).toBe("Redone");
  });

  it("runs clearWithUndo with singular/plural copy, undo action, and exact callback ordering", () => {
    const toastEl = document.createElement("div");
    const onClear = vi.fn();
    const onUndo = vi.fn();
    const afterToast = vi.fn();

    expect(
      clearWithUndo("solids", 0, toastEl, onClear, onUndo, afterToast),
    ).toBe(false);
    expect(toastEl.textContent).toBe("no solids to clear");
    expect(onClear).not.toHaveBeenCalled();
    expect(afterToast).not.toHaveBeenCalled();

    const order: string[] = [];
    expect(
      clearWithUndo(
        "lines",
        1,
        toastEl,
        () => order.push("clear"),
        onUndo,
        () => {
          order.push(
            `afterToast:${toastEl.querySelector(".toast__msg")?.textContent}`,
          );
        },
      ),
    ).toBe(true);
    expect(order).toEqual([
      "clear",
      "afterToast:Lines cleared · 1 chain removed",
    ]);
    (
      toastEl.querySelector("button.toast__action") as HTMLButtonElement
    ).click();
    expect(onUndo).toHaveBeenCalledTimes(1);

    clearWithUndo("solids", 3, toastEl, onClear, onUndo);
    expect(toastEl.querySelector(".toast__msg")?.textContent).toBe(
      "Scene cleared · 3 solids removed",
    );
  });

  it("coalesces repeated actions on the same target within the sliding window using an injectable clock", () => {
    expect(DEFAULT_COALESCE_WINDOW_MS).toBe(400);
    let now = 1000;
    const targetA = { id: "a" };
    const h = new SceneHistory<string>(DEFAULT_HISTORY_LIMIT, {
      coalesceWindowMs: 400,
      now: () => now,
    });

    // Empty stack never coalesces.
    expect(h.shouldCoalesce("nudge", targetA)).toBe(false);

    h.push("before-hold", { action: "nudge", target: targetA });
    expect(h.undoCount).toBe(1);

    // 29 consecutive repeats at 33ms intervals (total ~957ms > 400ms) keep coalescing via sliding window.
    for (let i = 0; i < 29; i++) {
      now += 33;
      expect(h.shouldCoalesce("nudge", targetA)).toBe(true);
    }
    expect(h.undoCount).toBe(1);

    // Pausing for >= 400ms expires the coalescing window.
    now += 400;
    expect(h.shouldCoalesce("nudge", targetA)).toBe(false);

    h.push("after-pause", { action: "nudge", target: targetA });
    expect(h.undoCount).toBe(2);
    expect(h.undo("final")).toBe("after-pause");
    expect(h.undo("after-pause")).toBe("before-hold");
  });

  it("does not coalesce across different targets or actions and resets on non-coalesced push, undo, redo, clear, and resetCoalescing", () => {
    let now = 1000;
    const targetA = { id: "a" };
    const targetB = { id: "b" };
    const h = new SceneHistory<string>(DEFAULT_HISTORY_LIMIT, {
      coalesceWindowMs: 400,
      now: () => now,
    });

    h.push("s0", { action: "nudge", target: targetA });
    now += 10;
    expect(h.shouldCoalesce("nudge", targetB)).toBe(false);
    expect(h.shouldCoalesce("rotate", targetA)).toBe(false);
    expect(h.shouldCoalesce("nudge", targetA)).toBe(true);

    // Non-coalesced push resets coalescing.
    h.push("s1");
    now += 10;
    expect(h.shouldCoalesce("nudge", targetA)).toBe(false);

    // Undo resets coalescing.
    h.push("s2", { action: "nudge", target: targetA });
    expect(h.undo("s3")).toBe("s2");
    now += 10;
    expect(h.shouldCoalesce("nudge", targetA)).toBe(false);

    // Redo resets coalescing.
    h.push("s4", { action: "nudge", target: targetA });
    h.undo("s5");
    h.redo("s4");
    now += 10;
    expect(h.shouldCoalesce("nudge", targetA)).toBe(false);

    // resetCoalescing() clears active coalescing.
    h.push("s6", { action: "nudge", target: targetA });
    h.resetCoalescing();
    now += 10;
    expect(h.shouldCoalesce("nudge", targetA)).toBe(false);

    // clear() clears stack and coalescing.
    h.push("s7", { action: "nudge", target: targetA });
    h.clear();
    now += 10;
    expect(h.shouldCoalesce("nudge", targetA)).toBe(false);
  });
});
