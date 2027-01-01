import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AccentPicker, { AccentSection } from "./AccentPicker";
import { ACCENT_IDS, ACCENTS } from "../../lib/theme";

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

  it("announces the active color label", () => {
    const markup = renderToStaticMarkup(<AccentPicker />);
    expect(markup).toContain("Color: Teal");
    expect(markup).not.toContain("scheme:");
  });

  it("exposes a shared section with heading", () => {
    const markup = renderToStaticMarkup(<AccentSection />);
    expect(markup).toContain("Color scheme");
    expect(markup).toContain('role="group"');
  });
});
