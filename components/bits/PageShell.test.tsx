// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import PageShell from "./PageShell";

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

function parseMarkup(markup: string): HTMLDivElement {
  const el = document.createElement("div");
  el.innerHTML = markup;
  return el;
}

describe("PageShell", () => {
  it("renders banner as a sibling before a focusable main landmark inside rootClassName", () => {
    const dom = parseMarkup(
      renderToStaticMarkup(
        <PageShell
          rootClassName="page-root"
          mainClassName="page-main"
          banner={
            <header className="page-header">
              <h1>Handlab</h1>
            </header>
          }
        >
          <p>Workspace body</p>
        </PageShell>,
      ),
    );

    const wrapper = dom.firstElementChild as HTMLElement | null;
    expect(wrapper?.tagName).toBe("DIV");
    expect(wrapper?.className).toBe("page-root");

    const header = dom.querySelector("header.page-header");
    const main = dom.querySelector("main#main-content");
    expect(header).not.toBeNull();
    expect(main).not.toBeNull();
    expect(main?.getAttribute("tabindex")).toBe("-1");
    expect(main?.className).toBe("page-main");
    expect(main?.querySelector("header")).toBeNull();
    expect(header?.closest("main")).toBeNull();
    expect(Array.from(wrapper?.children ?? [])).toEqual([header, main]);
  });

  it("renders main directly without an extra wrapper when rootClassName and banner are omitted", () => {
    const dom = parseMarkup(
      renderToStaticMarkup(
        <PageShell mainClassName="vr-fatal">
          <p>Fallback notice</p>
        </PageShell>,
      ),
    );

    expect(dom.children.length).toBe(1);
    const main = dom.firstElementChild;
    expect(main?.tagName).toBe("MAIN");
    expect(main?.id).toBe("main-content");
    expect(main?.getAttribute("tabindex")).toBe("-1");
    expect(main?.className).toBe("vr-fatal");
  });

  it("renders banner and main as top-level siblings when banner is provided without rootClassName", () => {
    const dom = parseMarkup(
      renderToStaticMarkup(
        <PageShell banner={<header>Top</header>}>
          <p>Body</p>
        </PageShell>,
      ),
    );

    expect(Array.from(dom.children).map((el) => el.tagName)).toEqual([
      "HEADER",
      "MAIN",
    ]);
    expect(dom.querySelector("main")?.id).toBe("main-content");
    expect(dom.querySelector("main")?.getAttribute("tabindex")).toBe("-1");
  });

  it("allows programmatic skip-link focus to move onto main#main-content", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <PageShell rootClassName="shell" banner={<header>Banner</header>}>
          <button type="button">Action</button>
        </PageShell>,
      );
    });

    const main = container.querySelector(
      "main#main-content",
    ) as HTMLElement | null;
    expect(main).not.toBeNull();
    main!.focus();
    expect(document.activeElement).toBe(main);
  });
});
