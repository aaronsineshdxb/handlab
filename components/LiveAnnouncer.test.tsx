// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveAnnouncerProvider, useStatusAnnouncer } from "./LiveAnnouncer";
import ThemeToggle from "./bits/ThemeToggle";
import AccentPicker from "./bits/AccentPicker";
import SolidMath from "./SolidMath";
import NumericCard from "./NumericCard";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;

function mount(node: React.ReactNode): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = container = null;
  vi.useRealTimers();
});

describe("LiveAnnouncerProvider", () => {
  it("mounts persistent polite and assertive regions and re-queues identical messages", () => {
    vi.useFakeTimers();
    let trigger!: (msg: string, politeness?: "polite" | "assertive") => void;

    function Harness() {
      const { announce } = useStatusAnnouncer();
      trigger = announce;
      return null;
    }

    const dom = mount(
      <LiveAnnouncerProvider>
        <Harness />
      </LiveAnnouncerProvider>,
    );

    const polite = dom.querySelector(
      '[role="status"][aria-live="polite"][aria-atomic="true"]',
    );
    const assertive = dom.querySelector(
      '[role="alert"][aria-live="assertive"][aria-atomic="true"]',
    );
    expect(polite).not.toBeNull();
    expect(assertive).not.toBeNull();

    act(() => trigger("3 objects", "polite"));
    expect(polite?.textContent).toBe("");
    act(() => vi.advanceTimersByTime(40));
    expect(polite?.textContent).toBe("3 objects");

    // Repeated identical message clears first and re-announces
    act(() => trigger("3 objects", "polite"));
    expect(polite?.textContent).toBe("");
    act(() => vi.advanceTimersByTime(40));
    expect(polite?.textContent).toBe("3 objects");

    // Rapid burst coalesces to latest message
    act(() => {
      trigger("1 object", "polite");
      trigger("2 objects", "polite");
      trigger("3 objects", "polite");
    });
    act(() => vi.advanceTimersByTime(40));
    expect(polite?.textContent).toBe("3 objects");

    act(() => trigger("Not quite — try again.", "assertive"));
    act(() => vi.advanceTimersByTime(40));
    expect(assertive?.textContent).toBe("Not quite — try again.");

    // Two synchronous assertive calls within the same event both appear without dropping the first
    act(() => {
      trigger("Not quite — try again.", "assertive");
      trigger("Hint: check the grid.", "assertive");
    });
    expect(assertive?.textContent).toBe("");
    act(() => vi.advanceTimersByTime(40));
    expect(assertive?.textContent).toBe(
      "Not quite — try again. Hint: check the grid.",
    );

    // Repeated identical assertive message clears first and re-announces
    act(() => {
      trigger("Not quite — try again.", "assertive");
      trigger("Hint: check the grid.", "assertive");
    });
    expect(assertive?.textContent).toBe("");
    act(() => vi.advanceTimersByTime(40));
    expect(assertive?.textContent).toBe(
      "Not quite — try again. Hint: check the grid.",
    );
  });
});

describe("Accessible control primitives", () => {
  it("ThemeToggle exposes role=switch, aria-checked, and stable Dark mode label", () => {
    const dom = mount(<ThemeToggle />);
    const btn = dom.querySelector<HTMLButtonElement>("button.theme-toggle")!;
    expect(btn.getAttribute("role")).toBe("switch");
    expect(btn.getAttribute("aria-pressed")).toBeNull();
    expect(btn.getAttribute("aria-checked")).toBe("false");
    expect(btn.textContent).toBe("Dark mode");

    act(() => btn.click());
    expect(btn.getAttribute("aria-checked")).toBe("true");
    expect(btn.textContent).toBe("Dark mode");
  });

  it("AccentPicker exposes selected state on custom color input when chosen", () => {
    const dom = mount(<AccentPicker />);
    const input = dom.querySelector<HTMLInputElement>('input[type="color"]')!;
    expect(input.getAttribute("aria-label")).toBe("Custom color scheme");

    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )!.set!;
    act(() => {
      setter.call(input, "#ff00aa");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.getAttribute("aria-label")).toBe(
      "Custom color scheme, selected, #ff00aa",
    );
  });

  it("SolidMath exposes Studio math tabs and formatted slider aria-valuetext", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const dom = mount(
      <SolidMath
        shape="cube"
        dims={{ a: 2 }}
        onReset={() => {}}
        studio={true}
        is2D={false}
        studioState={{
          wireframe: false,
          matMode: "standard",
          detail: 1,
          clipAxis: null,
          clipPos: 0,
        }}
        onWireframe={() => {}}
        onMatMode={() => {}}
        onDetail={() => {}}
        onClipAxis={() => {}}
        onClipPos={() => {}}
      />,
    );

    const meshBtn = [...dom.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent === "Mesh",
    )!;
    expect(meshBtn).toBeDefined();
    expect(meshBtn.getAttribute("aria-pressed")).toBe("false");
    act(() => meshBtn.click());
    expect(meshBtn.getAttribute("aria-pressed")).toBe("true");

    const tessSlider = dom.querySelector<HTMLInputElement>(
      'input[aria-label="Tessellation level"]',
    )!;
    expect(tessSlider.getAttribute("aria-valuetext")).toBe("Level 1");

    const netBtn = [...dom.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent === "2D net",
    )!;
    expect(netBtn).toBeDefined();
    expect(netBtn.getAttribute("aria-pressed")).toBe("false");

    act(() => netBtn.click());
    expect(netBtn.textContent).toBe("2D net");
    expect(netBtn.getAttribute("aria-pressed")).toBe("true");

    const spacingSlider = dom.querySelector<HTMLInputElement>(
      'input[aria-label="Face spacing"]',
    )!;
    expect(spacingSlider.getAttribute("aria-valuetext")).toBe("0%");

    vi.unstubAllGlobals();
  });

  it("NumericCard re-announces repeated wrong attempts through LiveAnnouncerProvider", () => {
    vi.useFakeTimers();
    const dom = mount(
      <LiveAnnouncerProvider>
        <NumericCard
          question="2 + 2?"
          answer={4}
          tolerance={0}
          onAnswer={() => {}}
        />
      </LiveAnnouncerProvider>,
    );

    const input = dom.querySelector<HTMLInputElement>("input")!;
    const submit = dom.querySelector<HTMLButtonElement>("button")!;
    const assertive = dom.querySelector('[data-live-announcer="assertive"]')!;

    const setNativeValue = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )!.set!;
    act(() => {
      setNativeValue.call(input, "9");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    act(() => submit.click());
    act(() => vi.advanceTimersByTime(40));
    expect(assertive.textContent).toBe("Not quite. Try again.");

    act(() => submit.click());
    expect(assertive.textContent).toBe("");
    act(() => vi.advanceTimersByTime(40));
    expect(assertive.textContent).toBe("Not quite. Try again.");
  });
});
