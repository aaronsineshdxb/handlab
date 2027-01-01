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
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't reach the classroom server.",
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

describe("TeacherPage loading row, pending labels, and 404/401 poll recovery", () => {
  it("renders a loading row while state is null and stops polling on HTTP 404 with Start a new class", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "ABCDE", token: "tok-123" }),
    );

    let rejectFirst!: (err: unknown) => void;
    clientMocks.fetchClassState.mockImplementationOnce(
      () =>
        new Promise<ClassStateFetchResult>((_resolve, reject) => {
          rejectFirst = reject;
        }),
    );

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });

    // While initial poll is in flight, tbody must show a loading row (never blank).
    const tbody = container.querySelector("tbody");
    expect(tbody?.textContent).toContain("Loading student roster…");

    // First poll fails with HTTP 404 (e.g. server restarted).
    await act(async () => {
      rejectFirst(Object.assign(new Error("not found"), { status: 404 }));
      await flushMicrotasks();
    });

    expect(clientMocks.fetchClassState).toHaveBeenCalledTimes(1);
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("no longer active");
    expect(alert?.textContent).toContain("Start a new class");

    // Advancing 9 seconds must NOT trigger additional polls.
    await act(async () => {
      vi.advanceTimersByTime(9000);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchClassState).toHaveBeenCalledTimes(1);

    // Clicking "Start a new class" resets the desk back to host view.
    const recoverBtn = Array.from(alert!.querySelectorAll("button")).find(
      (b) => b.textContent === "Start a new class",
    );
    expect(recoverBtn).toBeDefined();
    await act(async () => {
      recoverBtn!.click();
      await flushMicrotasks();
    });
    expect(container.querySelector("form")).not.toBeNull();
  });

  it("shows pending labels on Host a class and Close class while requests are in flight", async () => {
    vi.useRealTimers();
    sessionStorage.setItem("handlab.hostSecret.v1", "secret-123");

    let resolveHost!: (v: { code: string; token: string }) => void;
    clientMocks.hostClass.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveHost = resolve;
        }),
    );
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: initialState,
      etag: '"etag-pending"',
    });

    let resolveClose!: () => void;
    clientMocks.closeClass.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveClose = resolve;
        }),
    );

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });

    const form = container.querySelector("form")!;
    const hostBtn = container.querySelector<HTMLButtonElement>(
      "button.teacher-host-btn",
    )!;
    expect(hostBtn.textContent).toBe("Host a class");

    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await flushMicrotasks();
    });
    expect(hostBtn.disabled).toBe(true);
    expect(hostBtn.textContent).toBe("Hosting class…");

    await act(async () => {
      resolveHost({ code: "ABCDE", token: "tok-123" });
      await flushMicrotasks();
    });

    const closeBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Close class",
    ) as HTMLButtonElement | undefined;
    expect(closeBtn).toBeDefined();

    await act(async () => {
      closeBtn!.click();
      await flushMicrotasks();
    });
    expect(closeBtn!.disabled).toBe(true);
    expect(closeBtn!.textContent).toBe("Closing class…");

    await act(async () => {
      resolveClose();
      await flushMicrotasks();
    });
    expect(container.textContent).toContain("Class ended");
  });
});
