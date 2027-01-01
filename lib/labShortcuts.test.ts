import { describe, expect, it, vi } from "vitest";
import {
  handleSharedLabShortcut,
  isEditableTarget,
  type ShortcutKeyEvent,
} from "./labShortcuts";

const TEST_SHAPES = [
  "cube",
  "sphere",
  "cone",
  "torus",
  "cylinder",
  "icosa",
  "knot",
  "tetra",
  "octa",
  "capsule",
  "prism",
  "pyramid",
  "dome",
  "hexPrism",
  "triPrism",
] as const;

function makeKeyEvent(
  overrides: Partial<ShortcutKeyEvent> = {},
): ShortcutKeyEvent {
  return {
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    repeat: false,
    shiftKey: false,
    code: "",
    key: "",
    target: null,
    ...overrides,
  };
}

function makeHandlers() {
  return {
    shapes: TEST_SHAPES,
    setShape: vi.fn(),
    recenter: vi.fn(),
    toggleLineMode: vi.fn(),
    placeCurrentShape: vi.fn(),
  };
}

describe("isEditableTarget", () => {
  it("returns true for INPUT, TEXTAREA, and contentEditable elements", () => {
    expect(
      isEditableTarget({
        tagName: "INPUT",
        isContentEditable: false,
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableTarget({
        tagName: "TEXTAREA",
        isContentEditable: false,
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableTarget({
        tagName: "SELECT",
        isContentEditable: false,
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableTarget({
        tagName: "DIV",
        isContentEditable: true,
      } as unknown as EventTarget),
    ).toBe(true);
  });

  it("returns false for null or non-editable elements", () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(
      isEditableTarget({
        tagName: "DIV",
        isContentEditable: false,
      } as unknown as EventTarget),
    ).toBe(false);
    expect(
      isEditableTarget({
        tagName: "BUTTON",
        isContentEditable: false,
      } as unknown as EventTarget),
    ).toBe(false);
  });
});

describe("handleSharedLabShortcut", () => {
  it("suppresses events with meta, ctrl, alt, or repeat flags", () => {
    for (const flag of ["metaKey", "ctrlKey", "altKey", "repeat"] as const) {
      const h = makeHandlers();
      const handled = handleSharedLabShortcut(
        makeKeyEvent({ key: "r", [flag]: true }),
        h,
      );
      expect(handled).toBe(true);
      expect(h.recenter).not.toHaveBeenCalled();
    }
  });

  it("suppresses events targeting editable elements", () => {
    const h = makeHandlers();
    const input = {
      tagName: "INPUT",
      isContentEditable: false,
    } as unknown as EventTarget;
    expect(
      handleSharedLabShortcut(makeKeyEvent({ key: "1", target: input }), h),
    ).toBe(true);
    expect(h.setShape).not.toHaveBeenCalled();
  });

  it("dispatches 1-9 and 0 to the first ten shapes", () => {
    const h = makeHandlers();
    expect(handleSharedLabShortcut(makeKeyEvent({ key: "1" }), h)).toBe(true);
    expect(h.setShape).toHaveBeenLastCalledWith("cube");

    expect(handleSharedLabShortcut(makeKeyEvent({ key: "9" }), h)).toBe(true);
    expect(h.setShape).toHaveBeenLastCalledWith("octa");

    expect(handleSharedLabShortcut(makeKeyEvent({ key: "0" }), h)).toBe(true);
    expect(h.setShape).toHaveBeenLastCalledWith("capsule");
  });

  it("dispatches Shift+Digit1..5 to shapes 11..15 and returns early for out-of-range Shift+Digit", () => {
    const h = makeHandlers();
    expect(
      handleSharedLabShortcut(
        makeKeyEvent({ shiftKey: true, code: "Digit1", key: "!" }),
        h,
      ),
    ).toBe(true);
    expect(h.setShape).toHaveBeenLastCalledWith("prism");

    expect(
      handleSharedLabShortcut(
        makeKeyEvent({ shiftKey: true, code: "Digit5", key: "%" }),
        h,
      ),
    ).toBe(true);
    expect(h.setShape).toHaveBeenLastCalledWith("triPrism");

    h.setShape.mockClear();
    // Out-of-range Shift+Digit6 and Shift+Digit0 still return true (early return)
    expect(
      handleSharedLabShortcut(
        makeKeyEvent({ shiftKey: true, code: "Digit6", key: "^" }),
        h,
      ),
    ).toBe(true);
    expect(
      handleSharedLabShortcut(
        makeKeyEvent({ shiftKey: true, code: "Digit0", key: ")" }),
        h,
      ),
    ).toBe(true);
    expect(h.setShape).not.toHaveBeenCalled();
  });

  it("dispatches R, L, and P case-insensitively", () => {
    const h = makeHandlers();
    expect(handleSharedLabShortcut(makeKeyEvent({ key: "r" }), h)).toBe(true);
    expect(handleSharedLabShortcut(makeKeyEvent({ key: "R" }), h)).toBe(true);
    expect(h.recenter).toHaveBeenCalledTimes(2);

    expect(handleSharedLabShortcut(makeKeyEvent({ key: "l" }), h)).toBe(true);
    expect(handleSharedLabShortcut(makeKeyEvent({ key: "L" }), h)).toBe(true);
    expect(h.toggleLineMode).toHaveBeenCalledTimes(2);

    expect(handleSharedLabShortcut(makeKeyEvent({ key: "p" }), h)).toBe(true);
    expect(handleSharedLabShortcut(makeKeyEvent({ key: "P" }), h)).toBe(true);
    expect(h.placeCurrentShape).toHaveBeenCalledTimes(2);
  });

  it("returns false for engine-specific keys so callers handle them", () => {
    const h = makeHandlers();
    for (const key of ["Escape", "Enter", "Delete", "Backspace", "x"]) {
      expect(handleSharedLabShortcut(makeKeyEvent({ key }), h)).toBe(false);
    }
    expect(h.setShape).not.toHaveBeenCalled();
    expect(h.recenter).not.toHaveBeenCalled();
    expect(h.toggleLineMode).not.toHaveBeenCalled();
    expect(h.placeCurrentShape).not.toHaveBeenCalled();
  });
});
