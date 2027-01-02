// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { OrbitDragCoordinator } from "./orbitDragCoordinator";

describe("OrbitDragCoordinator", () => {
  it("intercepts canvas pointerdown in capture phase before bubble-phase OrbitControls listeners", () => {
    const canvas = document.createElement("canvas");
    const controls = { enabled: true };
    const order: string[] = [];
    let enabledAtBubble = true;

    // Simulate OrbitControls attaching its bubble-phase listener first.
    canvas.addEventListener("pointerdown", () => {
      order.push("orbit-bubble");
      enabledAtBubble = controls.enabled;
    });

    const coordinator = new OrbitDragCoordinator({
      canvas,
      controls,
      onPrimaryPointerDown: () => {
        order.push("coordinator-capture");
        return true;
      },
      onPointerUp: vi.fn(),
    });

    canvas.dispatchEvent(
      new MouseEvent("pointerdown", { button: 0, bubbles: true }),
    );

    expect(order).toEqual(["coordinator-capture", "orbit-bubble"]);
    expect(enabledAtBubble).toBe(false);
    expect(controls.enabled).toBe(false);
    expect(coordinator.isDragLocked).toBe(true);

    coordinator.dispose();
  });

  it("locks controls only when a primary press grabs an object and restores on pointerup", () => {
    const canvas = document.createElement("canvas");
    const controls = { enabled: true };
    let shouldGrab = false;
    const onDown = vi.fn(() => shouldGrab);
    const onUp = vi.fn();

    const coordinator = new OrbitDragCoordinator({
      canvas,
      controls,
      onPrimaryPointerDown: onDown,
      onPointerUp: onUp,
    });

    // Empty-canvas left press: controls stay enabled for orbiting.
    canvas.dispatchEvent(
      new MouseEvent("pointerdown", { button: 0, bubbles: true }),
    );
    expect(onDown).toHaveBeenCalledTimes(1);
    expect(controls.enabled).toBe(true);
    expect(coordinator.isDragLocked).toBe(false);

    window.dispatchEvent(
      new MouseEvent("pointerup", { button: 0, bubbles: true }),
    );
    expect(onUp).toHaveBeenCalledTimes(1);
    expect(controls.enabled).toBe(true);

    // Grabbing a solid/vertex: controls lock until primary pointerup.
    shouldGrab = true;
    canvas.dispatchEvent(
      new MouseEvent("pointerdown", { button: 0, bubbles: true }),
    );
    expect(controls.enabled).toBe(false);
    expect(coordinator.isDragLocked).toBe(true);

    // Secondary button pointerup must not prematurely unlock a primary drag.
    window.dispatchEvent(
      new MouseEvent("pointerup", { button: 2, bubbles: true }),
    );
    expect(controls.enabled).toBe(false);
    expect(coordinator.isDragLocked).toBe(true);
    expect(onUp).toHaveBeenCalledTimes(1);

    window.dispatchEvent(
      new MouseEvent("pointerup", { button: 0, bubbles: true }),
    );
    expect(onUp).toHaveBeenCalledTimes(2);
    expect(controls.enabled).toBe(true);
    expect(coordinator.isDragLocked).toBe(false);

    coordinator.dispose();
  });

  it("bypasses engine press callbacks for right-click and middle-click gestures", () => {
    const canvas = document.createElement("canvas");
    const controls = { enabled: true };
    const onDown = vi.fn(() => true);
    const onUp = vi.fn();

    const coordinator = new OrbitDragCoordinator({
      canvas,
      controls,
      onPrimaryPointerDown: onDown,
      onPointerUp: onUp,
    });

    for (const button of [1, 2]) {
      canvas.dispatchEvent(
        new MouseEvent("pointerdown", { button, bubbles: true }),
      );
      window.dispatchEvent(
        new MouseEvent("pointerup", { button, bubbles: true }),
      );
    }

    expect(onDown).not.toHaveBeenCalled();
    expect(onUp).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
    expect(coordinator.isDragLocked).toBe(false);

    coordinator.dispose();
  });

  it("unlocks controls and invokes onPointerCancel on pointercancel and window blur", () => {
    const canvas = document.createElement("canvas");
    const controls = { enabled: true };
    const onCancel = vi.fn();

    const coordinator = new OrbitDragCoordinator({
      canvas,
      controls,
      onPrimaryPointerDown: () => true,
      onPointerUp: vi.fn(),
      onPointerCancel: onCancel,
    });

    // pointercancel on canvas (bubbling) should cancel once and unlock.
    canvas.dispatchEvent(
      new MouseEvent("pointerdown", { button: 0, bubbles: true }),
    );
    expect(controls.enabled).toBe(false);
    canvas.dispatchEvent(new Event("pointercancel", { bubbles: true }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(controls.enabled).toBe(true);
    expect(coordinator.isDragLocked).toBe(false);

    // window blur mid-drag should also cancel and unlock.
    canvas.dispatchEvent(
      new MouseEvent("pointerdown", { button: 0, bubbles: true }),
    );
    expect(controls.enabled).toBe(false);
    window.dispatchEvent(new Event("blur"));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(controls.enabled).toBe(true);
    expect(coordinator.isDragLocked).toBe(false);

    // Idle blur / pointercancel when no press is active is a no-op.
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("pointercancel"));
    expect(onCancel).toHaveBeenCalledTimes(2);

    coordinator.dispose();
  });

  it("respects external lock conditions across unlock, pointercancel, blur, and sync", () => {
    const canvas = document.createElement("canvas");
    const controls = { enabled: true };
    let presenting = false;
    const onDown = vi.fn(() => true);
    const onCancel = vi.fn();

    const coordinator = new OrbitDragCoordinator({
      canvas,
      controls,
      onPrimaryPointerDown: onDown,
      onPointerUp: vi.fn(),
      onPointerCancel: onCancel,
      isExternallyLocked: () => presenting,
    });

    // Start drag, then enter XR presentation.
    canvas.dispatchEvent(
      new MouseEvent("pointerdown", { button: 0, bubbles: true }),
    );
    expect(controls.enabled).toBe(false);

    presenting = true;
    coordinator.releaseDragLock();
    expect(controls.enabled).toBe(false);

    // pointercancel and blur while presenting must keep controls disabled.
    window.dispatchEvent(new Event("pointercancel"));
    window.dispatchEvent(new Event("blur"));
    expect(controls.enabled).toBe(false);

    // Primary pointerdown while presenting is ignored.
    canvas.dispatchEvent(
      new MouseEvent("pointerdown", { button: 0, bubbles: true }),
    );
    expect(onDown).toHaveBeenCalledTimes(1);
    expect(controls.enabled).toBe(false);

    // Exiting presentation restores controls.
    presenting = false;
    coordinator.syncControlsEnabled();
    expect(controls.enabled).toBe(true);

    coordinator.dispose();
  });

  it("removes all listeners on dispose", () => {
    const canvas = document.createElement("canvas");
    const controls = { enabled: true };
    const onDown = vi.fn(() => true);
    const onUp = vi.fn();
    const onCancel = vi.fn();

    const coordinator = new OrbitDragCoordinator({
      canvas,
      controls,
      onPrimaryPointerDown: onDown,
      onPointerUp: onUp,
      onPointerCancel: onCancel,
    });

    coordinator.dispose();

    canvas.dispatchEvent(
      new MouseEvent("pointerdown", { button: 0, bubbles: true }),
    );
    window.dispatchEvent(
      new MouseEvent("pointerup", { button: 0, bubbles: true }),
    );
    window.dispatchEvent(new Event("pointercancel"));
    window.dispatchEvent(new Event("blur"));

    expect(onDown).not.toHaveBeenCalled();
    expect(onUp).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
  });
});
