import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AccentPicker, { AccentSection } from "./AccentPicker";
import { ACCENT_IDS, ACCENTS, DEFAULT_SCHEME } from "../../lib/theme";

describe("AccentPicker", () => {
  it("renders every preset scheme plus a custom well", () => {
    const markup = renderToStaticMarkup(<AccentPicker />);

    expect(markup).toContain('role="group"');
    for (const id of ACCENT_IDS) {
      expect(markup).toContain(`${ACCENTS[id].label} color scheme`);
    }
    expect(markup).toContain('aria-label="Custom color scheme"');
    expect(markup).toContain('type="color"');
  });

  it("initializes SSR state to DEFAULT_SCHEME (blue) with matching active swatch and readable color label", () => {
    const markup = renderToStaticMarkup(<AccentPicker />);
    expect(DEFAULT_SCHEME).toBe("blue");
    expect(markup).toContain("Color: Blue");
    expect(markup).not.toContain("scheme:");
    expect(markup).toMatch(
      /<button[^>]*aria-pressed="true"[^>]*aria-label="blue color scheme"[^>]*class="accent-swatch active"/,
    );
    expect(markup).not.toMatch(
      /<button[^>]*aria-pressed="true"[^>]*aria-label="teal color scheme"/,
    );
  });

  it("exposes a shared section with heading", () => {
    const markup = renderToStaticMarkup(<AccentSection />);
    expect(markup).toContain("Color scheme");
    expect(markup).toContain('role="group"');
  });
});
