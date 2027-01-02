// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveAnnouncerProvider } from "../../components/LiveAnnouncer";
import type { ClassStateFetchResult } from "../../lib/classroom/client";
import type { ClassState } from "../../lib/classroom/types";
import TeacherPage from "./page";
// Warm lazy modules so initial render assertions resolve within flushMicrotasks().
import "../../components/bits/StatusBanner";
import "./LiveClassDesk";
import "./teacherActions";

const clientMocks = vi.hoisted(() => ({
  closeClass: vi.fn(),
  fetchClassState:
    vi.fn<
      (
        code: string,
        token: string,
        etag?: string | null,
      ) => Promise<ClassStateFetchResult>
    >(),
  hostClass: vi.fn(),
  updateClassLesson: vi.fn(),
}));

vi.mock("../../lib/classroom/client", () => clientMocks);

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const HOSTING_KEY = "handlab.teacher.v1";

const sampleState: ClassState = {
  code: "4G4XD",
  closed: false,
  createdAt: 1700000000000,
  lesson: { id: "shapes-101", title: "Shapes 101" },
  students: [
    {
      id: "stu00000001",
      name: "Maya Chen",
      joinedAt: 1700000000000,
      updatedAt: 1700000000000,
      progress: {
        "shapes-101": {
          lessonId: "shapes-101",
          stepIdx: 2,
          done: false,
          score: 0.88,
          updatedAt: 1700000000000,
          hintsUsed: 1,
        },
      },
    },
  ],
};

let container: HTMLElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clientMocks.closeClass.mockReset();
  clientMocks.fetchClassState.mockReset();
  clientMocks.hostClass.mockReset();
  clientMocks.updateClassLesson.mockReset();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
});

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("TeacherPage roster keyboard scroll region accessibility", () => {
  it("exposes .teacher-table-wrap as a focusable Student roster region while preserving semantic table markup", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "4G4XD", token: "tok-123" }),
    );
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: sampleState,
      etag: '"etag-1"',
    });

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });

    const wrap = container.querySelector<HTMLDivElement>(".teacher-table-wrap");
    expect(wrap).not.toBeNull();
    expect(wrap?.getAttribute("tabindex")).toBe("0");
    expect(wrap?.tabIndex).toBe(0);
    expect(wrap?.getAttribute("role")).toBe("region");
    expect(wrap?.getAttribute("aria-label")).toBe("Student roster");

    const table = wrap?.querySelector("table.teacher-table");
    expect(table).not.toBeNull();
    expect(table?.querySelector("caption.sr-only")?.textContent).toBe(
      "Student progress roster",
    );

    const colHeaders = Array.from(
      table?.querySelectorAll('thead th[scope="col"]') ?? [],
    ).map((th) => th.textContent);
    expect(colHeaders).toEqual([
      "Student",
      "Step",
      "Score",
      "Hints",
      "Last seen",
    ]);

    const rowHeader = table?.querySelector('tbody th[scope="row"]');
    expect(rowHeader?.textContent).toBe("Maya Chen");
  });

  it("defines a visible :focus-visible outline rule on .teacher-table-wrap for keyboard and forced-colors users", () => {
    const css = readFileSync(resolve(__dirname, "teacher.css"), "utf8");
    expect(css).toMatch(
      /\.teacher-table-wrap:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--color-focus\)/,
    );
    expect(css).toMatch(
      /\.teacher-table-wrap:focus-visible\s*\{[^}]*outline-offset:\s*2px/,
    );
  });
});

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

function findButton(dom: HTMLElement, label: string): HTMLButtonElement {
  const btn = [...dom.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === label,
  );
  if (!btn) throw new Error(`Button "${label}" not found`);
  return btn;
}

const validImportedLesson = {
  id: "custom-imported-lesson",
  title: "Custom Imported Lesson",
  level: "intro",
  objectives: ["Build a cube"],
  steps: [
    {
      id: "step-1",
      title: "Place a cube",
      prompt: "Place one cube in the workspace.",
      level: "intro",
      checks: [],
    },
  ],
};

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for condition");
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
}

async function importLessonFile(dom: HTMLElement): Promise<void> {
  const fileInput = dom.querySelector<HTMLInputElement>('input[type="file"]');
  if (!fileInput) throw new Error("File input not found");
  const json = JSON.stringify(validImportedLesson);
  const file = new File([json], "custom.json", { type: "application/json" });
  if (typeof file.text !== "function") {
    Object.defineProperty(file, "text", {
      value: async () => json,
    });
  }
  Object.defineProperty(fileInput, "files", {
    configurable: true,
    value: [file],
  });
  await act(async () => {
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    await flushMicrotasks();
  });
  await waitForCondition(() =>
    [...dom.querySelectorAll("button")].some(
      (b) => b.textContent?.trim() === "Use built-in",
    ),
  );
}

