// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DomainSwitcher from "./DomainSwitcher";
import ShowcaseLab from "./ShowcaseLab";

function parseMarkup(markup: string): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = markup;
  return container;
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function accessibleText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) {
    hidden.remove();
  }
  return normalizeText(clone.textContent);
}

describe("DomainSwitcher accessible names", () => {
  it("computes accessible names from full visible link text without hiding prefixes", () => {
    const container = parseMarkup(renderToStaticMarkup(<DomainSwitcher active="geometry" />));
    const links = Array.from(container.querySelectorAll("nav.domain-switch a"));

    expect(links.length).toBeGreaterThanOrEqual(2);

    const names = links.map((link) => {
      const visible = normalizeText(link.textContent);
      const accessible = normalizeText(link.getAttribute("aria-label")) || accessibleText(link);
      expect(link.querySelector('[aria-hidden="true"]')).toBeNull();
      expect(accessible.toLowerCase()).toContain(visible.toLowerCase());
      expect(accessible.toLowerCase().startsWith(visible.toLowerCase())).toBe(true);
      return accessible;
    });

    expect(names).toEqual(["GEO Geometry", "VR Immersive"]);
  });
});

describe("ShowcaseLab rail accessible names", () => {
  it("aligns every rail button aria-label with its visible label text", () => {
    const container = parseMarkup(renderToStaticMarkup(<ShowcaseLab />));
    const buttons = Array.from(container.querySelectorAll("nav.sc-rail button.sc-fab"));

    expect(buttons.length).toBe(8);

    const byVisible = new Map<string, string>();
    for (const button of buttons) {
      const visible = normalizeText(button.querySelector("i")?.textContent);
      const ariaLabel = normalizeText(button.getAttribute("aria-label"));
      expect(visible).not.toBe("");
      expect(ariaLabel).not.toBe("");
      expect(ariaLabel.toLowerCase()).toContain(visible.toLowerCase());
      byVisible.set(visible.toLowerCase(), ariaLabel);
    }

    expect(byVisible.get("lines")).toBe("Lines and measure tools");
    expect(byVisible.get("control")).toBe("Scene controller");
    expect(byVisible.get("learn")).toBe("Learn lessons");
    expect(byVisible.get("help")).toBe("Help and gesture map");

    for (const key of ["shapes", "lines", "camera", "math", "learn", "help"]) {
      expect(byVisible.get(key)?.toLowerCase().startsWith(key)).toBe(true);
    }
  });

  it("renders one Hand status region landmark with no role=status or aria-live on .sc-status or #t-pinch", () => {
    const container = parseMarkup(renderToStaticMarkup(<ShowcaseLab />));
    const handStatusRegions = container.querySelectorAll('[aria-label="Hand status"]');
    expect(handStatusRegions).toHaveLength(1);
    expect(handStatusRegions[0]?.getAttribute("role")).toBe("region");

    const scStatus = container.querySelector(".sc-status");
    expect(scStatus).not.toBeNull();
    expect(scStatus?.getAttribute("role")).toBeNull();
    expect(scStatus?.getAttribute("aria-live")).toBeNull();
    expect(scStatus?.getAttribute("aria-label")).toBeNull();

    const tPinch = container.querySelector("#t-pinch");
    expect(tPinch).not.toBeNull();
    expect(tPinch?.getAttribute("role")).toBeNull();
    expect(tPinch?.getAttribute("aria-live")).toBeNull();
    expect(tPinch?.closest('[role="status"], [aria-live]')).toBeNull();
  });
});
