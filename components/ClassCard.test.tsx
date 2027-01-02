// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ClassCard from "./ClassCard";
import type { JoinState } from "../lib/classroom/client";

const clientMocks = vi.hoisted(() => ({
  clearJoinState: vi.fn(),
  getStudentId: vi.fn(() => "stu-1"),
  joinClass: vi.fn(),
  loadJoinState: vi.fn<() => JoinState | null>(() => null),
  saveJoinState: vi.fn(),
}));

vi.mock("../lib/classroom/client", () => clientMocks);

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeEach(() => {
  clientMocks.clearJoinState.mockReset();
  clientMocks.getStudentId.mockClear();
  clientMocks.joinClass.mockReset();
  clientMocks.loadJoinState.mockReset();
  clientMocks.loadJoinState.mockReturnValue(null);
  clientMocks.saveJoinState.mockReset();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
});

function setNativeValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!;
  const tracker = (
    input as unknown as { _valueTracker?: { setValue(v: string): void } }
  )._valueTracker;
  act(() => {
    setter.call(input, value);
    tracker?.setValue("");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function mountHarness(initialState: JoinState | null) {
  let triggerDisconnect!: (msg: string) => void;
  function Harness() {
    const [state, setState] = useState<JoinState | null>(initialState);
    const [externalError, setExternalError] = useState<string | null>(null);
    triggerDisconnect = (msg: string) => {
      setState(null);
      setExternalError(msg);
    };
    return (
      <>
        <button id="outside-btn" type="button">
          Outside control
        </button>
        <ClassCard
          classState={state}
          externalError={externalError}
          onClearExternalError={() => setExternalError(null)}
          onJoined={(next) => {
            setExternalError(null);
            setState(next);
          }}
          onLeft={() => setState(null)}
        />
      </>
    );
  }

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(<Harness />);
  });
  return { dom: container, triggerDisconnect };
}

function expandJoinForm(dom: HTMLElement): void {
  const disclosure = dom.querySelector(
    'button.class-card__disclosure[aria-expanded="false"]',
  ) as HTMLButtonElement | null;
  if (!disclosure) return;
  act(() => {
    disclosure.click();
  });
}

