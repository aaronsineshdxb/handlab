// @vitest-environment jsdom
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { useFocusTransition } from "./useFocusTransition";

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

function mount<P extends object>(Component: React.ComponentType<P>, props: P) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(<Component {...props} />);
  });
  return container;
}

describe("useFocusTransition", () => {
  it("supports a single ref target for backward compatibility", () => {
    function SingleRefHarness() {
      const [replaced, setReplaced] = useState(false);
      const nextRef = useRef<HTMLButtonElement>(null);
      const requestFocus = useFocusTransition();

      return (
        <div>
          {!replaced ? (
            <button
              type="button"
              id="trigger"
              onClick={() => {
                requestFocus(nextRef);
                setReplaced(true);
              }}
            >
              Trigger
            </button>
          ) : (
            <button type="button" id="replacement" ref={nextRef}>
              Replacement
            </button>
          )}
        </div>
      );
    }

    const dom = mount(SingleRefHarness, {});
    const trigger = dom.querySelector<HTMLButtonElement>("#trigger")!;
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    act(() => {
      trigger.click();
    });

    const replacement = dom.querySelector<HTMLButtonElement>("#replacement")!;
    expect(document.activeElement).toBe(replacement);
  });

  it("skips null, disconnected, disabled, and aria-disabled candidates to focus the first eligible target", () => {
    const detached = document.createElement("button");
    detached.textContent = "Detached";

    function FallbackHarness() {
      const [step, setStep] = useState(0);
      const nullRef = useRef<HTMLButtonElement>(null);
      const detachedRef = useRef<HTMLButtonElement | null>(detached);
      const disabledRef = useRef<HTMLButtonElement>(null);
      const ariaDisabledRef = useRef<HTMLButtonElement>(null);
      const fallbackRef = useRef<HTMLButtonElement>(null);
      const requestFocus = useFocusTransition();

      return (
        <div>
          <button
            type="button"
            id="action"
            onClick={() => {
              requestFocus([
                nullRef,
                detachedRef,
                disabledRef,
                ariaDisabledRef,
                fallbackRef,
              ]);
              setStep((s) => s + 1);
            }}
          >
            Run ({step})
          </button>
          <button type="button" id="disabled-btn" ref={disabledRef} disabled>
            Disabled
          </button>
          <button
            type="button"
            id="aria-disabled-btn"
            ref={ariaDisabledRef}
            aria-disabled="true"
          >
            ARIA disabled
          </button>
          <button type="button" id="fallback-btn" ref={fallbackRef}>
            Fallback
          </button>
        </div>
      );
    }

    const dom = mount(FallbackHarness, {});
    const action = dom.querySelector<HTMLButtonElement>("#action")!;
    action.focus();

    act(() => {
      action.click();
    });

    const fallback = dom.querySelector<HTMLButtonElement>("#fallback-btn")!;
    expect(document.activeElement).toBe(fallback);
  });

  it("clears the pending request after commit so later unrelated renders do not steal focus", () => {
    function ClearAfterCommitHarness() {
      const [showTarget, setShowTarget] = useState(false);
      const [tick, setTick] = useState(0);
      const targetRef = useRef<HTMLButtonElement>(null);
      const requestFocus = useFocusTransition();

      return (
        <div>
          <button
            type="button"
            id="request-unavailable"
            onClick={() => {
              requestFocus([targetRef]);
              setTick((t) => t + 1);
            }}
          >
            Request unavailable ({tick})
          </button>
          <button
            type="button"
            id="mount-target-later"
            onClick={() => setShowTarget(true)}
          >
            Mount target later
          </button>
          {showTarget && (
            <button type="button" id="late-target" ref={targetRef}>
              Late target
            </button>
          )}
        </div>
      );
    }

    const dom = mount(ClearAfterCommitHarness, {});
    const requestBtn = dom.querySelector<HTMLButtonElement>(
      "#request-unavailable",
    )!;
    const mountLaterBtn = dom.querySelector<HTMLButtonElement>(
      "#mount-target-later",
    )!;

    requestBtn.focus();
    act(() => {
      requestBtn.click();
    });
    expect(document.activeElement).toBe(requestBtn);

    mountLaterBtn.focus();
    expect(document.activeElement).toBe(mountLaterBtn);

    act(() => {
      mountLaterBtn.click();
    });

    expect(dom.querySelector("#late-target")).not.toBeNull();
    expect(document.activeElement).toBe(mountLaterBtn);
  });
});
