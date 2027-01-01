import { describe, expect, it } from "vitest";
import { DEFAULT_HISTORY_LIMIT, SceneHistory } from "./sceneHistory";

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
});
