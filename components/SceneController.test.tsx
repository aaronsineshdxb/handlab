// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { SceneObjectSummary } from "../lib/sceneControl";
import SceneController from "./SceneController";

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

function buttonByText(dom: HTMLElement, text: string): HTMLButtonElement {
  const btn = [...dom.querySelectorAll("button")].find(
    (b) => b.textContent?.replace(/\s+/g, " ").trim() === text,
  );
  if (!btn) {
    throw new Error(`Button "${text}" not found`);
  }
  return btn;
}

function mountHarness(
  initialObjects: SceneObjectSummary[],
  initialLineMode = false,
) {
  function Harness() {
    const [objects, setObjects] = useState(initialObjects);
    const [lineMode, setLineMode] = useState(initialLineMode);

    const handleDeleteSelected = () => {
      setObjects((prev) =>
        prev
          .filter((o) => !o.selected)
          .map((o, idx) => ({ ...o, index: idx, selected: false })),
      );
    };

    return (
      <SceneController
        objects={objects}
        lineMode={lineMode}
        shapeLabel="Cube"
        onSelectObject={() => undefined}
        onCycleSelection={() => undefined}
        onNudge={() => undefined}
        onDeleteSelected={handleDeleteSelected}
        onPlaceShape={() => undefined}
        onDropLinePoint={() => undefined}
        onFinishLine={() => setLineMode(false)}
        onOrbit={() => undefined}
        onZoom={() => undefined}
        onResetView={() => undefined}
      />
    );
  }

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(<Harness />);
  });
  return container;
}

describe("SceneController focus transitions", () => {
  it("moves focus from Delete solid to Prev solid when solids remain", () => {
    const dom = mountHarness([
      {
        index: 0,
        shape: "cube",
        color: "#2563eb",
        position: [0, 0, 0],
        selected: true,
      },
      {
        index: 1,
        shape: "sphere",
        color: "#ef4444",
        position: [1, 0, 0],
        selected: false,
      },
    ]);

    const deleteBtn = buttonByText(dom, "Delete solid");
    const prevBtn = buttonByText(dom, "Prev solid");
    deleteBtn.focus();
    expect(document.activeElement).toBe(deleteBtn);

    act(() => {
      deleteBtn.click();
    });

    expect(deleteBtn.disabled).toBe(true);
    expect(prevBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(prevBtn);
  });

  it("falls back from Delete solid to Place Cube when the last solid is deleted", () => {
    const dom = mountHarness([
      {
        index: 0,
        shape: "cube",
        color: "#2563eb",
        position: [0, 0, 0],
        selected: true,
      },
    ]);

    const deleteBtn = buttonByText(dom, "Delete solid");
    const prevBtn = buttonByText(dom, "Prev solid");
    const placeBtn = buttonByText(dom, "Place Cube");
    deleteBtn.focus();
    expect(document.activeElement).toBe(deleteBtn);

    act(() => {
      deleteBtn.click();
    });

    expect(deleteBtn.disabled).toBe(true);
    expect(prevBtn.disabled).toBe(true);
    expect(document.activeElement).toBe(placeBtn);
  });

  it("moves focus from Finish in line mode to Reset view when line mode exits", () => {
    const dom = mountHarness([], true);

    const finishBtn = buttonByText(dom, "Finish");
    const resetViewBtn = buttonByText(dom, "Reset view");
    finishBtn.focus();
    expect(document.activeElement).toBe(finishBtn);

    act(() => {
      finishBtn.click();
    });

    expect(
      [...dom.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Finish",
      ),
    ).toBeUndefined();
    expect(document.activeElement).toBe(resetViewBtn);
  });
});
