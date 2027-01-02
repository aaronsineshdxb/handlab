// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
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

function setScrollMetrics(
  el: HTMLElement,
  {
    clientHeight,
    scrollHeight,
    scrollTop,
  }: { clientHeight: number; scrollHeight: number; scrollTop: number },
) {
  Object.defineProperty(el, "clientHeight", {
    configurable: true,
    value: clientHeight,
  });
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    value: scrollHeight,
  });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    writable: true,
    value: scrollTop,
  });
}

describe("DrawerPanel scroll fade", () => {
  it("sets data-scroll-more when content overflows and clears it at the bottom edge", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <DrawerPanel
          id="test-drawer"
          className="sc-drawer"
          ariaLabel="Test drawer"
          title="Test"
          autoFocus={false}
        >
          <p>Drawer body</p>
        </DrawerPanel>,
      );
    });

    const aside = container.querySelector("#test-drawer") as HTMLElement;
    expect(aside).not.toBeNull();
    expect(aside.querySelector(".sc-drawer__scroll-fade")).not.toBeNull();
    expect(aside.getAttribute("data-scroll-more")).toBeNull();

    // Simulate vertical overflow.
    setScrollMetrics(aside, {
      clientHeight: 300,
      scrollHeight: 600,
      scrollTop: 0,
    });
    act(() => {
      aside.dispatchEvent(new Event("scroll"));
    });
    expect(aside.getAttribute("data-scroll-more")).toBe("true");

    // Simulate scrolling to the bottom edge.
    aside.scrollTop = 300;
    act(() => {
      aside.dispatchEvent(new Event("scroll"));
    });
    expect(aside.getAttribute("data-scroll-more")).toBeNull();
  });
});