async function mountTeacherPage(): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <LiveAnnouncerProvider>
        <TeacherPage />
      </LiveAnnouncerProvider>,
    );
    await flushMicrotasks();
  });
  return container;
}

describe("TeacherPage lifecycle focus transitions", () => {
  it("defines a :focus-visible outline rule on .teacher-card without a bare :focus rule", () => {
    const css = readFileSync(resolve(__dirname, "teacher.css"), "utf8");
    expect(css).toMatch(
      /\.teacher-card:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--color-focus\)/,
    );
    expect(css).toMatch(
      /\.teacher-card:focus-visible\s*\{[^}]*outline-offset:\s*2px/,
    );
    expect(css).not.toMatch(/\.teacher-card:focus\s*\{/);
  });

  it("moves focus across Use built-in, Host a class, Close class, and Start a new class", async () => {
    clientMocks.hostClass.mockResolvedValue({ code: "4G4XD", token: "tok-1" });
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: sampleState,
      etag: '"etag-1"',
    });
    clientMocks.closeClass.mockResolvedValue(undefined);

    const dom = await mountTeacherPage();

    // 1. Import a lesson JSON, then click Use built-in -> focus lands on re-enabled select
    await importLessonFile(dom);
    const selectBefore = dom.querySelector<HTMLSelectElement>(
      'select[aria-label="Lesson to assign"]',
    )!;
    expect(selectBefore.disabled).toBe(true);

    const useBuiltInBtn = findButton(dom, "Use built-in");
    useBuiltInBtn.focus();
    expect(document.activeElement).toBe(useBuiltInBtn);

    act(() => {
      useBuiltInBtn.click();
    });

    expect(selectBefore.disabled).toBe(false);
    expect(document.activeElement).toBe(selectBefore);

    // 2. Host a class -> focus lands on Live class section (tabIndex=-1)
    const passcodeInput = dom.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!;
    setNativeValue(passcodeInput, "secret-passcode");
    const hostBtn = findButton(dom, "Host a class");
    hostBtn.focus();

    await act(async () => {
      hostBtn.click();
      await flushMicrotasks();
    });
    await waitForCondition(
      () => dom.querySelector('section[aria-label="Live class"]') !== null,
    );

    const liveSection = dom.querySelector<HTMLElement>(
      'section[aria-label="Live class"]',
    );
    expect(liveSection).not.toBeNull();
    expect(liveSection?.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(liveSection);

    // 3. Close class -> confirm close -> focus moves to Start a new class button
    const closeBtn = findButton(dom, "Close class");
    closeBtn.focus();
    expect(document.activeElement).toBe(closeBtn);

    act(() => {
      closeBtn.click();
    });

    const confirmCloseBtn = findButton(dom, "Confirm close");
    confirmCloseBtn.focus();

    await act(async () => {
      confirmCloseBtn.click();
      await flushMicrotasks();
    });

    const startNewClassBtn = findButton(dom, "Start a new class");
    expect(document.activeElement).toBe(startNewClassBtn);

    // 4. Start a new class -> focus returns to lesson select
    act(() => {
      startNewClassBtn.click();
    });

    const restoredSelect = dom.querySelector<HTMLSelectElement>(
      'select[aria-label="Lesson to assign"]',
    );
    expect(restoredSelect).not.toBeNull();
    expect(restoredSelect?.disabled).toBe(false);
    expect(document.activeElement).toBe(restoredSelect);
  });

  it("moves focus to Upload lesson file when leaving class view while an imported lesson disables the select", async () => {
    clientMocks.hostClass.mockResolvedValue({ code: "4G4XD", token: "tok-1" });
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: sampleState,
      etag: '"etag-1"',
    });

    const dom = await mountTeacherPage();
    await importLessonFile(dom);

    const passcodeInput = dom.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!;
    setNativeValue(passcodeInput, "secret-passcode");
    const hostBtn = findButton(dom, "Host a class");

    await act(async () => {
      hostBtn.click();
      await flushMicrotasks();
      await flushMicrotasks();
    });

    const unbindBtn = findButton(dom, "Leave this class view");
    unbindBtn.focus();
    act(() => {
      unbindBtn.click();
    });
    const confirmUnbindBtn = findButton(dom, "Confirm unbind");
    confirmUnbindBtn.focus();
    act(() => {
      confirmUnbindBtn.click();
    });

    const selectAfter = dom.querySelector<HTMLSelectElement>(
      'select[aria-label="Lesson to assign"]',
    )!;
    const importBtn = findButton(dom, "Upload lesson file");
    expect(selectAfter.disabled).toBe(true);
    expect(document.activeElement).toBe(importBtn);
  });

  it("moves focus to Start a new class on background poll close only when Close class is focused", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "4G4XD", token: "tok-123" }),
    );
    let resolvePoll!: (res: ClassStateFetchResult) => void;
    clientMocks.fetchClassState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePoll = resolve;
        }),
    );

    const dom = await mountTeacherPage();

    // Initial rehydration must not steal focus onto the Live class section
    const liveSection = dom.querySelector<HTMLElement>(
      'section[aria-label="Live class"]',
    );
    expect(document.activeElement).not.toBe(liveSection);

    const closeBtn = findButton(dom, "Close class");
    closeBtn.focus();
    expect(document.activeElement).toBe(closeBtn);

    await act(async () => {
      resolvePoll({
        modified: true,
        state: { ...sampleState, closed: true },
        etag: '"etag-closed"',
      });
      await flushMicrotasks();
    });

    const startNewClassBtn = findButton(dom, "Start a new class");
    expect(document.activeElement).toBe(startNewClassBtn);
  });

  it("does not steal focus on background poll close when focus is on another control", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "4G4XD", token: "tok-123" }),
    );
    let resolvePoll!: (res: ClassStateFetchResult) => void;
    clientMocks.fetchClassState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePoll = resolve;
        }),
    );

    const dom = await mountTeacherPage();
    const backLink = dom.querySelector<HTMLAnchorElement>("a.teacher-back")!;
    backLink.focus();
    expect(document.activeElement).toBe(backLink);

    await act(async () => {
      resolvePoll({
        modified: true,
        state: { ...sampleState, closed: true },
        etag: '"etag-closed"',
      });
      await flushMicrotasks();
    });

    expect(findButton(dom, "Start a new class")).toBeDefined();
    expect(document.activeElement).toBe(backLink);
  });

  it("preserves focus and shows an alert when hostClass or closeClass fails", async () => {
    clientMocks.hostClass.mockRejectedValueOnce(new Error("bad passcode"));
    const dom = await mountTeacherPage();

    const passcodeInput = dom.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!;
    setNativeValue(passcodeInput, "wrong");
    const hostBtn = findButton(dom, "Host a class");
    hostBtn.focus();

    await act(async () => {
      hostBtn.click();
      await flushMicrotasks();
    });
    await waitForCondition(
      () => dom.querySelector('[role="alert"]')?.textContent === "bad passcode",
    );
    expect(dom.querySelector('section[aria-label="Live class"]')).toBeNull();
    expect(document.activeElement).toBe(hostBtn);

    // Now succeed hosting, then fail closeClass
    clientMocks.hostClass.mockResolvedValueOnce({
      code: "4G4XD",
      token: "tok-2",
    });
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: sampleState,
      etag: '"etag-2"',
    });
    clientMocks.closeClass.mockRejectedValueOnce(new Error("network down"));

    await act(async () => {
      hostBtn.click();
      await flushMicrotasks();
      await flushMicrotasks();
    });

    const closeBtn = findButton(dom, "Close class");
    closeBtn.focus();

    act(() => {
      closeBtn.click();
    });

    const confirmCloseBtn = findButton(dom, "Confirm close");
    confirmCloseBtn.focus();

    await act(async () => {
      confirmCloseBtn.click();
      await flushMicrotasks();
    });

    expect(dom.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't reach the classroom server.",
    );
    expect(document.activeElement).toBe(confirmCloseBtn);
  });

  it("keeps focus on Switch lesson during and after in-flight requests", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "4G4XD", token: "tok-123" }),
    );
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: sampleState,
      etag: '"etag-1"',
    });
    let resolveSwitch!: (res: {
      lesson: { id: string; title: string } | null;
    }) => void;
    clientMocks.updateClassLesson.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSwitch = resolve;
        }),
    );

    const dom = await mountTeacherPage();
    const switchBtn = findButton(dom, "Switch lesson");
    switchBtn.focus();
    expect(document.activeElement).toBe(switchBtn);

    await act(async () => {
      switchBtn.click();
      await flushMicrotasks();
    });

    expect(switchBtn.disabled).toBe(false);
    expect(switchBtn.getAttribute("aria-disabled")).toBe("true");
    expect(switchBtn.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(switchBtn);

    await act(async () => {
      resolveSwitch({ lesson: { id: "shapes-101", title: "Shapes 101" } });
      await flushMicrotasks();
    });

    expect(switchBtn.getAttribute("aria-disabled")).toBeNull();
    expect(switchBtn.getAttribute("aria-busy")).toBeNull();
    expect(document.activeElement).toBe(switchBtn);
  });

  it("renders .teacher-confirm adjacent in DOM order, moves focus in, and returns focus on Escape or Cancel", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "4G4XD", token: "tok-123" }),
    );
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: sampleState,
      etag: '"etag-1"',
    });

    const dom = await mountTeacherPage();
    const closeBtn = findButton(dom, "Close class");
    const unbindBtn = findButton(dom, "Leave this class view");

    // Open Close class confirmation
    closeBtn.focus();
    act(() => {
      closeBtn.click();
    });

    const closeConfirm = dom.querySelector<HTMLDivElement>(
      '.teacher-confirm[aria-label="Confirm close class"]',
    )!;
    expect(closeConfirm).not.toBeNull();
    expect(closeBtn.nextElementSibling).toBe(closeConfirm);
    expect(closeConfirm.nextElementSibling).toBe(unbindBtn);
    expect(document.activeElement).toBe(closeConfirm);

    // Dismiss via Escape -> focus returns to Close class
    act(() => {
      closeConfirm.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(dom.querySelector(".teacher-confirm")).toBeNull();
    expect(document.activeElement).toBe(closeBtn);

    // Reopen Close class confirmation and dismiss via Cancel -> focus returns to Close class
    act(() => {
      closeBtn.click();
    });
    const closeCancelBtn = findButton(dom, "Cancel");
    closeCancelBtn.focus();
    act(() => {
      closeCancelBtn.click();
    });
    expect(dom.querySelector(".teacher-confirm")).toBeNull();
    expect(document.activeElement).toBe(closeBtn);

    // Open Unbind confirmation -> renders immediately after Unbind this desk
    unbindBtn.focus();
    act(() => {
      unbindBtn.click();
    });
    const unbindConfirm = dom.querySelector<HTMLDivElement>(
      '.teacher-confirm[aria-label="Confirm unbind desk"]',
    )!;
    expect(unbindConfirm).not.toBeNull();
    expect(unbindBtn.nextElementSibling).toBe(unbindConfirm);
    expect(document.activeElement).toBe(unbindConfirm);

    // Dismiss via Escape -> focus returns to Unbind this desk
    act(() => {
      unbindConfirm.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(dom.querySelector(".teacher-confirm")).toBeNull();
    expect(document.activeElement).toBe(unbindBtn);
  });

  it("keeps focus on Confirm close during in-flight closeClass and moves to Start a new class on resolve", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "4G4XD", token: "tok-123" }),
    );
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: sampleState,
      etag: '"etag-1"',
    });
    let resolveClose!: () => void;
    clientMocks.closeClass.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveClose = resolve;
        }),
    );

    const dom = await mountTeacherPage();
    const closeBtn = findButton(dom, "Close class");
    act(() => {
      closeBtn.click();
    });

    const confirmCloseBtn = findButton(dom, "Confirm close");
    confirmCloseBtn.focus();
    expect(document.activeElement).toBe(confirmCloseBtn);

    await act(async () => {
      confirmCloseBtn.click();
      await flushMicrotasks();
    });

    expect(confirmCloseBtn.disabled).toBe(false);
    expect(confirmCloseBtn.getAttribute("aria-disabled")).toBe("true");
    expect(confirmCloseBtn.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(confirmCloseBtn);

    await act(async () => {
      resolveClose();
      await flushMicrotasks();
    });

    const startNewClassBtn = findButton(dom, "Start a new class");
    expect(document.activeElement).toBe(startNewClassBtn);
  });
});

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  );
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("TeacherPage host passcode FormField accessibility", () => {
  async function renderTeacherPage(): Promise<HTMLElement> {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <LiveAnnouncerProvider>
          <TeacherPage />
        </LiveAnnouncerProvider>,
      );
      await flushMicrotasks();
    });

    return container;
  }

  it("wires <label htmlFor>, aria-required, and persistent hint via aria-describedby without placeholder instructions", async () => {
    const el = await renderTeacherPage();
    const form = el.querySelector<HTMLFormElement>("form.teacher-host-form");
    const input = el.querySelector<HTMLInputElement>("input.teacher-input");
    const label = el.querySelector<HTMLLabelElement>("label.form-field__label");
    const hint = el.querySelector<HTMLParagraphElement>("p.form-field__hint");

    expect(form?.noValidate).toBe(true);
    expect(input).not.toBeNull();
    expect(label).not.toBeNull();
    expect(hint).not.toBeNull();

    expect(label?.textContent).toBe("Host passcode");
    expect(label?.getAttribute("for")).toBe(input?.id);
    expect(input?.getAttribute("aria-required")).toBe("true");
    expect(input?.hasAttribute("aria-invalid")).toBe(false);
    expect(input?.hasAttribute("placeholder")).toBe(false);

    expect(hint?.textContent).toBe(
      "From the server terminal or HANDLAB_HOST_SECRET.",
    );
    expect(hint?.id).toBe(`${input?.id}-hint`);
    expect(input?.getAttribute("aria-describedby")).toBe(hint?.id);
    expect(el.querySelector(".form-field__error")).toBeNull();
  });

  it("links empty-passcode validation errors with aria-invalid and error-before-hint aria-describedby, and clears on typing", async () => {
    const el = await renderTeacherPage();
    const form = el.querySelector<HTMLFormElement>("form.teacher-host-form")!;
    const input = el.querySelector<HTMLInputElement>("input.teacher-input")!;
    const hint = el.querySelector<HTMLParagraphElement>("p.form-field__hint")!;

    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await flushMicrotasks();
    });

    const err = el.querySelector<HTMLParagraphElement>("p.form-field__error");
    expect(err).not.toBeNull();
    expect(err?.getAttribute("role")).toBe("alert");
    expect(err?.textContent).toBe(
      "Enter the host passcode from the server terminal or HANDLAB_HOST_SECRET.",
    );
    expect(err?.id).toBe(`${input.id}-error`);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(
      `${err?.id} ${hint.id}`,
    );
    expect(el.querySelector(".teacher-error")).toBeNull();

    await act(async () => {
      setNativeInputValue(input, "secret-1");
      await flushMicrotasks();
    });

    expect(el.querySelector("p.form-field__error")).toBeNull();
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(input.getAttribute("aria-describedby")).toBe(hint.id);
  });

  it("associates rejected hostClass errors with the passcode input", async () => {
    clientMocks.hostClass.mockRejectedValue(new Error("Invalid host passcode"));
    const el = await renderTeacherPage();
    const form = el.querySelector<HTMLFormElement>("form.teacher-host-form")!;
    const input = el.querySelector<HTMLInputElement>("input.teacher-input")!;
    const hint = el.querySelector<HTMLParagraphElement>("p.form-field__hint")!;

    await act(async () => {
      setNativeInputValue(input, "wrong-secret");
      await flushMicrotasks();
    });

    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await vi.waitFor(() => {
        expect(clientMocks.hostClass).toHaveBeenCalledTimes(1);
      });
      await flushMicrotasks();
    });

    const err = el.querySelector<HTMLParagraphElement>("p.form-field__error");
    expect(err).not.toBeNull();
    expect(err?.getAttribute("role")).toBe("alert");
    expect(err?.textContent).toBe("Invalid host passcode");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(
      `${err?.id} ${hint.id}`,
    );
    expect(el.querySelector(".teacher-error")).toBeNull();
  });

  it("keeps lesson JSON import errors separate from passcode aria-invalid", async () => {
    const el = await renderTeacherPage();
    const fileInput = el.querySelector<HTMLInputElement>('input[type="file"]')!;
    const passcodeInput = el.querySelector<HTMLInputElement>(
      "input.teacher-input",
    )!;
    const hint = el.querySelector<HTMLParagraphElement>("p.form-field__hint")!;

    const badFile = new File(["{not json"], "bad.json", {
      type: "application/json",
    });
    Object.defineProperty(fileInput, "files", {
      configurable: true,
      value: [badFile],
    });

    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      await flushMicrotasks();
    });

    const validationAlert = el.querySelector<HTMLDivElement>(
      ".teacher-validation",
    );
    expect(validationAlert).not.toBeNull();
    expect(validationAlert?.getAttribute("role")).toBe("alert");
    expect(validationAlert?.textContent).toContain(
      "Could not read this file as JSON",
    );

    expect(el.querySelector("p.form-field__error")).toBeNull();
    expect(passcodeInput.hasAttribute("aria-invalid")).toBe(false);
    expect(passcodeInput.getAttribute("aria-describedby")).toBe(hint.id);
  });

  it("defines a visible invalid border rule for .teacher-input[aria-invalid='true']", () => {
    const css = readFileSync(resolve(__dirname, "teacher.css"), "utf8");
    expect(css).toMatch(
      /\.teacher-input\[aria-invalid="true"\]\s*\{[^}]*border-color:\s*var\(--color-bad\)/,
    );
  });
});
