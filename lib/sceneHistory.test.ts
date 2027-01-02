// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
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
});
