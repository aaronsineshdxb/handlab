// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HandLabEngine, SHAPES, type ShapeName } from "./engine";
import { HandLabFallbackEngine } from "./fallback2d";
import { VRHandLabEngine } from "./vr-engine";
import {
  KEYBOARD_FINE_STEP,
  KEYBOARD_STEP,
  ORBIT_FINE_STEP,
  ORBIT_STEP,
  ZOOM_FINE_STEP,
  ZOOM_STEP,
  dispatchSceneKeyDown,
  type SceneKeyboardApi,
} from "./sceneControl";

function makeKeyEvent(
  key: string,
  opts: Partial<KeyboardEventInit> & { target?: EventTarget | null } = {},
): KeyboardEvent {
  const { target, ...init } = opts;
  const ev = new KeyboardEvent("keydown", { key, cancelable: true, ...init });
  if (target !== undefined) {
    Object.defineProperty(ev, "target", { value: target, configurable: true });
  }
  return ev;
}

function makeApi(deleteResult = true) {
  return {
    nudgeSelectedOrCursor: vi.fn(),
    orbitCameraBy: vi.fn(),
    zoomCameraBy: vi.fn(),
    cycleSelection: vi.fn(),
    dropLinePointAtCursor: vi.fn(),
    placeCurrentShape: vi.fn(),
    resetCameraView: vi.fn(),
    deleteSelected: vi.fn(() => deleteResult),
    setShape: vi.fn<(shape: ShapeName) => void>(),
    recenter: vi.fn(),
    setLineMode: vi.fn<(on: boolean) => void>(),
  } satisfies SceneKeyboardApi;
}