describe("ClassCard focus transitions", () => {
  it("starts collapsed into a single-row disclosure button and focuses Class code on expand", () => {
    const { dom } = mountHarness(null);
    const disclosure = dom.querySelector(
      "button.class-card__disclosure",
    ) as HTMLButtonElement;
    expect(disclosure).not.toBeNull();
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    expect(dom.querySelector("form")).toBeNull();

    disclosure.focus();
    act(() => {
      disclosure.click();
    });

    const codeInput = dom.querySelector(
      'input[aria-label="Class code"]',
    ) as HTMLInputElement;
    expect(codeInput).not.toBeNull();
    expect(document.activeElement).toBe(codeInput);

    const hideBtn = dom.querySelector(
      "button.class-card__collapse",
    ) as HTMLButtonElement;
    expect(hideBtn).not.toBeNull();
    expect(hideBtn.getAttribute("aria-expanded")).toBe("true");
    act(() => {
      hideBtn.click();
    });

    const restoredDisclosure = dom.querySelector(
      "button.class-card__disclosure",
    ) as HTMLButtonElement;
    expect(restoredDisclosure).not.toBeNull();
    expect(document.activeElement).toBe(restoredDisclosure);
  });

  it("moves focus to the Leave button after user-initiated Join and back to Class code after Leave", async () => {
    clientMocks.joinClass.mockResolvedValue({
      studentId: "stu-1",
      name: "Ada",
      lesson: null,
    });

    const { dom } = mountHarness(null);
    expandJoinForm(dom);
    const codeInput = dom.querySelector(
      'input[aria-label="Class code"]',
    ) as HTMLInputElement;
    const nameInput = dom.querySelector(
      'input[aria-label="Your name"]',
    ) as HTMLInputElement;
    const joinBtn = [...dom.querySelectorAll("button")].find(
      (b) => b.textContent === "Join",
    ) as HTMLButtonElement;

    setNativeValue(codeInput, "ABCDE");
    setNativeValue(nameInput, "Ada");
    joinBtn.focus();

    await act(async () => {
      joinBtn.click();
      await Promise.resolve();
    });

    const leaveBtn = [...dom.querySelectorAll("button")].find(
      (b) => b.textContent === "Leave",
    ) as HTMLButtonElement;
    expect(leaveBtn).toBeDefined();
    expect(document.activeElement).toBe(leaveBtn);

    act(() => {
      leaveBtn.click();
    });

    const restoredCodeInput = dom.querySelector(
      'input[aria-label="Class code"]',
    ) as HTMLInputElement;
    expect(restoredCodeInput).not.toBeNull();
    expect(document.activeElement).toBe(restoredCodeInput);
  });

  it("skips focus move on background disconnect when focus is outside ClassCard", () => {
    const saved: JoinState = {
      code: "ABCDE",
      studentId: "stu-1",
      name: "Ada",
      lessonId: "",
    };

    const { dom, triggerDisconnect } = mountHarness(saved);
    const outsideBtn = dom.querySelector("#outside-btn") as HTMLButtonElement;
    outsideBtn.focus();
    expect(document.activeElement).toBe(outsideBtn);

    act(() => {
      triggerDisconnect("class ended — ask your teacher for a new code");
    });

    expect(dom.querySelector('input[aria-label="Class code"]')).not.toBeNull();
    expect(dom.querySelector('[role="alert"]')?.textContent).toContain(
      "class ended",
    );
    expect(document.activeElement).toBe(outsideBtn);
  });

  it("moves focus to Class code on background disconnect when focus is inside ClassCard", () => {
    const saved: JoinState = {
      code: "ABCDE",
      studentId: "stu-1",
      name: "Ada",
      lessonId: "",
    };

    const { dom, triggerDisconnect } = mountHarness(saved);
    const leaveBtn = [...dom.querySelectorAll("button")].find(
      (b) => b.textContent === "Leave",
    ) as HTMLButtonElement;
    leaveBtn.focus();
    expect(document.activeElement).toBe(leaveBtn);

    act(() => {
      triggerDisconnect("class ended — ask your teacher for a new code");
    });

    const codeInput = dom.querySelector(
      'input[aria-label="Class code"]',
    ) as HTMLInputElement;
    expect(codeInput).not.toBeNull();
    expect(document.activeElement).toBe(codeInput);
  });

  it("keeps focus on Join with aria-busy and aria-disabled during a failing join request", async () => {
    let rejectJoin!: (err: Error) => void;
    clientMocks.joinClass.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectJoin = reject;
      }),
    );

    const { dom } = mountHarness(null);
    expandJoinForm(dom);
    const codeInput = dom.querySelector(
      'input[aria-label="Class code"]',
    ) as HTMLInputElement;
    const nameInput = dom.querySelector(
      'input[aria-label="Your name"]',
    ) as HTMLInputElement;
    const joinBtn = [...dom.querySelectorAll("button")].find(
      (b) => b.textContent === "Join",
    ) as HTMLButtonElement;

    setNativeValue(codeInput, "ABCDE");
    setNativeValue(nameInput, "Ada");
    joinBtn.focus();
    expect(document.activeElement).toBe(joinBtn);

    act(() => {
      joinBtn.click();
    });

    // While in flight: native disabled is omitted so keyboard focus stays on Join.
    expect(joinBtn.disabled).toBe(false);
    expect(joinBtn.getAttribute("aria-disabled")).toBe("true");
    expect(joinBtn.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(joinBtn);

    // Duplicate clicks while loading are suppressed.
    act(() => {
      joinBtn.click();
    });
    expect(clientMocks.joinClass).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectJoin(new Error("class not found"));
      await Promise.resolve();
    });

    expect(dom.querySelector('[role="alert"]')?.textContent).toBe(
      "class not found",
    );
    expect(joinBtn.getAttribute("aria-disabled")).toBeNull();
    expect(joinBtn.getAttribute("aria-busy")).toBeNull();
    expect(document.activeElement).toBe(joinBtn);
  });
});

