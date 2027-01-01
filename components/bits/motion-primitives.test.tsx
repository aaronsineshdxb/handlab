// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useReducedMotion } from "../../lib/useReducedMotion";
import AnimatedList from "./AnimatedList";
import Magnet from "./Magnet";
import SegmentedControl from "./SegmentedControl";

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
  vi.restoreAllMocks();
});

function mount(element: React.ReactElement): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
  return container;
}

function stubMatchMedia(initial: { reduced?: boolean; fine?: boolean }) {
  const listeners = new Map<string, Set<(e: MediaQueryListEvent) => void>>();
  const state = {
    "(prefers-reduced-motion: reduce)": !!initial.reduced,
    "(pointer: fine)": !!initial.fine,
  } as Record<string, boolean>;

  const matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() {
      return !!state[query];
    },
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(
      (event: string, fn: (e: MediaQueryListEvent) => void) => {
        if (event !== "change") return;
        let set = listeners.get(query);
        if (!set) {
          set = new Set();
          listeners.set(query, set);
        }
        set.add(fn);
      },
    ),
    removeEventListener: vi.fn(
      (event: string, fn: (e: MediaQueryListEvent) => void) => {
        if (event !== "change") return;
        listeners.get(query)?.delete(fn);
      },
    ),
    dispatchEvent: vi.fn(),
  }));

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: matchMedia,
  });

  return {
    matchMedia,
    setQuery(query: string, matches: boolean) {
      state[query] = matches;
      const evt = { matches, media: query } as MediaQueryListEvent;
      for (const fn of listeners.get(query) ?? []) {
        fn(evt);
      }
    },
    listenerCount(query: string) {
      return listeners.get(query)?.size ?? 0;
    },
  };
}

describe("useReducedMotion", () => {
  it("reflects initial prefers-reduced-motion state, updates live, and unsubscribes on unmount", () => {
    const mq = stubMatchMedia({ reduced: false });

    function Probe() {
      const reduced = useReducedMotion();
      return <output data-reduced={String(reduced)}>{String(reduced)}</output>;
    }

    const dom = mount(<Probe />);
    const out = dom.querySelector("output")!;
    expect(out.textContent).toBe("false");
    expect(mq.listenerCount("(prefers-reduced-motion: reduce)")).toBe(1);

    act(() => {
      mq.setQuery("(prefers-reduced-motion: reduce)", true);
    });
    expect(out.textContent).toBe("true");

    act(() => {
      mq.setQuery("(prefers-reduced-motion: reduce)", false);
    });
    expect(out.textContent).toBe("false");

    act(() => {
      root?.unmount();
      root = null;
    });
    expect(mq.listenerCount("(prefers-reduced-motion: reduce)")).toBe(0);
  });

  it("renders false during SSR", () => {
    function Probe() {
      const reduced = useReducedMotion();
      return <span>{String(reduced)}</span>;
    }
    expect(renderToStaticMarkup(<Probe />)).toBe("<span>false</span>");
  });
});

describe("SegmentedControl", () => {
  const OPTIONS = [
    { id: "learn", label: "Learn" },
    { id: "studio", label: "Studio" },
  ] as const;

  it("renders a single transform-animated thumb and disables animation under reduced motion", () => {
    const mq = stubMatchMedia({ reduced: false });

    function Harness() {
      const [mode, setMode] = useState<"learn" | "studio">("learn");
      return (
        <SegmentedControl
          label="Learning mode"
          options={OPTIONS}
          value={mode}
          onChange={setMode}
        />
      );
    }

    const dom = mount(<Harness />);
    const group = dom.querySelector(
      '[role="group"][aria-label="Learning mode"]',
    );
    expect(group).not.toBeNull();

    const thumbs = dom.querySelectorAll(".seg__thumb");
    expect(thumbs).toHaveLength(1);
    const thumb = thumbs[0] as HTMLSpanElement;
    expect(thumb.classList.contains("seg__thumb--animated")).toBe(true);
    expect(thumb.style.transform).toContain("translate3d(");
    expect(thumb.style.transform).toContain("scaleX(");

    const buttons = Array.from(
      dom.querySelectorAll<HTMLButtonElement>("button.seg__btn"),
    );
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("false");

    act(() => {
      buttons[1]?.click();
    });
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("false");
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("true");

    act(() => {
      mq.setQuery("(prefers-reduced-motion: reduce)", true);
    });
    expect(thumb.classList.contains("seg__thumb--animated")).toBe(false);
  });
});

describe("Magnet", () => {
  it("renders a static div with no transform updates when reduced motion is active", () => {
    stubMatchMedia({ reduced: true, fine: true });
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");

    const dom = mount(
      <Magnet>
        <button type="button">Cube</button>
      </Magnet>,
    );
    const wrapper = dom.querySelector(".magnet") as HTMLDivElement;
    expect(wrapper).not.toBeNull();

    act(() => {
      wrapper.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          clientX: 80,
          clientY: 40,
        }),
      );
    });
    expect(rafSpy).not.toHaveBeenCalled();
    expect(wrapper.style.transform).toBe("");
  });

  it("updates translate3d inside rAF on fine pointer and resets on mouseleave", () => {
    stubMatchMedia({ reduced: false, fine: true });
    let rafCb: FrameRequestCallback | null = null;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCb = cb;
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const dom = mount(
      <Magnet strength={0.3}>
        <button type="button">Cube</button>
      </Magnet>,
    );
    const wrapper = dom.querySelector(".magnet") as HTMLDivElement;
    vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 100,
      height: 40,
      right: 100,
      bottom: 40,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    act(() => {
      wrapper.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          clientX: 70,
          clientY: 30,
        }),
      );
    });
    expect(rafCb).not.toBeNull();
    act(() => {
      rafCb?.(16);
    });
    expect(wrapper.style.transform).toBe("translate3d(6px, 3px, 0px)");

    act(() => {
      wrapper.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    });
    expect(wrapper.style.transform).toBe("translate3d(0px, 0px, 0px)");
  });
});

describe("AnimatedList", () => {
  it("applies stagger class and index custom property when motion is enabled, and renders static items under reduced motion", () => {
    const mq = stubMatchMedia({ reduced: false });

    const dom = mount(
      <AnimatedList>
        {[
          <button key="a" type="button">
            Lesson 1
          </button>,
          <button key="b" type="button">
            Lesson 2
          </button>,
        ]}
      </AnimatedList>,
    );

    let items = Array.from(dom.querySelectorAll<HTMLLIElement>("li"));
    expect(items).toHaveLength(2);
    expect(items[0]?.classList.contains("alist__item--stagger")).toBe(true);
    expect(items[0]?.style.getPropertyValue("--alist-index")).toBe("0");
    expect(items[1]?.style.getPropertyValue("--alist-index")).toBe("1");

    act(() => {
      mq.setQuery("(prefers-reduced-motion: reduce)", true);
    });
    items = Array.from(dom.querySelectorAll<HTMLLIElement>("li"));
    expect(items[0]?.classList.contains("alist__item--stagger")).toBe(false);
    expect(items[0]?.style.getPropertyValue("--alist-index")).toBe("");
  });
});
