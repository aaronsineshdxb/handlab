// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import ErrorBoundary from "./error";
import { metadata as teacherMetadata } from "./teacher/layout";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
});

describe("Route titles and error boundary", () => {
  it("exports a distinct title for /teacher", () => {
    expect(teacherMetadata.title).toBe("Teacher desk | HANDLAB");
  });

  it("sets document.title in ErrorBoundary and restores it on unmount", () => {
    document.title = "HANDLAB — 3D Hand Cursor";
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <ErrorBoundary error={new Error("boom")} reset={() => {}} />,
      );
    });

    expect(document.title).toBe("500 — Tracking interrupted | HANDLAB");
    const main = container.querySelector("main#main-content");
    expect(main).not.toBeNull();
    expect(main?.getAttribute("tabindex")).toBe("-1");

    act(() => {
      root?.unmount();
    });
    root = null;

    expect(document.title).toBe("HANDLAB — 3D Hand Cursor");
  });
});
