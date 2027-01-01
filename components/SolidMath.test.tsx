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

describe("SolidMath accessibility", () => {
  it("groups mesh/material and cross-section slice chips with aria-labelledby", () => {
    const html = renderToStaticMarkup(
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
});