describe("ClassCard accessibility", () => {
  it("renders a collapsed disclosure button when classState is null and initialCode is empty", () => {
    const html = renderToStaticMarkup(
      <ClassCard classState={null} onJoined={() => {}} onLeft={() => {}} />,
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Join a class");
    expect(html).not.toContain("<form");
  });

  it("renders a semantic form with visible labels, 5-character hint, and autoComplete=name when expanded", () => {
    const html = renderToStaticMarkup(
      <ClassCard
        classState={null}
        initialCode="ABCDE"
        onJoined={() => {}}
        onLeft={() => {}}
      />,
    );

    expect(html).toContain("<form");
    expect(html).toContain('type="submit"');
    expect(html).toContain(">Class code</label>");
    expect(html).toContain("5-character code from your teacher");
    expect(html).toContain(">Your name</label>");
    expect(html).toMatch(/autocomplete="name"/i);
  });

  it("links join errors to inputs with aria-invalid and aria-describedby", async () => {
    clientMocks.joinClass.mockRejectedValueOnce(new Error("class not found"));

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ClassCard classState={null} onJoined={() => {}} onLeft={() => {}} />,
      );
    });
    expandJoinForm(container);

    const codeInput = container.querySelector(
      'input[aria-label="Class code"]',
    ) as HTMLInputElement;
    const nameInput = container.querySelector(
      'input[aria-label="Your name"]',
    ) as HTMLInputElement;
    const form = container.querySelector("form") as HTMLFormElement;

    setNativeValue(codeInput, "ABCDE");
    setNativeValue(nameInput, "Ada");

    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("class not found");
    expect(alert?.id).toBeTruthy();

    expect(codeInput.getAttribute("aria-invalid")).toBe("true");
    expect(codeInput.getAttribute("aria-describedby")).toContain(alert!.id);
    expect(nameInput.getAttribute("aria-invalid")).toBe("true");
    expect(nameInput.getAttribute("aria-describedby")).toBe(alert!.id);
  });

  it("prefills initialCode and focuses Your name when autoFocusName is true", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ClassCard
          classState={null}
          initialCode="k7m4p"
          autoFocusName
          onJoined={() => {}}
          onLeft={() => {}}
        />,
      );
    });

    const codeInput = container.querySelector(
      'input[aria-label="Class code"]',
    ) as HTMLInputElement;
    const nameInput = container.querySelector(
      'input[aria-label="Your name"]',
    ) as HTMLInputElement;

    expect(codeInput.value).toBe("K7M4P");
    expect(document.activeElement).toBe(nameInput);

    // Clearing the prefilled code must stick, so a wrong link can be corrected.
    setNativeValue(codeInput, "");
    expect(codeInput.value).toBe("");
  });

  it("shows specific inline validation errors on submit with a short code or blank name", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ClassCard classState={null} onJoined={() => {}} onLeft={() => {}} />,
      );
    });
    expandJoinForm(container);

    const codeInput = container.querySelector(
      'input[aria-label="Class code"]',
    ) as HTMLInputElement;
    const nameInput = container.querySelector(
      'input[aria-label="Your name"]',
    ) as HTMLInputElement;
    const joinBtn = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Join",
    ) as HTMLButtonElement;

    expect(joinBtn.disabled).toBe(false);

    // Short code with name entered.
    setNativeValue(codeInput, "K7M");
    setNativeValue(nameInput, "Maya");
    act(() => {
      joinBtn.click();
    });
    expect(clientMocks.joinClass).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "5 characters (3/5)",
    );
    expect(document.activeElement).toBe(codeInput);

    // Full code with blank name.
    setNativeValue(codeInput, "K7M4P");
    setNativeValue(nameInput, "   ");
    act(() => {
      joinBtn.click();
    });
    expect(clientMocks.joinClass).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Enter your name",
    );
    expect(document.activeElement).toBe(nameInput);
  });
});
