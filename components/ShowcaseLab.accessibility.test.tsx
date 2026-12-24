// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DomainSwitcher from "./DomainSwitcher";
import SceneController from "./SceneController";
import ShowcaseLab from "./ShowcaseLab";
import type { SceneObjectSummary } from "../lib/sceneControl";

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

function visibleText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  for (const srOnly of clone.querySelectorAll(".sr-only")) {
    srOnly.remove();
  }
  // Strip purely decorative arrow/math glyphs when checking spoken word prefixes.
  for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) {
    hidden.remove();
  }
  return normalizeText(clone.textContent);
}

function computedAccessibleName(el: Element): string {
  const ariaLabel = normalizeText(el.getAttribute("aria-label"));
  return ariaLabel || accessibleText(el);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Checks WCAG 2.2 SC 2.5.3 (Label in Name) + Technique G208:
 * the accessible name must start with the visible label text on a whole-word boundary.
 */
function matchesVisibleLabelPrefix(visible: string, accessible: string): boolean {
  const cleanVisible = normalizeText(visible).toLowerCase();
  const cleanAccessible = normalizeText(accessible).toLowerCase();
  if (!cleanVisible || !cleanAccessible) return false;
  const pattern = new RegExp(`^${escapeRegExp(cleanVisible)}(?:$|[^a-z0-9])`);
  return pattern.test(cleanAccessible);
}

describe("WCAG 2.5.3 Label in Name matcher", () => {
  it("requires whole-word prefix matching rather than loose substring matching", () => {
    expect(matchesVisibleLabelPrefix("control", "Control scene")).toBe(true);
    expect(matchesVisibleLabelPrefix("scene", "Scene and settings")).toBe(true);
    expect(matchesVisibleLabelPrefix("Prev", "Prev solid")).toBe(true);
    expect(matchesVisibleLabelPrefix("X", "X minus, move left")).toBe(true);
    expect(matchesVisibleLabelPrefix("Orbit", "Orbit left")).toBe(true);
    expect(matchesVisibleLabelPrefix("Zoom", "Zoom plus, in")).toBe(true);

    // Substring-only or non-prefix mismatches must fail.
    expect(matchesVisibleLabelPrefix("control", "Scene controller")).toBe(false);
    expect(matchesVisibleLabelPrefix("scene", "Settings and scene")).toBe(false);
    expect(matchesVisibleLabelPrefix("Prev", "Select previous solid")).toBe(false);
    expect(matchesVisibleLabelPrefix("X", "Move left (-X)")).toBe(false);
  });
});

describe("DomainSwitcher accessible names", () => {
  it("computes accessible names from full visible link text without hiding prefixes", () => {
    const container = parseMarkup(renderToStaticMarkup(<DomainSwitcher active="geometry" />));
    const links = Array.from(container.querySelectorAll("nav.domain-switch a"));

    expect(links.length).toBeGreaterThanOrEqual(2);

    const names = links.map((link) => {
      const visible = normalizeText(link.textContent);
      const accessible = computedAccessibleName(link);
      expect(link.querySelector('[aria-hidden="true"]')).toBeNull();
      expect(matchesVisibleLabelPrefix(visible, accessible)).toBe(true);
      return accessible;
    });

    expect(names).toEqual(["GEO Geometry", "VR Immersive"]);
  });
});

describe("ShowcaseLab rail accessible names", () => {
  it("aligns every rail button accessible name with its visible label word at the start", () => {
    const container = parseMarkup(renderToStaticMarkup(<ShowcaseLab />));
    const buttons = Array.from(container.querySelectorAll("nav.sc-rail button.sc-fab"));

    expect(buttons.length).toBe(8);

    const byVisible = new Map<string, string>();
    for (const button of buttons) {
      const visible = normalizeText(button.querySelector("i")?.textContent);
      const accessible = computedAccessibleName(button);
      expect(visible).not.toBe("");
      expect(accessible).not.toBe("");
      expect(
        matchesVisibleLabelPrefix(visible, accessible),
        `Expected rail button "${visible}" accessible name "${accessible}" to start with "${visible}" as a whole word`,
      ).toBe(true);
      byVisible.set(visible.toLowerCase(), accessible);
    }

    expect(byVisible.get("shapes")).toBe("Shapes");
    expect(byVisible.get("lines")).toBe("Lines and measure tools");
    expect(byVisible.get("control")).toBe("Control scene");
    expect(byVisible.get("camera")).toBe("Camera preview");
    expect(byVisible.get("math")).toBe("Math panel");
    expect(byVisible.get("learn")).toBe("Learn lessons");
    expect(byVisible.get("scene")).toBe("Scene and settings");
    expect(byVisible.get("help")).toBe("Help and gesture map");
  });
});

describe("SceneController accessible names", () => {
  const sampleObjects: SceneObjectSummary[] = [
    { index: 0, shape: "cube", color: "#2563eb", position: [0, 0.2, 0], selected: true },
    { index: 1, shape: "sphere", color: "#ef4444", position: [1, 0, -0.5], selected: false },
  ];

  for (const variant of ["showcase", "vr"] as const) {
    it(`aligns every button accessible name with its visible label in the ${variant} variant`, () => {
      const container = parseMarkup(
        renderToStaticMarkup(
          <SceneController
            variant={variant}
            objects={sampleObjects}
            lineMode={true}
            shapeLabel="Cube"
            onSelectObject={() => undefined}
            onCycleSelection={() => undefined}
            onNudge={() => undefined}
            onDeleteSelected={() => undefined}
            onPlaceShape={() => undefined}
            onDropLinePoint={() => undefined}
            onFinishLine={() => undefined}
            onOrbit={() => undefined}
            onZoom={() => undefined}
            onResetView={() => undefined}
          />,
        ),
      );

      const buttons = Array.from(container.querySelectorAll("button"));
      expect(buttons.length).toBeGreaterThanOrEqual(19);

      const names: string[] = [];
      for (const button of buttons) {
        const visible = visibleText(button);
        const accessible = computedAccessibleName(button);
        expect(visible).not.toBe("");
        expect(accessible).not.toBe("");
        expect(
          matchesVisibleLabelPrefix(visible, accessible),
          `[${variant}] Expected button visible="${visible}" accessible="${accessible}" to match WCAG 2.5.3 whole-word prefix`,
        ).toBe(true);
        names.push(accessible);
      }

      expect(names).toContain("Prev solid");
      expect(names).toContain("Next solid");
      expect(names).toContain("Delete solid");
      expect(names).toContain("X minus, move left");
      expect(names).toContain("X plus, move right");
      expect(names).toContain("Y minus, move down");
      expect(names).toContain("Y plus, move up");
      expect(names).toContain("Z minus, move back");
      expect(names).toContain("Z plus, move forward");
      expect(names).toContain("Orbit left");
      expect(names).toContain("Orbit right");
      expect(names).toContain("Orbit up");
      expect(names).toContain("Orbit down");
      expect(names).toContain("Zoom plus, in");
      expect(names).toContain("Zoom minus, out");
    });
  }
});
