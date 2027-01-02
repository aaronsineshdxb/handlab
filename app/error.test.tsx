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

  it("sets document.title in ErrorBoundary, hides raw exception text, preserves digest, and restores title on unmount", () => {
    document.title = "HANDLAB — 3D Hand Cursor";
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const err = Object.assign(new Error("raw secret stack boom"), {
      digest: "DIGEST-99",
    });

    act(() => {
      root?.render(<ErrorBoundary error={err} reset={() => {}} />);
    });

    expect(document.title).toBe("Workspace paused | HANDLAB");
    expect(document.title).not.toContain("500");
    expect(container.textContent).not.toContain("500");
    expect(container.textContent).not.toContain("raw secret stack boom");
    expect(container.textContent).toContain("Workspace paused");
    expect(container.textContent).toContain("DIGEST-99");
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