describe("dispatchSceneKeyDown", () => {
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

  it("ignores events with meta, ctrl, or alt modifiers", () => {
    canvas.focus();
    for (const flag of ["metaKey", "ctrlKey", "altKey"] as const) {
      const api = makeApi();
      const ev = makeKeyEvent("ArrowLeft", { target: canvas, [flag]: true });
      dispatchSceneKeyDown(ev, canvas, api, { lineMode: false });
      expect(api.nudgeSelectedOrCursor).not.toHaveBeenCalled();
      expect(ev.defaultPrevented).toBe(false);
    }
  });

  it("blocks events targeting INPUT, TEXTAREA, SELECT, and contentEditable elements", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    document.body.append(input, textarea, select, editable);

    for (const target of [input, textarea, select, editable]) {
      const api = makeApi();
      const onEscape = vi.fn();
      const ev = makeKeyEvent("Delete", { target });
      dispatchSceneKeyDown(ev, canvas, api, { lineMode: false, onEscape });
      expect(api.deleteSelected).not.toHaveBeenCalled();
      expect(ev.defaultPrevented).toBe(false);
    }
  });

  it("handles repeating canvas-focused navigation keys with normal and Shift fine steps", () => {
    canvas.focus();
    const api = makeApi();

    const cases: Array<{
      key: string;
      shiftKey?: boolean;
      repeat?: boolean;
      verify: () => void;
    }> = [
      {
        key: "ArrowLeft",
        repeat: true,
        verify: () =>
          expect(api.nudgeSelectedOrCursor).toHaveBeenLastCalledWith(
            -KEYBOARD_STEP,
            0,
            0,
          ),
      },
      {
        key: "ArrowRight",
        shiftKey: true,
        repeat: true,
        verify: () =>
          expect(api.nudgeSelectedOrCursor).toHaveBeenLastCalledWith(
            KEYBOARD_FINE_STEP,
            0,
            0,
          ),
      },
      {
        key: "ArrowUp",
        verify: () =>
          expect(api.nudgeSelectedOrCursor).toHaveBeenLastCalledWith(
            0,
            KEYBOARD_STEP,
            0,
          ),
      },
      {
        key: "ArrowDown",
        verify: () =>
          expect(api.nudgeSelectedOrCursor).toHaveBeenLastCalledWith(
            0,
            -KEYBOARD_STEP,
            0,
          ),
      },
      {
        key: "PageUp",
        verify: () =>
          expect(api.nudgeSelectedOrCursor).toHaveBeenLastCalledWith(
            0,
            0,
            KEYBOARD_STEP,
          ),
      },
      {
        key: "PageDown",
        verify: () =>
          expect(api.nudgeSelectedOrCursor).toHaveBeenLastCalledWith(
            0,
            0,
            -KEYBOARD_STEP,
          ),
      },
      {
        key: "w",
        verify: () =>
          expect(api.orbitCameraBy).toHaveBeenLastCalledWith(0, -ORBIT_STEP),
      },
      {
        key: "S",
        shiftKey: true,
        verify: () =>
          expect(api.orbitCameraBy).toHaveBeenLastCalledWith(
            0,
            ORBIT_FINE_STEP,
          ),
      },
      {
        key: "a",
        verify: () =>
          expect(api.orbitCameraBy).toHaveBeenLastCalledWith(ORBIT_STEP, 0),
      },
      {
        key: "D",
        verify: () =>
          expect(api.orbitCameraBy).toHaveBeenLastCalledWith(-ORBIT_STEP, 0),
      },
      {
        key: "=",
        verify: () =>
          expect(api.zoomCameraBy).toHaveBeenLastCalledWith(-ZOOM_STEP),
      },
      {
        key: "+",
        shiftKey: true,
        verify: () =>
          expect(api.zoomCameraBy).toHaveBeenLastCalledWith(-ZOOM_FINE_STEP),
      },
      {
        key: "-",
        verify: () =>
          expect(api.zoomCameraBy).toHaveBeenLastCalledWith(ZOOM_STEP),
      },
      {
        key: "_",
        shiftKey: true,
        verify: () =>
          expect(api.zoomCameraBy).toHaveBeenLastCalledWith(ZOOM_FINE_STEP),
      },
    ];

    for (const c of cases) {
      const ev = makeKeyEvent(c.key, {
        target: canvas,
        shiftKey: c.shiftKey ?? false,
        repeat: c.repeat ?? false,
      });
      dispatchSceneKeyDown(ev, canvas, api, { lineMode: false });
      expect(ev.defaultPrevented).toBe(true);
      c.verify();
    }
  });

  it("ignores canvas-only shortcuts when canvas does not have focus", () => {
    canvas.blur();
    const api = makeApi();
    for (const key of ["ArrowLeft", "w", "+", "[", "]", " ", "0"]) {
      const ev = makeKeyEvent(key, { target: document.body });
      dispatchSceneKeyDown(ev, canvas, api, { lineMode: false });
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(api.nudgeSelectedOrCursor).not.toHaveBeenCalled();
    expect(api.orbitCameraBy).not.toHaveBeenCalled();
    expect(api.zoomCameraBy).not.toHaveBeenCalled();
    expect(api.cycleSelection).not.toHaveBeenCalled();
    expect(api.placeCurrentShape).not.toHaveBeenCalled();
    expect(api.resetCameraView).not.toHaveBeenCalled();
  });

  it("blocks key repeat for non-navigation actions", () => {
    canvas.focus();
    const api = makeApi();
    const onEscape = vi.fn();
    const onEnter = vi.fn();

    for (const key of ["[", "]", " ", "0", "1", "Escape", "Enter", "Delete"]) {
      const ev = makeKeyEvent(key, { target: canvas, repeat: true });
      dispatchSceneKeyDown(ev, canvas, api, {
        lineMode: false,
        shapes: SHAPES,
        shortcutsEnabled: true,
        onEscape,
        onEnter,
      });
      expect(ev.defaultPrevented).toBe(false);
    }

    expect(api.cycleSelection).not.toHaveBeenCalled();
    expect(api.placeCurrentShape).not.toHaveBeenCalled();
    expect(api.resetCameraView).not.toHaveBeenCalled();
    expect(api.deleteSelected).not.toHaveBeenCalled();
    expect(api.setShape).not.toHaveBeenCalled();
    expect(onEscape).not.toHaveBeenCalled();
    expect(onEnter).not.toHaveBeenCalled();
  });

  it("handles [, ], Space (line vs solid mode), and 0 camera reset ahead of shared lab shortcuts", () => {
    canvas.focus();
    const api = makeApi();

    const prevEv = makeKeyEvent("[", { target: canvas });
    dispatchSceneKeyDown(prevEv, canvas, api, {
      lineMode: false,
      shapes: SHAPES,
      shortcutsEnabled: true,
    });
    expect(prevEv.defaultPrevented).toBe(true);
    expect(api.cycleSelection).toHaveBeenLastCalledWith(-1);

    const nextEv = makeKeyEvent("]", { target: canvas });
    dispatchSceneKeyDown(nextEv, canvas, api, {
      lineMode: false,
      shapes: SHAPES,
      shortcutsEnabled: true,
    });
    expect(nextEv.defaultPrevented).toBe(true);
    expect(api.cycleSelection).toHaveBeenLastCalledWith(1);

    const spaceSolidEv = makeKeyEvent(" ", { code: "Space", target: canvas });
    dispatchSceneKeyDown(spaceSolidEv, canvas, api, {
      lineMode: false,
      shapes: SHAPES,
      shortcutsEnabled: true,
    });
    expect(spaceSolidEv.defaultPrevented).toBe(true);
    expect(api.placeCurrentShape).toHaveBeenCalledTimes(1);
    expect(api.dropLinePointAtCursor).not.toHaveBeenCalled();

    const spaceLineEv = makeKeyEvent(" ", { code: "Space", target: canvas });
    dispatchSceneKeyDown(spaceLineEv, canvas, api, {
      lineMode: true,
      shapes: SHAPES,
      shortcutsEnabled: true,
    });
    expect(spaceLineEv.defaultPrevented).toBe(true);
    expect(api.dropLinePointAtCursor).toHaveBeenCalledTimes(1);

    // `0` on a focused canvas resets camera view instead of selecting shape #10
    const zeroEv = makeKeyEvent("0", { target: canvas });
    dispatchSceneKeyDown(zeroEv, canvas, api, {
      lineMode: false,
      shapes: SHAPES,
      shortcutsEnabled: true,
    });
    expect(zeroEv.defaultPrevented).toBe(true);
    expect(api.resetCameraView).toHaveBeenCalledTimes(1);
    expect(api.setShape).not.toHaveBeenCalled();
  });

  it("calls preventDefault on Delete and Backspace only when deleteSelected returns true", () => {
    canvas.focus();

    for (const key of ["Delete", "Backspace"]) {
      const apiDeleted = makeApi(true);
      const evDeleted = makeKeyEvent(key, { target: canvas });
      dispatchSceneKeyDown(evDeleted, canvas, apiDeleted, { lineMode: false });
      expect(apiDeleted.deleteSelected).toHaveBeenCalledTimes(1);
      expect(evDeleted.defaultPrevented).toBe(true);

      const apiNone = makeApi(false);
      const evNone = makeKeyEvent(key, { target: canvas });
      dispatchSceneKeyDown(evNone, canvas, apiNone, { lineMode: false });
      expect(apiNone.deleteSelected).toHaveBeenCalledTimes(1);
      expect(evNone.defaultPrevented).toBe(false);
    }
  });

  it("gates single-key shortcuts when shortcutsEnabled is false while keeping non-character keys active", () => {
    canvas.focus();
    const api = makeApi(true);
    const onEscape = vi.fn();
    const onEnter = vi.fn();

    for (const key of [
      "w",
      "W",
      "a",
      "A",
      "s",
      "S",
      "d",
      "D",
      "+",
      "=",
      "-",
      "_",
      "[",
      "]",
      "0",
      "1",
      "l",
      "p",
      "r",
    ]) {
      const ev = makeKeyEvent(key, { target: canvas });
      dispatchSceneKeyDown(ev, canvas, api, {
        lineMode: false,
        shapes: SHAPES,
        shortcutsEnabled: false,
        onEscape,
        onEnter,
      });
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(api.orbitCameraBy).not.toHaveBeenCalled();
    expect(api.zoomCameraBy).not.toHaveBeenCalled();
    expect(api.cycleSelection).not.toHaveBeenCalled();
    expect(api.resetCameraView).not.toHaveBeenCalled();
    expect(api.setShape).not.toHaveBeenCalled();
    expect(api.placeCurrentShape).not.toHaveBeenCalled();

    // Non-character keys remain active when shortcutsEnabled is false
    const arrowEv = makeKeyEvent("ArrowLeft", { target: canvas, repeat: true });
    dispatchSceneKeyDown(arrowEv, canvas, api, {
      lineMode: false,
      shapes: SHAPES,
      shortcutsEnabled: false,
      onEscape,
      onEnter,
    });
    expect(arrowEv.defaultPrevented).toBe(true);
    expect(api.nudgeSelectedOrCursor).toHaveBeenLastCalledWith(
      -KEYBOARD_STEP,
      0,
      0,
    );

    const spaceEv = makeKeyEvent(" ", { code: "Space", target: canvas });
    dispatchSceneKeyDown(spaceEv, canvas, api, {
      lineMode: false,
      shapes: SHAPES,
      shortcutsEnabled: false,
      onEscape,
      onEnter,
    });
    expect(spaceEv.defaultPrevented).toBe(true);
    expect(api.placeCurrentShape).toHaveBeenCalledTimes(1);

    dispatchSceneKeyDown(
      makeKeyEvent("Escape", { target: canvas }),
      canvas,
      api,
      {
        lineMode: false,
        shapes: SHAPES,
        shortcutsEnabled: false,
        onEscape,
        onEnter,
      },
    );
    expect(onEscape).toHaveBeenCalledTimes(1);

    dispatchSceneKeyDown(
      makeKeyEvent("Enter", { target: canvas }),
      canvas,
      api,
      {
        lineMode: false,
        shapes: SHAPES,
        shortcutsEnabled: false,
        onEscape,
        onEnter,
      },
    );
    expect(onEnter).toHaveBeenCalledTimes(1);

    const delEv = makeKeyEvent("Delete", { target: canvas });
    dispatchSceneKeyDown(delEv, canvas, api, {
      lineMode: false,
      shapes: SHAPES,
      shortcutsEnabled: false,
      onEscape,
      onEnter,
    });
    expect(delEv.defaultPrevented).toBe(true);
    expect(api.deleteSelected).toHaveBeenCalledTimes(1);
  });
});

describe("engine keyboard dispatcher integration", () => {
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

  it("VRHandLabEngine blocks keyboard shortcuts on SELECT elements, respects presenting, and guards Enter on interactive ancestors", () => {
    const select = document.createElement("select");
    const button = document.createElement("button");
    const buttonChild = document.createElement("span");
    button.appendChild(buttonChild);
    document.body.append(select, button);

    const api = makeApi(true);
    const finishLine = vi.fn();
    const fake = {
      presenting: false,
      opts: { canvas },
      lineMode: true,
      ...api,
      finishLine,
    };

    const handleKeyDown = VRHandLabEngine.prototype["handleKeyDown"] as (
      this: typeof fake,
      e: KeyboardEvent,
    ) => void;

    // SELECT focus protection: arrows, Space, Delete, Escape are all blocked
    select.focus();
    for (const key of ["ArrowLeft", " ", "Delete", "Escape"]) {
      const ev = makeKeyEvent(key, {
        target: select,
        code: key === " " ? "Space" : "",
      });
      handleKeyDown.call(fake, ev);
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(api.nudgeSelectedOrCursor).not.toHaveBeenCalled();
    expect(api.dropLinePointAtCursor).not.toHaveBeenCalled();
    expect(api.deleteSelected).not.toHaveBeenCalled();
    expect(finishLine).not.toHaveBeenCalled();

    // Enter inside a button ancestor is ignored
    button.focus();
    handleKeyDown.call(fake, makeKeyEvent("Enter", { target: buttonChild }));
    expect(finishLine).not.toHaveBeenCalled();

    // Canvas focused: navigation, Space, 0, Enter, Escape, Delete work,
    // while single-key lab shortcuts (1, l, r, p) are NOT dispatched in VR
    canvas.focus();
    handleKeyDown.call(fake, makeKeyEvent("1", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("p", { target: canvas }));
    expect(api.setShape).not.toHaveBeenCalled();
    expect(api.placeCurrentShape).not.toHaveBeenCalled();

    handleKeyDown.call(fake, makeKeyEvent("ArrowUp", { target: canvas }));
    expect(api.nudgeSelectedOrCursor).toHaveBeenLastCalledWith(
      0,
      KEYBOARD_STEP,
      0,
    );

    handleKeyDown.call(fake, makeKeyEvent("Enter", { target: canvas }));
    expect(finishLine).toHaveBeenCalledTimes(1);

    handleKeyDown.call(fake, makeKeyEvent("Escape", { target: canvas }));
    expect(finishLine).toHaveBeenCalledTimes(2);

    const delEv = makeKeyEvent("Delete", { target: canvas });
    handleKeyDown.call(fake, delEv);
    expect(api.deleteSelected).toHaveBeenCalledTimes(1);
    expect(delEv.defaultPrevented).toBe(true);

    // Presenting early return blocks all keyboard handling
    fake.presenting = true;
    api.nudgeSelectedOrCursor.mockClear();
    api.deleteSelected.mockClear();
    handleKeyDown.call(fake, makeKeyEvent("ArrowLeft", { target: canvas }));
    handleKeyDown.call(fake, makeKeyEvent("Delete", { target: canvas }));
    expect(api.nudgeSelectedOrCursor).not.toHaveBeenCalled();
    expect(api.deleteSelected).not.toHaveBeenCalled();
  });

  it("HandLabEngine and HandLabFallbackEngine reset camera on 0 when canvas is focused and handle Enter/Delete", () => {
    canvas.focus();

    // HandLabEngine
    const glApi = makeApi(true);
    const glToast = vi.fn();
    const glEmitMath = vi.fn();
    const glFake = {
      opts: { canvas },
      shortcutsEnabled: true,
      lineMode: true,
      activeLine: { pts: [1, 2] } as { pts: number[] } | null,
      ...glApi,
      toast: glToast,
      emitMath: glEmitMath,
    };
    const glHandleKeyDown = HandLabEngine.prototype["handleKeyDown"] as (
      this: typeof glFake,
      e: KeyboardEvent,
    ) => void;

    glHandleKeyDown.call(glFake, makeKeyEvent("0", { target: canvas }));
    expect(glApi.resetCameraView).toHaveBeenCalledTimes(1);
    expect(glApi.setShape).not.toHaveBeenCalled();

    glHandleKeyDown.call(glFake, makeKeyEvent("Enter", { target: canvas }));
    expect(glFake.activeLine).toBeNull();
    expect(glToast).toHaveBeenCalledWith("chain done");
    expect(glEmitMath).toHaveBeenCalledTimes(1);

    // HandLabFallbackEngine
    const fbApi = makeApi(true);
    const fbFinishLine = vi.fn();
    const fbFake = {
      opts: { canvas },
      shortcutsEnabled: true,
      lineMode: true,
      activeLine: { pts: [1, 2] } as { pts: number[] } | null,
      dragging: null,
      ...fbApi,
      finishLine: fbFinishLine,
    };
    const fbHandleKeyDown = HandLabFallbackEngine.prototype[
      "handleKeyDown"
    ] as (this: typeof fbFake, e: KeyboardEvent) => void;

    fbHandleKeyDown.call(fbFake, makeKeyEvent("0", { target: canvas }));
    expect(fbApi.resetCameraView).toHaveBeenCalledTimes(1);
    expect(fbApi.setShape).not.toHaveBeenCalled();

    fbHandleKeyDown.call(fbFake, makeKeyEvent("Enter", { target: canvas }));
    expect(fbFinishLine).toHaveBeenCalledTimes(1);
  });
});
