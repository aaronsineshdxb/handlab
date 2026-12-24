// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/caps", () => ({
  isIPadOS: vi.fn(() => true),
}));

import VrEntry from "./VrEntry";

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

describe("VrEntry iPadOS fallback accessibility", () => {
  it("renders a focusable main#main-content target for the global skip link with no nested header", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <>
          <a className="skip-link" href="#main-content">
            Skip to main content
          </a>
          <VrEntry />
        </>,
      );
    });

    const skipLink = container.querySelector(
      'a.skip-link[href="#main-content"]',
    ) as HTMLAnchorElement | null;
    const main = container.querySelector(
      "main#main-content.vr-fatal",
    ) as HTMLElement | null;
    const backLink = main?.querySelector(
      'a[href="/"]',
    ) as HTMLAnchorElement | null;

    expect(skipLink).not.toBeNull();
    expect(main).not.toBeNull();
    expect(main?.getAttribute("tabindex")).toBe("-1");
    expect(main?.querySelector("header")).toBeNull();
    expect(backLink?.textContent?.trim()).toBe("Back to the lab");

    // Verify activating the skip link target moves focus onto <main id="main-content">.
    const targetId = skipLink!.getAttribute("href")!.slice(1);
    const target = document.getElementById(targetId);
    expect(target).toBe(main);
    target!.focus();
    expect(document.activeElement).toBe(main);
  });
});
