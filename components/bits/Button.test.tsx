// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import Button from "./Button";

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

describe("Button", () => {
  it("defaults to primary variant and type=button", () => {
    const markup = renderToStaticMarkup(<Button>Save</Button>);
    expect(markup).toBe(
      '<button type="button" class="hl-btn hl-btn--primary">Save</button>',
    );
  });

  it("renders secondary and compact variants with active and custom classes", () => {
    const secondary = renderToStaticMarkup(
      <Button variant="secondary" className="extra">
        Export PNG
      </Button>,
    );
    expect(secondary).toBe(
      '<button type="button" class="hl-btn hl-btn--secondary extra">Export PNG</button>',
    );

    const compactActive = renderToStaticMarkup(
      <Button variant="compact" active aria-pressed>
        Shapes 101 · intro
      </Button>,
    );
    expect(compactActive).toBe(
      '<button type="button" class="hl-btn hl-btn--compact is-active" aria-pressed="true">Shapes 101 · intro</button>',
    );

    const danger = renderToStaticMarkup(
      <Button variant="danger">Turn off camera</Button>,
    );
    expect(danger).toBe(
      '<button type="button" class="hl-btn hl-btn--danger">Turn off camera</button>',
    );
  });

  it("renders a plain anchor when href is provided", () => {
    const markup = renderToStaticMarkup(
      <Button variant="secondary" href="/">
        ← Desktop lab
      </Button>,
    );
    expect(markup).toBe(
      '<a href="/" class="hl-btn hl-btn--secondary">← Desktop lab</a>',
    );
  });

  it("forwards ref to the underlying button element", () => {
    const btnRef = createRef<HTMLButtonElement>();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <Button ref={btnRef} variant="secondary">
          Leave
        </Button>,
      );
    });

    expect(btnRef.current).toBeInstanceOf(HTMLButtonElement);
    expect(btnRef.current?.textContent).toBe("Leave");
  });

  it("renders aria-disabled and aria-busy without native disabled when loading is true, and blocks clicks and form submission", () => {
    const onClick = vi.fn();
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <form onSubmit={onSubmit}>
          <Button type="submit" loading onClick={onClick}>
            Join
          </Button>
        </form>,
      );
    });

    const btn = container.querySelector("button") as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(btn.hasAttribute("disabled")).toBe(false);
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(btn.getAttribute("aria-busy")).toBe("true");

    btn.focus();
    expect(document.activeElement).toBe(btn);

    act(() => {
      btn.click();
    });

    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(btn);
  });

  it("suppresses onClick when aria-disabled is true without disabling focus", () => {
    const onClick = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <Button variant="secondary" aria-disabled onClick={onClick}>
          Import lesson JSON
        </Button>,
      );
    });

    const btn = container.querySelector("button") as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(btn.getAttribute("aria-busy")).toBeNull();

    btn.focus();
    act(() => {
      btn.click();
    });

    expect(onClick).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(btn);
  });
});
