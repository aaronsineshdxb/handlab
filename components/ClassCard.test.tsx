// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ClassCard from "./ClassCard";

vi.mock("../lib/classroom/client", () => ({
  clearJoinState: vi.fn(),
  getStudentId: vi.fn(() => "stu-1"),
  joinClass: vi.fn(),
  loadJoinState: vi.fn(() => null),
  saveJoinState: vi.fn(),
}));

import { joinClass } from "../lib/classroom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

function setInputValue(input: HTMLInputElement, value: string) {
  const setNativeValue = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!;
  const tracker = (
    input as unknown as { _valueTracker?: { setValue(v: string): void } }
  )._valueTracker;
  act(() => {
    setNativeValue.call(input, value);
    tracker?.setValue("");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
});

describe("ClassCard accessibility", () => {
  it("renders a semantic form with visible labels, 5-character hint, and autoComplete=name", () => {
    const html = renderToStaticMarkup(
      <ClassCard classState={null} onJoined={() => {}} onLeft={() => {}} />,
    );

    expect(html).toContain("<form");
    expect(html).toContain('type="submit"');
    expect(html).toContain(">Class code</label>");
    expect(html).toContain("5-character code from your teacher");
    expect(html).toContain(">Your name</label>");
    expect(html).toMatch(/autocomplete="name"/i);
  });

  it("links join errors to inputs with aria-invalid and aria-describedby", async () => {
    vi.mocked(joinClass).mockRejectedValueOnce(new Error("class not found"));

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ClassCard classState={null} onJoined={() => {}} onLeft={() => {}} />,
      );
    });

    const codeInput = container.querySelector('input[aria-label="Class code"]') as HTMLInputElement;
    const nameInput = container.querySelector('input[aria-label="Your name"]') as HTMLInputElement;
    const form = container.querySelector("form") as HTMLFormElement;

    setInputValue(codeInput, "ABCDE");
    setInputValue(nameInput, "Ada");

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("class not found");
    expect(alert?.id).toBeTruthy();

    expect(codeInput.getAttribute("aria-invalid")).toBe("true");
    expect(codeInput.getAttribute("aria-describedby")).toContain(alert!.id);
    expect(nameInput.getAttribute("aria-invalid")).toBe("true");
    expect(nameInput.getAttribute("aria-describedby")).toBe(alert!.id);
  });
});
