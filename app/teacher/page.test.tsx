// @vitest-environment jsdom
import { act, Profiler } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TeacherPage from "./page";
import type { ClassStateFetchResult } from "../../lib/classroom/client";
import type { ClassState } from "../../lib/classroom/types";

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

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const HOSTING_KEY = "handlab.teacher.v1";

const initialState: ClassState = {
  code: "ABCDE",
  closed: false,
  createdAt: 1700000000000,
  lesson: { id: "lesson-1", title: "Lesson 1" },
  students: [
    {
      id: "stu00000001",
      name: "Ada",
      joinedAt: 1700000000000,
      updatedAt: 1700000000000,
      progress: {
        "lesson-1": {
          lessonId: "lesson-1",
          stepIdx: 1,
          done: false,
          score: 0.5,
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
  vi.useFakeTimers();
  localStorage.clear();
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
  vi.useRealTimers();
});

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("TeacherPage ETag 304 polling", () => {
  it("stores ETag in ref, skips re-renders on 304, and clears transient error on subsequent 304", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "ABCDE", token: "tok-123" }),
    );

    clientMocks.fetchClassState
      // Initial poll: 200 with ETag
      .mockResolvedValueOnce({
        modified: true,
        state: initialState,
        etag: '"etag-1"',
      })
      // Second poll: 304 Not Modified (no state change)
      .mockResolvedValueOnce({
        modified: false,
        etag: '"etag-1"',
      })
      // Third poll: transient network error
      .mockRejectedValueOnce(new Error("network blip"))
      // Fourth poll: 304 Not Modified (must clear transient error)
      .mockResolvedValueOnce({
        modified: false,
        etag: '"etag-1"',
      });

    const onRender = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <Profiler id="teacher" onRender={onRender}>
          <TeacherPage />
        </Profiler>,
      );
      await flushMicrotasks();
    });

    expect(clientMocks.fetchClassState).toHaveBeenNthCalledWith(
      1,
      "ABCDE",
      "tok-123",
      null,
    );
    expect(container.textContent).toContain("Ada");

    // Record render count after initial 200 settled.
    const rendersAfterInitial = onRender.mock.calls.length;

    // Advance 3s → poll #2 sends '"etag-1"' and receives 304.
    await act(async () => {
      vi.advanceTimersByTime(3000);
      await flushMicrotasks();
    });

    expect(clientMocks.fetchClassState).toHaveBeenNthCalledWith(
      2,
      "ABCDE",
      "tok-123",
      '"etag-1"',
    );
    // Zero re-renders of TeacherPage on idle 304!
    expect(onRender.mock.calls.length).toBe(rendersAfterInitial);

    // Advance 3s → poll #3 fails with transient error.
    await act(async () => {
      vi.advanceTimersByTime(3000);
      await flushMicrotasks();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "network blip",
    );

    // Advance 3s → poll #4 returns 304 and must clear the transient error.
    await act(async () => {
      vi.advanceTimersByTime(3000);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchClassState).toHaveBeenNthCalledWith(
      4,
      "ABCDE",
      "tok-123",
      '"etag-1"',
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("TeacherPage host passcode", () => {
  it("persists the passcode in sessionStorage and sends it to hostClass", async () => {
    vi.useRealTimers();
    sessionStorage.clear();
    clientMocks.hostClass.mockResolvedValueOnce({
      code: "AB2CD",
      token: "tok-host",
    });
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: { ...initialState, code: "AB2CD" },
      etag: '"etag-2"',
    });

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });

    const input = container.querySelector(
      'input[type="password"]',
    ) as HTMLInputElement | null;
    const form = container.querySelector("form") as HTMLFormElement | null;
    expect(input).not.toBeNull();
    expect(form).not.toBeNull();

    // Submitting without a passcode shows an error and does not call hostClass.
    await act(async () => {
      form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await flushMicrotasks();
    });
    expect(clientMocks.hostClass).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "HANDLAB_HOST_SECRET",
    );

    // Entering a passcode persists it to sessionStorage and forwards it to hostClass.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "  class-pass-123  ");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
      await flushMicrotasks();
    });
    expect(sessionStorage.getItem("handlab.hostSecret.v1")).toBe(
      "  class-pass-123  ",
    );

    await act(async () => {
      form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await vi.waitFor(() => {
        expect(clientMocks.hostClass).toHaveBeenCalledTimes(1);
      });
      await flushMicrotasks();
    });

    expect(clientMocks.hostClass.mock.calls[0]?.[1]).toBe("class-pass-123");
    expect(container.textContent).toContain("AB2CD");
  });
});

describe("TeacherPage deep-link join URL and live lesson switching", () => {
  it("shows localhost warning even when joinUrl carries ?class=CODE", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "K7M4P", token: "tok-123" }),
    );
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: { ...initialState, code: "K7M4P" },
      etag: '"etag-1"',
    });

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });

    // jsdom defaults to http://localhost, so loopback warning must trigger
    // even with /?class=K7M4P appended.
    expect(container.textContent).toContain(
      "Students can't reach a localhost address.",
    );
  });

  it("switches the assigned lesson mid-class while preserving existing roster rows", async () => {
    vi.useRealTimers();
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "K7M4P", token: "tok-123" }),
    );
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: { ...initialState, code: "K7M4P" },
      etag: '"etag-1"',
    });
    clientMocks.updateClassLesson.mockResolvedValueOnce({
      ok: true,
      lesson: { id: "dogfood-vol", title: "Volume of a Cylinder" },
    });

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });

    expect(container.textContent).toContain("Ada");

    const select = container.querySelector(
      "select.teacher-select",
    ) as HTMLSelectElement | null;
    expect(select).not.toBeNull();
    const secondOption = select!.options[1];
    expect(secondOption).toBeDefined();

    await act(async () => {
      select!.value = secondOption!.value;
      select!.dispatchEvent(new Event("change", { bubbles: true }));
      await flushMicrotasks();
    });

    const switchBtn = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Switch lesson",
    ) as HTMLButtonElement | undefined;
    expect(switchBtn).toBeDefined();

    await act(async () => {
      switchBtn!.click();
      await vi.waitFor(() => {
        expect(clientMocks.updateClassLesson).toHaveBeenCalledTimes(1);
      });
      await flushMicrotasks();
    });

    expect(clientMocks.updateClassLesson).toHaveBeenCalledWith(
      "K7M4P",
      "tok-123",
      expect.objectContaining({ id: secondOption!.value }),
    );
    expect(container.textContent).toContain("Volume of a Cylinder");
    expect(container.textContent).toContain("Ada");
  });
});
