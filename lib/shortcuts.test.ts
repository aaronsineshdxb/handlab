// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SHORTCUTS_KEY,
  canFireSingleKeyShortcut,
  loadShortcutsEnabled,
  resetShortcutsMemory,
  saveShortcutsEnabled,
} from "./shortcuts";
import { HandLabEngine, SHAPES, type ShapeName } from "./engine";
import { HandLabFallbackEngine } from "./fallback2d";

function makeKeyEvent(
  key: string,
  opts: Partial<KeyboardEventInit> & { target?: EventTarget | null } = {},
): KeyboardEvent {
  const { target, ...init } = opts;
  const ev = new KeyboardEvent("keydown", { key, ...init });
  if (target !== undefined) {
    Object.defineProperty(ev, "target", { value: target, configurable: true });
  }
  return ev;
}

describe("canFireSingleKeyShortcut", () => {
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    document.body.innerHTML = "";
    canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    document.body.appendChild(canvas);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("allows single-key shortcuts when enabled and canvas has focus", () => {
    canvas.focus();
    expect(document.activeElement).toBe(canvas);
    expect(
      canFireSingleKeyShortcut(
        makeKeyEvent("l", { target: canvas }),
        canvas,
        true,
      ),
    ).toBe(true);
    expect(
      canFireSingleKeyShortcut(
        makeKeyEvent("!", { code: "Digit1", shiftKey: true, target: canvas }),
        canvas,
        true,
      ),
    ).toBe(true);
  });

  it("blocks shortcuts when disabled even if canvas has focus", () => {
    canvas.focus();
    expect(
      canFireSingleKeyShortcut(
        makeKeyEvent("l", { target: canvas }),
        canvas,
        false,
      ),
    ).toBe(false);
  });

  it("blocks shortcuts when modifier keys or repeat are active", () => {
    canvas.focus();
    expect(
      canFireSingleKeyShortcut(
        makeKeyEvent("r", { ctrlKey: true, target: canvas }),
        canvas,
        true,
      ),
    ).toBe(false);
    expect(
      canFireSingleKeyShortcut(
        makeKeyEvent("r", { metaKey: true, target: canvas }),
        canvas,
        true,
      ),
    ).toBe(false);
    expect(
      canFireSingleKeyShortcut(
        makeKeyEvent("r", { altKey: true, target: canvas }),
        canvas,
        true,
      ),
    ).toBe(false);
    expect(
      canFireSingleKeyShortcut(
        makeKeyEvent("r", { repeat: true, target: canvas }),
        canvas,
        true,
      ),
    ).toBe(false);
  });

  it("blocks shortcuts when focus is on document.body", () => {
    canvas.blur();
    expect(document.activeElement).toBe(document.body);
    expect(
      canFireSingleKeyShortcut(
        makeKeyEvent("l", { target: document.body }),
        canvas,
        true,
      ),
    ).toBe(false);
  });

  it("blocks shortcuts when focus is on a button, link, input, slider, or contenteditable", () => {
    const button = document.createElement("button");
    const link = document.createElement("a");
    link.href = "#top";
    const input = document.createElement("input");
    const slider = document.createElement("input");
    slider.type = "range";
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    document.body.append(button, link, input, slider, editable);

    for (const el of [button, link, input, slider, editable]) {
      el.focus();
      expect(
        canFireSingleKeyShortcut(
          makeKeyEvent("p", { target: el }),
          canvas,
          true,
        ),
      ).toBe(false);
    }
  });

  it("blocks shortcuts when canvas is null", () => {
    expect(canFireSingleKeyShortcut(makeKeyEvent("1"), null, true)).toBe(false);
  });
});

describe("shortcuts storage persistence and error fallback", () => {
  beforeEach(() => {
    localStorage.clear();
    resetShortcutsMemory();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    resetShortcutsMemory();
  });

  it("defaults to true and persists boolean state in localStorage", () => {
    expect(SHORTCUTS_KEY).toBe("handlab-single-key-shortcuts");
    expect(loadShortcutsEnabled()).toBe(true);

    saveShortcutsEnabled(false);
    expect(localStorage.getItem(SHORTCUTS_KEY)).toBe("false");
    expect(loadShortcutsEnabled()).toBe(false);

    saveShortcutsEnabled(true);
    expect(localStorage.getItem(SHORTCUTS_KEY)).toBe("true");
    expect(loadShortcutsEnabled()).toBe(true);
  });

  it("falls back to in-memory state when localStorage throws SecurityError", () => {
    const securityErr = new DOMException("Blocked", "SecurityError");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw securityErr;
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw securityErr;
    });

    expect(loadShortcutsEnabled()).toBe(true);
    expect(() => saveShortcutsEnabled(false)).not.toThrow();
    expect(loadShortcutsEnabled()).toBe(false);
    expect(() => saveShortcutsEnabled(true)).not.toThrow();
    expect(loadShortcutsEnabled()).toBe(true);
  });
});

