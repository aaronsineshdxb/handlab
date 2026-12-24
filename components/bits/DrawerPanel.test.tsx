// @vitest-environment jsdom
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import DrawerPanel from "./DrawerPanel";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
});

function mount(element: React.ReactElement) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
  return container;
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(resolve));
}

describe("DrawerPanel focus management", () => {
  it("moves focus into the panel heading on open and restores focus to the trigger on Close", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const triggerRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
            Open shapes
          </button>
          {open && (
            <DrawerPanel
              id="test-drawer"
              className="sc-drawer"
              ariaLabel="Shapes"
              title="Foundations"
              onClose={() => setOpen(false)}
              returnFocusRef={triggerRef}
            >
              <button type="button">Cube</button>
            </DrawerPanel>
          )}
        </>
      );
    }

    const dom = mount(<Harness />);
    const trigger = dom.querySelector("button") as HTMLButtonElement;
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    act(() => {
      trigger.click();
    });

    const heading = dom.querySelector("#test-drawer h2") as HTMLHeadingElement;
    expect(heading).not.toBeNull();
    expect(document.activeElement).toBe(heading);

    const closeBtn = dom.querySelector(
      'button[aria-label="Close"]',
    ) as HTMLButtonElement;
    act(() => {
      closeBtn.click();
    });
    await flushMicrotasks();

    expect(dom.querySelector("#test-drawer")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("skips auto-focus when autoFocus is false (initial desktop SolidMath mount)", () => {
    function Harness() {
      return (
        <>
          <button type="button" id="outside-btn">
            Outside
          </button>
          <DrawerPanel
            id="solid-math-panel"
            className="solid-math"
            headClassName="solid-math__head"
            ariaLabel="Solid mathematics"
            title="Cylinder · live math"
            autoFocus={false}
            onClose={() => {}}
          >
            <button type="button">Wireframe</button>
          </DrawerPanel>
        </>
      );
    }

    const dom = mount(<Harness />);
    const heading = dom.querySelector("#solid-math-panel h2");
    expect(heading).not.toBeNull();
    expect(document.activeElement).not.toBe(heading);
    expect(document.activeElement).toBe(document.body);
  });

  it("dismisses via Escape and restores focus to the triggering button", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const triggerRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
            Math
          </button>
          {open && (
            <DrawerPanel
              id="solid-math-panel"
              className="solid-math"
              ariaLabel="Solid mathematics"
              title="Cylinder · live math"
              onClose={() => setOpen(false)}
              returnFocusRef={triggerRef}
            >
              <button type="button">Reset</button>
            </DrawerPanel>
          )}
        </>
      );
    }

    const dom = mount(<Harness />);
    const trigger = dom.querySelector("button") as HTMLButtonElement;
    act(() => {
      trigger.click();
    });

    expect(dom.querySelector("#solid-math-panel")).not.toBeNull();

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await flushMicrotasks();

    expect(dom.querySelector("#solid-math-panel")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("closes the panel containing document.activeElement on Escape, or the most recently opened panel otherwise", () => {
    const closeMath = vi.fn();
    const closeDrawer = vi.fn();

    function DualHarness({
      showMath,
      showDrawer,
    }: {
      showMath: boolean;
      showDrawer: boolean;
    }) {
      return (
        <>
          <button id="outside-control" type="button">
            Canvas control
          </button>
          {showMath && (
            <DrawerPanel
              id="solid-math-panel"
              className="solid-math"
              ariaLabel="Solid mathematics"
              title="Live math"
              autoFocus={false}
              onClose={closeMath}
            >
              <button id="math-inner" type="button">
                Reset
              </button>
            </DrawerPanel>
          )}
          {showDrawer && (
            <DrawerPanel
              id="sc-drawer-shapes"
              className="sc-drawer"
              ariaLabel="Shape library"
              title="Foundations"
              onClose={closeDrawer}
            >
              <button id="drawer-inner" type="button">
                Cube
              </button>
            </DrawerPanel>
          )}
        </>
      );
    }

    const dom = mount(<DualHarness showMath showDrawer={false} />);
    act(() => {
      root!.render(<DualHarness showMath showDrawer />);
    });

    // Focus inside SolidMath (older panel): Escape must close SolidMath.
    const mathInner = dom.querySelector("#math-inner") as HTMLButtonElement;
    mathInner.focus();
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(closeMath).toHaveBeenCalledTimes(1);
    expect(closeDrawer).toHaveBeenCalledTimes(0);

    // Focus outside both panels: Escape must close the most recently opened panel (drawer).
    const outside = dom.querySelector("#outside-control") as HTMLButtonElement;
    outside.focus();
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(closeDrawer).toHaveBeenCalledTimes(1);
    expect(closeMath).toHaveBeenCalledTimes(1);
  });
});
