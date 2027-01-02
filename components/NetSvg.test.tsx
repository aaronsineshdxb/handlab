import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import NetSvg, { hasUnfoldableNet } from "./NetSvg";

function attrNum(tag: string | undefined, name: string): number {
  if (!tag) throw new Error(`Missing SVG element while reading ${name}`);
  const m = tag.match(new RegExp(`${name}="([^"]+)"`));
  if (!m) throw new Error(`Missing attribute ${name} in ${tag}`);
  return Number(m[1]);
}

describe("NetSvg", () => {
  it("renders a six-square cube net with accessible title, desc, and live edge label", () => {
    const markup = renderToStaticMarkup(
      <NetSvg shape="cube" dims={{ a: 4.5 }} spacing={0} />,
    );
    const rects = markup.match(/<rect[^>]+>/g) ?? [];
    expect(rects.length).toBe(6);
    expect(markup).toMatch(/aria-labelledby="[^"]+"/);
    expect(markup).toMatch(/aria-describedby="[^"]+"/);
    expect(markup).toContain(">Cube net</title>");
    expect(markup).toMatch(/<desc[^>]*>[^<]*a = 4\.50 cm[^<]*<\/desc>/);
    expect(markup).toMatch(
      /<text[^>]*aria-hidden="true"[^>]*>a = 4\.50 cm<\/text>/,
    );

    // At spacing=0, middle row squares [0,1], [1,1], [2,1] touch flush
    const left = rects[1];
    const center = rects[2];
    expect(attrNum(left, "x") + attrNum(left, "width")).toBeCloseTo(
      attrNum(center, "x"),
      1,
    );
  });

  it("scales cylinder net proportionally from live dims and joins caps flush at 0 spacing", () => {
    const tall = renderToStaticMarkup(
      <NetSvg shape="cylinder" dims={{ r: 1.5, h: 8 }} spacing={0} />,
    );
    const wide = renderToStaticMarkup(
      <NetSvg shape="cylinder" dims={{ r: 4, h: 2 }} spacing={0} />,
    );

    expect(tall).toMatch(/<desc[^>]*>[^<]*r = 1\.50 cm[^<]*<\/desc>/);
    expect(tall).toMatch(/2πr = 9\.42 cm/);
    expect(tall).toMatch(/h = 8\.00 cm/);
    expect(wide).toMatch(/2πr = 25\.13 cm/);
    expect(wide).toMatch(/h = 2\.00 cm/);

    const tallRect = tall.match(/<rect[^>]+>/)![0];
    const wideRect = wide.match(/<rect[^>]+>/)![0];
    const tallRatio = attrNum(tallRect, "width") / attrNum(tallRect, "height");
    const wideRatio = attrNum(wideRect, "width") / attrNum(wideRect, "height");
    expect(tallRatio).toBeCloseTo((2 * Math.PI * 1.5) / 8, 1);
    expect(wideRatio).toBeCloseTo((2 * Math.PI * 4) / 2, 1);
    expect(wideRatio).toBeGreaterThan(tallRatio * 5);

    // At spacing=0, top and bottom circles are tangent to the lateral rectangle
    const circles = wide.match(/<circle[^>]+>/g) ?? [];
    expect(circles.length).toBe(2);
    const topCy = attrNum(circles[0], "cy");
    const topR = attrNum(circles[0], "r");
    const rectY = attrNum(wideRect, "y");
    const rectH = attrNum(wideRect, "height");
    const botCy = attrNum(circles[1], "cy");
    expect(topCy + topR).toBeCloseTo(rectY, 0);
    expect(botCy - topR).toBeCloseTo(rectY + rectH, 0);
  });

  it("keeps extreme cylinder and cone aspect ratios inside the viewBox", () => {
    const flatCyl = renderToStaticMarkup(
      <NetSvg shape="cylinder" dims={{ r: 5, h: 1 }} spacing={0} />,
    );
    expect(flatCyl).not.toContain("NaN");
    const cylRect = flatCyl.match(/<rect[^>]+>/)![0];
    expect(attrNum(cylRect, "x")).toBeGreaterThanOrEqual(0);
    expect(attrNum(cylRect, "x") + attrNum(cylRect, "width")).toBeLessThan(260);

    const flatCone = renderToStaticMarkup(
      <NetSvg shape="cone" dims={{ r: 5, h: 1 }} spacing={0} />,
    );
    expect(flatCone).not.toContain("NaN");
    // Wide flat cone has sector angle > 180 deg -> large-arc-flag = 1
    expect(flatCone).toMatch(/A [0-9.]+ [0-9.]+ 0 1 1/);
    const baseCircle = flatCone.match(/<circle[^>]+>/)![0];
    const cy = attrNum(baseCircle, "cy");
    const r = attrNum(baseCircle, "r");
    expect(cy + r).toBeLessThanOrEqual(220);
  });

  it("updates cone sector geometry and callouts from live dims", () => {
    const defaultCone = renderToStaticMarkup(
      <NetSvg shape="cone" spacing={0} />,
    );
    const tallCone = renderToStaticMarkup(
      <NetSvg shape="cone" dims={{ r: 1, h: 9 }} spacing={0} />,
    );

    expect(defaultCone).toMatch(/<desc[^>]*>[^<]*ℓ = 5\.39 cm[^<]*<\/desc>/);
    expect(defaultCone).toMatch(
      /<text[^>]*aria-hidden="true"[^>]*>r = 2\.00 cm · ℓ = 5\.39 cm/,
    );
    expect(tallCone).toMatch(/ℓ = 9\.06 cm/);
    expect(tallCone).not.toBe(defaultCone);
  });

  it("treats sphere as non-developable and hides gore approximation", () => {
    expect(hasUnfoldableNet("sphere")).toBe(false);
    const sphere = renderToStaticMarkup(<NetSvg shape="sphere" spacing={0} />);
    expect(sphere).toContain("net-empty");
    expect(sphere).toContain("Sphere net");
    expect(sphere).toContain("Non-developable");
    expect(sphere).not.toContain("gore approximation");
    expect(sphere).not.toContain("<ellipse");
  });

  it("falls back gracefully for non-developable solids", () => {
    expect(hasUnfoldableNet("torus")).toBe(false);
    expect(hasUnfoldableNet("knot")).toBe(false);
    const markup = renderToStaticMarkup(<NetSvg shape="torus" spacing={0.5} />);
    expect(markup).toContain("Torus net");
  });

  it("uses theme tokens, updates pyramid slant height from dims, and mirrors faces symmetrically", () => {
    const shortPyr = renderToStaticMarkup(
      <NetSvg shape="pyramid" dims={{ a: 4, h: 2 }} spacing={0} />,
    );
    const tallPyr = renderToStaticMarkup(
      <NetSvg shape="pyramid" dims={{ a: 4, h: 9 }} spacing={0} />,
    );
    expect(shortPyr).toContain("var(--color-ink)");
    expect(shortPyr).toContain("var(--color-accent)");
    expect(shortPyr).not.toContain("#0F172A");
    expect(shortPyr).toContain("a = 4.00 cm · ℓ = 2.83 cm");
    expect(tallPyr).toContain("a = 4.00 cm · ℓ = 9.22 cm");

    // Verify left and right triangle apexes remain symmetric around cx = 130
    const polys = shortPyr.match(/<polygon[^>]+>/g) ?? [];
    expect(polys.length).toBe(4);
    const leftPts = polys[2].match(/points="([^"]+)"/)![1].split(" ");
    const rightPts = polys[3].match(/points="([^"]+)"/)![1].split(" ");
    const leftApexX = Number(leftPts[2].split(",")[0]);
    const rightApexX = Number(rightPts[2].split(",")[0]);
    expect((leftApexX + rightApexX) / 2).toBeCloseTo(130, 0);
  });

  it("updates rectangular prism face widths from live w, h, d dims", () => {
    const markup = renderToStaticMarkup(
      <NetSvg shape="prism" dims={{ w: 6, h: 4, d: 2 }} spacing={0} />,
    );
    expect(markup).toContain("w = 6.00 · h = 4.00 · d = 2.00 cm");
    const rects = markup.match(/<rect[^>]+>/g) ?? [];
    expect(rects.length).toBe(6);
    const wFace = attrNum(rects[0], "width");
    const dFace = attrNum(rects[1], "width");
    expect(wFace / dFace).toBeCloseTo(6 / 2, 1);
    // Flush at spacing=0
    expect(attrNum(rects[0], "x") + wFace).toBeCloseTo(
      attrNum(rects[1], "x"),
      0,
    );
  });

  it("renders proportional triPrism and hexPrism nets with live labels", () => {
    const tri = renderToStaticMarkup(
      <NetSvg shape="triPrism" dims={{ a: 2, h: 8 }} spacing={0} />,
    );
    expect(tri).toContain(">Triangular prism net</title>");
    expect(tri).toContain("a = 2.00 cm · h = 8.00 cm");
    expect(tri.match(/<rect/g)?.length).toBe(3);
    expect(tri.match(/<polygon/g)?.length).toBe(2);

    const hex = renderToStaticMarkup(
      <NetSvg shape="hexPrism" dims={{ a: 2.5, h: 6 }} spacing={0.5} />,
    );
    expect(hex).toContain(">Hexagonal prism net</title>");
    expect(hex).toContain("a = 2.50 cm · h = 6.00 cm");
    expect(hex.match(/<rect/g)?.length).toBe(6);
    expect(hex.match(/<polygon/g)?.length).toBe(2);
    // 5 vertical lateral fold lines + 2 horizontal cap fold lines
    expect(hex.match(/<line/g)?.length).toBe(7);
  });

  it("renders dynamically centered octa and tetra nets with dashed fold guides", () => {
    const octa = renderToStaticMarkup(
      <NetSvg shape="octa" dims={{ a: 4 }} spacing={1} />,
    );
    expect(octa).toContain(">Octahedron net</title>");
    expect(octa).toContain("a = 4.00 cm");
    expect(octa.match(/<polygon/g)?.length).toBe(8);
    // 5 strip fold guides + 2 cap fold guides
    expect(octa.match(/<line/g)?.length).toBe(7);

    const tetra = renderToStaticMarkup(
      <NetSvg shape="tetra" dims={{ a: 5 }} spacing={0} />,
    );
    expect(tetra).toContain(">Tetrahedron net</title>");
    expect(tetra).toContain("a = 5.00 cm");
    expect(tetra.match(/<polygon/g)?.length).toBe(4);
    expect(tetra.match(/<line/g)?.length).toBe(3);
  });

  it("renders consistent accessibility bindings, fold-line counts, and footers across all nine SVG shapes", () => {
    const cases = [
      {
        shape: "cube" as const,
        dims: { a: 4 },
        title: "Cube net",
        foldLines: 5,
        totalLines: 5,
        footer: "a = 4.00 cm",
      },
      {
        shape: "cylinder" as const,
        dims: { r: 2, h: 5 },
        title: "Cylinder net",
        foldLines: 2,
        totalLines: 3, // 2 dashed fold lines + 1 radius guide
        footer: null,
      },
      {
        shape: "cone" as const,
        dims: { r: 2, h: 5 },
        title: "Cone net",
        foldLines: 1,
        totalLines: 1,
        footer: "r = 2.00 cm · ℓ = 5.39 cm · 134°",
      },
      {
        shape: "pyramid" as const,
        dims: { a: 4, h: 3 },
        title: "Pyramid net",
        foldLines: 4,
        totalLines: 4,
        footer: "a = 4.00 cm · ℓ = 3.61 cm",
      },
      {
        shape: "prism" as const,
        dims: { w: 5, h: 3, d: 2 },
        title: "Rectangular prism net",
        foldLines: 5,
        totalLines: 5,
        footer: "w = 5.00 · h = 3.00 · d = 2.00 cm",
      },
      {
        shape: "tetra" as const,
        dims: { a: 4 },
        title: "Tetrahedron net",
        foldLines: 3,
        totalLines: 3,
        footer: "a = 4.00 cm",
      },
      {
        shape: "octa" as const,
        dims: { a: 4 },
        title: "Octahedron net",
        foldLines: 7,
        totalLines: 7,
        footer: "a = 4.00 cm",
      },
      {
        shape: "triPrism" as const,
        dims: { a: 3, h: 6 },
        title: "Triangular prism net",
        foldLines: 4,
        totalLines: 4,
        footer: "a = 3.00 cm · h = 6.00 cm",
      },
      {
        shape: "hexPrism" as const,
        dims: { a: 2, h: 5 },
        title: "Hexagonal prism net",
        foldLines: 7,
        totalLines: 7,
        footer: "a = 2.00 cm · h = 5.00 cm",
      },
    ];

    for (const c of cases) {
      const markup = renderToStaticMarkup(
        <NetSvg shape={c.shape} dims={c.dims} spacing={0.5} />,
      );

      const labelledBy = markup.match(/aria-labelledby="([^"]+)"/)?.[1];
      const describedBy = markup.match(/aria-describedby="([^"]+)"/)?.[1];
      expect(labelledBy, `${c.shape} aria-labelledby`).toBeTruthy();
      expect(describedBy, `${c.shape} aria-describedby`).toBeTruthy();
      expect(markup).toContain(`<title id="${labelledBy}">${c.title}</title>`);
      expect(markup).toContain(`<desc id="${describedBy}">`);

      const lines = markup.match(/<line[^>]+>/g) ?? [];
      expect(lines.length, `${c.shape} total <line> count`).toBe(c.totalLines);
      const foldLines = lines.filter((tag) =>
        tag.includes('stroke-dasharray="3 2.5"'),
      );
      expect(foldLines.length, `${c.shape} fold-line count`).toBe(c.foldLines);

      const mutedFooter = markup.match(
        /<text[^>]*fill="var\(--color-muted\)"[^>]*>([^<]+)<\/text>/,
      );
      if (c.footer === null) {
        expect(mutedFooter, `${c.shape} should omit muted footer`).toBeNull();
        expect(markup).toContain("2πr = 12.57 cm");
      } else {
        expect(mutedFooter?.[1], `${c.shape} muted footer`).toBe(c.footer);
      }
    }
  });
});
