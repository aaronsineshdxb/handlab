// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LiveAnnouncerProvider } from "../../components/LiveAnnouncer";
import TeacherPage from "./page";

function parseMarkup(markup: string): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = markup;
  return container;
}

describe("TeacherPage landmark structure", () => {
  it("renders header.teacher-head outside main#main-content.teacher-main as a sibling inside .teacher-root", () => {
    const container = parseMarkup(
      renderToStaticMarkup(
        <LiveAnnouncerProvider>
          <TeacherPage />
        </LiveAnnouncerProvider>,
      ),
    );

    const root = container.querySelector(".teacher-root");
    const header = container.querySelector("header.teacher-head");
    const main = container.querySelector("main#main-content.teacher-main");

    expect(root).not.toBeNull();
    expect(header).not.toBeNull();
    expect(main).not.toBeNull();
    expect(main?.getAttribute("tabindex")).toBe("-1");
    expect(main?.querySelector("header")).toBeNull();
    expect(header?.closest("main")).toBeNull();
    expect(Array.from(root?.children ?? [])).toEqual([header, main]);
  });
});
