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

    const pageError = el.querySelector<HTMLParagraphElement>("p.teacher-error");
    expect(pageError).not.toBeNull();
    expect(pageError?.getAttribute("role")).toBe("alert");
    expect(pageError?.textContent).toBe("not valid JSON");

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
