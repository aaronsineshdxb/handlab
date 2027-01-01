import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Wordmark from "./Wordmark";

describe("Wordmark", () => {
  it("renders lowercase handlab in an h1 by default", () => {
    const markup = renderToStaticMarkup(<Wordmark />);
    expect(markup).toBe('<h1 class="hl-wordmark">handlab</h1>');
  });

  it("renders an optional muted route suffix", () => {
    const markup = renderToStaticMarkup(<Wordmark suffix="· teacher" />);
    expect(markup).toBe(
      '<h1 class="hl-wordmark">handlab <span class="hl-wordmark__suffix">· teacher</span></h1>',
    );
  });

  it("supports rendering as a paragraph tag and merging className", () => {
    const markup = renderToStaticMarkup(
      <Wordmark as="p" suffix="· vr" className="custom-wordmark" />,
    );
    expect(markup).toBe(
      '<p class="hl-wordmark custom-wordmark">handlab <span class="hl-wordmark__suffix">· vr</span></p>',
    );
  });
});
