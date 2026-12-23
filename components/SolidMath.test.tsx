import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SolidMath from "./SolidMath";

describe("SolidMath accessibility", () => {
  it("groups mesh/material and cross-section slice chips with aria-labelledby", () => {
    const html = renderToStaticMarkup(
      <SolidMath
        shape="cube"
        dims={{ a: 1 }}
        onReset={() => {}}
        studio
        is2D={false}
        studioState={{
          wireframe: false,
          matMode: "standard",
          detail: 1,
          clipAxis: null,
          clipPos: 0,
        }}
        onWireframe={() => {}}
        onMatMode={() => {}}
        onDetail={() => {}}
        onClipAxis={() => {}}
        onClipPos={() => {}}
      />,
    );

    expect(html).toContain('<h3 id="solid-math-mesh-heading" class="solid-math__h">Mesh &amp; material</h3>');
    expect(html).toContain('<div class="sc-chips" role="group" aria-labelledby="solid-math-mesh-heading">');
    expect(html).toContain('<h3 id="solid-math-slice-heading" class="solid-math__h">Cross-section slice</h3>');
    expect(html).toContain('<div class="sc-chips" role="group" aria-labelledby="solid-math-slice-heading">');
  });
});
