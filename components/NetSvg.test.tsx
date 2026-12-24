import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import NetSvg from "./NetSvg";

describe("NetSvg", () => {
  it("renders a six-square cube net with accessible title and desc", () => {
    const markup = renderToStaticMarkup(<NetSvg shape="cube" unfold={0.7} />);
    expect(markup.match(/<rect/g)?.length).toBe(6);
    expect(markup).toMatch(/aria-labelledby="[^"]+"/);
    expect(markup).toMatch(/aria-describedby="[^"]+"/);
    expect(markup).toContain(">Cube net</title>");
    expect(markup).toContain("<desc id=");
  });

  it("renders the cylinder lateral band formula in desc and hides duplicate visual text", () => {
    const markup = renderToStaticMarkup(
      <NetSvg shape="cylinder" unfold={0.7} />,
    );
    expect(markup).toMatch(/<desc[^>]*>[^<]*lateral 2πrh[^<]*<\/desc>/);
    expect(markup).toMatch(
      /<text[^>]*aria-hidden="true"[^>]*>lateral 2πrh<\/text>/,
    );
  });

  it("exposes cone and sphere formulas in desc and hides duplicate visual text", () => {
    const cone = renderToStaticMarkup(<NetSvg shape="cone" unfold={0.7} />);
    expect(cone).toMatch(/<desc[^>]*>[^<]*sector \+ base[^<]*<\/desc>/);
    expect(cone).toMatch(
      /<text[^>]*aria-hidden="true"[^>]*>sector \+ base<\/text>/,
    );

    const sphere = renderToStaticMarkup(<NetSvg shape="sphere" unfold={0.7} />);
    expect(sphere).toMatch(/<desc[^>]*>[^<]*gore approximation[^<]*<\/desc>/);
    expect(sphere).toMatch(
      /<text[^>]*aria-hidden="true"[^>]*>gore approximation<\/text>/,
    );
  });

  it("falls back gracefully for non-developable solids", () => {
    const markup = renderToStaticMarkup(<NetSvg shape="torus" unfold={0.7} />);
    expect(markup).toContain("Torus net");
  });

  it("uses theme tokens and mirrors pyramid triangular faces symmetrically", () => {
    const markup = renderToStaticMarkup(<NetSvg shape="pyramid" unfold={1} />);
    expect(markup).toContain("var(--color-ink)");
    expect(markup).toContain("var(--color-accent)");
    expect(markup).not.toContain("#0F172A");
    // Left apex x = 130 - 30 - 52 = 48; right apex x = 130 + 30 + 52 = 212
    expect(markup).toContain("48,105");
    expect(markup).toContain("212,105");
  });

  it("renders flat-top hexPrism caps hinged with dashed fold lines", () => {
    const markup = renderToStaticMarkup(
      <NetSvg shape="hexPrism" unfold={0.7} />,
    );
    expect(markup).toContain(">Hexagonal prism net</title>");
    expect(markup.match(/<rect/g)?.length).toBe(6);
    expect(markup.match(/<polygon/g)?.length).toBe(2);
    // 5 vertical lateral fold lines + 2 horizontal cap fold lines
    expect(markup.match(/<line/g)?.length).toBe(7);
  });

  it("renders dynamically centered octa net with 8 faces and dashed fold guides", () => {
    const markup = renderToStaticMarkup(<NetSvg shape="octa" unfold={1} />);
    expect(markup).toContain(">Octahedron net</title>");
    expect(markup.match(/<polygon/g)?.length).toBe(8);
    // 5 strip fold guides + 2 cap fold guides
    expect(markup.match(/<line/g)?.length).toBe(7);
  });
});