describe("engine keyboard guards", () => {
  let canvas: HTMLCanvasElement;
  let button: HTMLButtonElement;

  beforeEach(() => {
    document.body.innerHTML = "";
    canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    button = document.createElement("button");
    document.body.append(canvas, button);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("gates single-key shortcuts on HandLabEngine via canvas focus and setShortcutsEnabled(false)", () => {
    const calls: string[] = [];
    const fake = {
      opts: { canvas },
      shortcutsEnabled: true,
      lineMode: false,
      activeLine: { pts: [1, 2] },
      hovered: null,
      grabbed: null,
      setShape: (s: ShapeName) => calls.push(`shape:${s}`),
      recenter: () => calls.push("recenter"),
      setLineMode: (on: boolean) => {
        fake.lineMode = on;
        calls.push(`line:${on}`);
      },
      placeCurrentShape: () => calls.push("place"),
      toast: (msg: string) => calls.push(`toast:${msg}`),
      emitMath: () => calls.push("emitMath"),
    };

    const handleKeyDown = HandLabEngine.prototype["handleKeyDown"] as (
      this: typeof fake,
      e: KeyboardEvent,
    ) => void;

    // Focus on button: single-key shortcuts must not fire
    button.focus();
    handleKeyDown.call(fake, makeKeyEvent("1", { target: button }));
    handleKeyDown.call(fake, makeKeyEvent("l", { target: button }));
    handleKeyDown.call(fake, makeKeyEvent("p", { target: button }));
    handleKeyDown.call(fake, makeKeyEvent("r", { target: button }));
    expect(calls).toEqual([]);

    // Focus on canvas: single-key shortcuts fire
    canvas.focus();
    handleKeyDown.call(fake, makeKeyEvent("2", { target: canvas }));
    handleKeyDown.call(
      fake,
      makeKeyEvent("!", { code: "Digit1", shiftKey: true, target: canvas }),
    );
    handleKeyDown.call(fake, makeKeyEvent("l", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("p", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("r", { target: canvas }));
    expect(calls).toEqual([
      `shape:${SHAPES[1]}`,
      `shape:${SHAPES[10]}`,
      "line:true",
      "place",
      "recenter",
    ]);

    // Disable shortcuts: single-key shortcuts stop firing even on focused canvas
    calls.length = 0;
    HandLabEngine.prototype.setShortcutsEnabled.call(fake, false);
    handleKeyDown.call(fake, makeKeyEvent("1", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("l", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("p", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("r", { target: canvas }));
    expect(calls).toEqual([]);

    // Non-character keys (Escape) still work when shortcuts are disabled
    handleKeyDown.call(fake, makeKeyEvent("Escape", { target: canvas }));
    expect(fake.activeLine).toBeNull();
    expect(calls).not.toContain("toast:chain done");
  });

  it("gates single-key shortcuts on HandLabFallbackEngine via canvas focus and setShortcutsEnabled(false)", () => {
    const calls: string[] = [];
    const obj = { id: 1 };
    const fake = {
      opts: { canvas },
      shortcutsEnabled: true,
      lineMode: false,
      activeLine: { pts: [1] } as unknown,
      dragging: obj as unknown,
      objs: [obj],
      selected: obj as unknown,
      setShape: (s: ShapeName) => calls.push(`shape:${s}`),
      recenter: () => calls.push("recenter"),
      setLineMode: (on: boolean) => {
        fake.lineMode = on;
        calls.push(`line:${on}`);
      },
      placeCurrentShape: () => calls.push("place"),
      setCount: () => calls.push("setCount"),
      deleteSelected: HandLabFallbackEngine.prototype.deleteSelected,
      toast: () => {},
    };

    const handleKeyDown = HandLabFallbackEngine.prototype["handleKeyDown"] as (
      this: typeof fake,
      e: KeyboardEvent,
    ) => void;

    // Focus on button: single-key shortcuts must not fire
    button.focus();
    handleKeyDown.call(fake, makeKeyEvent("1", { target: button }));
    handleKeyDown.call(fake, makeKeyEvent("l", { target: button }));
    handleKeyDown.call(fake, makeKeyEvent("p", { target: button }));
    handleKeyDown.call(fake, makeKeyEvent("r", { target: button }));
    expect(calls).toEqual([]);

    // Focus on canvas: single-key shortcuts fire
    canvas.focus();
    handleKeyDown.call(fake, makeKeyEvent("9", { target: canvas }));
    handleKeyDown.call(
      fake,
      makeKeyEvent("@", { code: "Digit2", shiftKey: true, target: canvas }),
    );
    handleKeyDown.call(fake, makeKeyEvent("l", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("p", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("r", { target: canvas }));
    expect(calls).toEqual([
      `shape:${SHAPES[8]}`,
      `shape:${SHAPES[11]}`,
      "line:true",
      "place",
      "recenter",
    ]);

    // Disable shortcuts: single-key shortcuts stop firing even on focused canvas
    calls.length = 0;
    HandLabFallbackEngine.prototype.setShortcutsEnabled.call(fake, false);
    handleKeyDown.call(fake, makeKeyEvent("1", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("l", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("p", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("r", { target: canvas }));
    expect(calls).toEqual([]);

    // Non-character keys (Escape, Delete) still work when shortcuts are disabled
    handleKeyDown.call(fake, makeKeyEvent("Escape", { target: canvas }));
    expect(fake.activeLine).toBeNull();
    expect(fake.dragging).toBeNull();

    handleKeyDown.call(fake, makeKeyEvent("Delete", { target: canvas }));
    expect(fake.objs).toEqual([]);
    expect(fake.selected).toBeNull();
    expect(calls).toEqual(["setCount"]);
  });
});
