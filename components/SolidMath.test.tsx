// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import * as math from "../lib/geometry/math";
import SolidMath, { type StudioState } from "./SolidMath";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const DEFAULT_STUDIO_STATE: StudioState = {
  wireframe: false,
  matMode: "standard",
  detail: 1,
  clipAxis: null,
  clipPos: 0,
};

describe("SolidMath accessibility and Studio tabs", () => {
  function setupMatchMedia() {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }

  it("renders a three-tab SegmentedControl in Studio mode and hides it in Basic mode", () => {
    const studioHtml = renderToStaticMarkup(
      <SolidMath
        shape="cube"
        dims={{ a: 1 }}
        onReset={() => {}}
        studio
        is2D={false}
        studioState={DEFAULT_STUDIO_STATE}
        onWireframe={() => {}}
        onMatMode={() => {}}
        onDetail={() => {}}
        onClipAxis={() => {}}
        onClipPos={() => {}}
      />,
    );
    expect(studioHtml).toContain('aria-label="Studio math section"');
    expect(studioHtml).toContain(">Math<");
    expect(studioHtml).toContain(">Mesh<");
    expect(studioHtml).toContain(">2D net<");
    expect(studioHtml).toContain("Volume V");

    const basicHtml = renderToStaticMarkup(
      <SolidMath
        shape="cube"
        dims={{ a: 1 }}
        onReset={() => {}}
        studio={false}
        is2D={false}
        studioState={DEFAULT_STUDIO_STATE}
        onWireframe={() => {}}
        onMatMode={() => {}}
        onDetail={() => {}}
        onClipAxis={() => {}}
        onClipPos={() => {}}
      />,
    );
    expect(basicHtml).not.toContain('aria-label="Studio math section"');
    expect(basicHtml).toContain("Volume V");
  });

  it("groups mesh/material and cross-section slice chips with aria-labelledby on the Mesh tab", () => {
    setupMatchMedia();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => {
        root.render(
          <SolidMath
            shape="cube"
            dims={{ a: 1 }}
            onReset={() => {}}
            studio
            is2D={false}
            studioState={DEFAULT_STUDIO_STATE}
            onWireframe={() => {}}
            onMatMode={() => {}}
            onDetail={() => {}}
            onClipAxis={() => {}}
            onClipPos={() => {}}
          />,
        );
      });

      const meshTab = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Mesh",
      );
      expect(meshTab).toBeDefined();
      act(() => {
        meshTab!.click();
      });

      const html = host.innerHTML;
      expect(html).toContain(
        '<h3 id="solid-math-mesh-heading" class="solid-math__h">Mesh &amp; material</h3>',
      );
      expect(html).toContain(
        '<div class="sc-chips" role="group" aria-labelledby="solid-math-mesh-heading">',
      );
      expect(html).toContain(
        '<h3 id="solid-math-slice-heading" class="solid-math__h">Cross-section slice</h3>',
      );
      expect(html).toContain(
        '<div class="sc-chips" role="group" aria-labelledby="solid-math-slice-heading">',
      );
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("preserves face spacing and studio state across Math, Mesh, and 2D net tab switches", async () => {
    setupMatchMedia();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    const customStudioState: StudioState = {
      wireframe: true,
      matMode: "clay",
      detail: 2,
      clipAxis: "x",
      clipPos: 0.5,
    };

    try {
      await act(async () => {
        root.render(
          <SolidMath
            shape="cube"
            dims={{ a: 1 }}
            onReset={() => {}}
            studio
            is2D={false}
            studioState={customStudioState}
            onWireframe={() => {}}
            onMatMode={() => {}}
            onDetail={() => {}}
            onClipAxis={() => {}}
            onClipPos={() => {}}
          />,
        );
      });

      const clickTab = async (label: string) => {
        const btn = Array.from(
          host.querySelectorAll('[aria-label="Studio math section"] button'),
        ).find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
        expect(btn).toBeDefined();
        await act(async () => {
          btn.click();
        });
      };

      await clickTab("2D net");
      for (
        let i = 0;
        i < 40 && !host.querySelector('input[aria-label="Face spacing"]');
        i++
      ) {
        await act(async () => {
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        });
      }

      const spacingInput = host.querySelector(
        'input[aria-label="Face spacing"]',
      ) as HTMLInputElement;
      expect(spacingInput).not.toBeNull();
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )!.set!;
      act(() => {
        setter.call(spacingInput, "0.65");
        spacingInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(spacingInput.value).toBe("0.65");

      await clickTab("Mesh");
      const wireframeBtn = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Wireframe",
      );
      expect(wireframeBtn?.getAttribute("aria-pressed")).toBe("true");
      const clayBtn = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Clay",
      );
      expect(clayBtn?.getAttribute("aria-pressed")).toBe("true");

      await clickTab("Math");
      expect(host.textContent).toContain("Volume V");

      await clickTab("2D net");
      const restoredSpacing = host.querySelector(
        'input[aria-label="Face spacing"]',
      ) as HTMLInputElement;
      expect(restoredSpacing.value).toBe("0.65");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("displays Selected vs Next solid target indicator in the panel title", () => {
    const selectedHtml = renderToStaticMarkup(
      <SolidMath
        shape="cylinder"
        dims={{ r: 3.2, h: 6 }}
        target="selected"
        onReset={() => {}}
        studio={false}
        is2D={false}
        studioState={DEFAULT_STUDIO_STATE}
        onWireframe={() => {}}
        onMatMode={() => {}}
        onDetail={() => {}}
        onClipAxis={() => {}}
        onClipPos={() => {}}
      />,
    );
    expect(selectedHtml).toContain("Cylinder · Selected");

    const nextHtml = renderToStaticMarkup(
      <SolidMath
        shape="prism"
        dims={{ w: 4, h: 5, d: 3 }}
        target="next"
        onReset={() => {}}
        studio={false}
        is2D={false}
        studioState={DEFAULT_STUDIO_STATE}
        onWireframe={() => {}}
        onMatMode={() => {}}
        onDetail={() => {}}
        onClipAxis={() => {}}
        onClipPos={() => {}}
      />,
    );
    expect(nextHtml).toContain("Rect. Prism · Next solid");
  });
});

describe("SolidMath memoization", () => {
  it("skips re-rendering on unrelated parent updates when callbacks are stable", () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const dims = { a: 1 };
    const onReset = vi.fn();
    const onClose = vi.fn();
    const onWireframe = vi.fn();
    const onMatMode = vi.fn();
    const onDetail = vi.fn();
    const onClipAxis = vi.fn();
    const onClipPos = vi.fn();
    const metricsSpy = vi.spyOn(math, "metricsFor");
    let bumpParent: (() => void) | null = null;

    function Harness() {
      const [tick, setTick] = useState(0);
      bumpParent = () => setTick((t) => t + 1);
      return (
        <div data-tick={tick}>
          <SolidMath
            shape="cube"
            dims={dims}
            onReset={onReset}
            onClose={onClose}
            studio={false}
            is2D={false}
            studioState={DEFAULT_STUDIO_STATE}
            onWireframe={onWireframe}
            onMatMode={onMatMode}
            onDetail={onDetail}
            onClipAxis={onClipAxis}
            onClipPos={onClipPos}
          />
        </div>
      );
    }

    try {
      act(() => {
        root.render(<Harness />);
      });
      expect(metricsSpy).toHaveBeenCalledTimes(1);

      for (let i = 0; i < 5; i++) {
        act(() => {
          bumpParent?.();
        });
      }
      expect(metricsSpy).toHaveBeenCalledTimes(1);
    } finally {
      metricsSpy.mockRestore();
      act(() => root.unmount());
      host.remove();
    }
  });
});

describe("SolidMath lazy 2D net preview", () => {
  function setupMatchMedia() {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }

  it("loads and renders NetSvg for unfoldable solids when 2D net is toggled in Studio mode", async () => {
    setupMatchMedia();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          <SolidMath
            shape="cube"
            dims={{ a: 1 }}
            onReset={() => {}}
            studio
            is2D={false}
            studioState={DEFAULT_STUDIO_STATE}
            onWireframe={() => {}}
            onMatMode={() => {}}
            onDetail={() => {}}
            onClipAxis={() => {}}
            onClipPos={() => {}}
          />,
        );
      });

      const netBtn = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "2D net",
      );
      expect(netBtn).toBeDefined();
      expect(host.querySelector("svg.net-svg")).toBeNull();

      await act(async () => {
        netBtn!.click();
      });
      for (let i = 0; i < 40 && !host.querySelector("svg.net-svg"); i++) {
        await act(async () => {
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        });
      }
      expect(host.querySelector("svg.net-svg")).not.toBeNull();

      expect(host.textContent).toContain("Cube net");
      expect(
        host.querySelector('input[aria-label="Face spacing"]'),
      ).not.toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("shows the non-developable message for knot when 2D net is toggled in Studio mode", async () => {
    setupMatchMedia();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          <SolidMath
            shape="knot"
            dims={{ a: 1 }}
            onReset={() => {}}
            studio
            is2D={false}
            studioState={DEFAULT_STUDIO_STATE}
            onWireframe={() => {}}
            onMatMode={() => {}}
            onDetail={() => {}}
            onClipAxis={() => {}}
            onClipPos={() => {}}
          />,
        );
      });

      const netBtn = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "2D net",
      );
      expect(netBtn).toBeDefined();

      await act(async () => {
        netBtn!.click();
      });

      expect(host.textContent).toContain("Torus knot net");
      expect(host.textContent).toContain("Non-developable");
      expect(host.querySelector("svg.net-svg")).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("preserves lifted netOpen and netSpacing across unmount and remount", async () => {
    setupMatchMedia();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let setMounted: ((open: boolean) => void) | null = null;

    function ParentHarness() {
      const [mounted, setMountedState] = useState(true);
      const [netOpen, setNetOpen] = useState(false);
      const [netSpacing, setNetSpacing] = useState(0);
      setMounted = setMountedState;
      return mounted ? (
        <SolidMath
          shape="cube"
          dims={{ a: 1 }}
          onReset={() => {}}
          studio
          is2D={false}
          studioState={DEFAULT_STUDIO_STATE}
          onWireframe={() => {}}
          onMatMode={() => {}}
          onDetail={() => {}}
          onClipAxis={() => {}}
          onClipPos={() => {}}
          netOpen={netOpen}
          netSpacing={netSpacing}
          onNetOpen={setNetOpen}
          onNetSpacing={setNetSpacing}
        />
      ) : null;
    }

    try {
      await act(async () => {
        root.render(<ParentHarness />);
      });

      const netBtn = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "2D net",
      );
      expect(netBtn?.getAttribute("aria-pressed")).toBe("false");

      await act(async () => {
        netBtn!.click();
      });
      expect(netBtn?.getAttribute("aria-pressed")).toBe("true");

      const slider = host.querySelector<HTMLInputElement>(
        'input[aria-label="Face spacing"]',
      );
      expect(slider).not.toBeNull();

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set;
        setter?.call(slider, "0.65");
        slider!.dispatchEvent(new Event("input", { bubbles: true }));
        slider!.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(slider!.value).toBe("0.65");
      expect(slider!.getAttribute("aria-valuetext")).toBe("65%");

      // Unmount SolidMath (as ShowcaseLab does when closing the math drawer).
      await act(async () => {
        setMounted?.(false);
      });
      expect(host.querySelector("#solid-math-panel")).toBeNull();

      // Remount SolidMath and verify both netOpen and netSpacing persisted.
      await act(async () => {
        setMounted?.(true);
      });
      const remountedBtn = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "2D net",
      );
      expect(remountedBtn?.getAttribute("aria-pressed")).toBe("true");
      const remountedSlider = host.querySelector<HTMLInputElement>(
        'input[aria-label="Face spacing"]',
      );
      expect(remountedSlider).not.toBeNull();
      expect(remountedSlider!.value).toBe("0.65");
      expect(remountedSlider!.getAttribute("aria-valuetext")).toBe("65%");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
