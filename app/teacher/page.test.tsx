// @vitest-environment jsdom
import { act, Profiler } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TeacherPage from "./page";
// Warm lazy modules so their arrival is not counted as poll re-renders or
// missed by microtask flushes.
import "../../components/bits/ThemeToggle";
import "../../lib/classroom/errorMessages";
import "./LiveClassDesk";
import "./teacherActions";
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
        signal?: AbortSignal,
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

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
}

function dispatchVisibilityChange(hidden: boolean): void {
  setDocumentHidden(hidden);
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  setDocumentHidden(false);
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
  setDocumentHidden(false);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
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
      expect.any(AbortSignal),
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
      expect.any(AbortSignal),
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
      expect.any(AbortSignal),
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("serializes slow polls so advancing timers past 3s never overlaps in-flight requests", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "ABCDE", token: "tok-123" }),
    );

    let resolveFirst!: (res: ClassStateFetchResult) => void;
    clientMocks.fetchClassState
      .mockImplementationOnce(
        () =>
          new Promise<ClassStateFetchResult>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({
        modified: false,
        etag: '"etag-1"',
      });

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchClassState).toHaveBeenCalledTimes(1);

    // Advance 9s while poll #1 is still pending — no second poll may start.
    await act(async () => {
      vi.advanceTimersByTime(9000);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchClassState).toHaveBeenCalledTimes(1);

    // Resolve poll #1 — poll #2 should wait a full 3s after settlement.
    await act(async () => {
      resolveFirst({
        modified: true,
        state: initialState,
        etag: '"etag-1"',
      });
      await flushMicrotasks();
    });
    expect(clientMocks.fetchClassState).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(2999);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchClassState).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchClassState).toHaveBeenCalledTimes(2);
    expect(clientMocks.fetchClassState).toHaveBeenNthCalledWith(
      2,
      "ABCDE",
      "tok-123",
      '"etag-1"',
      expect.any(AbortSignal),
    );
  });

  it("aborts in-flight poll without alert when hidden, pauses while hidden, and polls immediately on return", async () => {
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "ABCDE", token: "tok-123" }),
    );

    const signals: Array<AbortSignal | undefined> = [];
    clientMocks.fetchClassState
      .mockImplementationOnce((_code, _token, _etag, signal) => {
        signals.push(signal);
        return new Promise<ClassStateFetchResult>((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      })
      .mockImplementationOnce((_code, _token, _etag, signal) => {
        signals.push(signal);
        return Promise.resolve({
          modified: true,
          state: initialState,
          etag: '"etag-2"',
        });
      });

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchClassState).toHaveBeenCalledTimes(1);
    expect(signals[0]?.aborted).toBe(false);

    // Hide the tab while poll #1 is in flight.
    await act(async () => {
      dispatchVisibilityChange(true);
      await flushMicrotasks();
    });
    expect(signals[0]?.aborted).toBe(true);
    expect(container.querySelector('[role="alert"]')).toBeNull();

    // No polls should fire while hidden even after 30s.
    await act(async () => {
      vi.advanceTimersByTime(30000);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchClassState).toHaveBeenCalledTimes(1);

    // Returning to visibility triggers 1 immediate poll without waiting 3s.
    await act(async () => {
      dispatchVisibilityChange(false);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchClassState).toHaveBeenCalledTimes(2);
    expect(signals[1]?.aborted).toBe(false);
    expect(container.textContent).toContain("Ada");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("pauses RelativeTime ticks while document is hidden and refreshes immediately on return to visibility", async () => {
    const startNow = 1700000010000;
    vi.setSystemTime(startNow);
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "ABCDE", token: "tok-123" }),
    );
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: {
        ...initialState,
        students: [
          {
            ...initialState.students[0]!,
            updatedAt: startNow,
          },
        ],
      },
      etag: '"etag-1"',
    });

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });

    const getLastSeen = () =>
      container?.querySelector("tbody tr td:last-child")?.textContent;
    expect(getLastSeen()).toBe("0s ago");

    // Hide tab and advance 25s — RelativeTime must NOT tick while hidden.
    await act(async () => {
      dispatchVisibilityChange(true);
      vi.advanceTimersByTime(25000);
      await flushMicrotasks();
    });
    expect(getLastSeen()).toBe("0s ago");

    // Becoming visible updates RelativeTime immediately without waiting 5s.
    await act(async () => {
      dispatchVisibilityChange(false);
      await flushMicrotasks();
    });
    expect(getLastSeen()).toBe("25s ago");

    // After 5s visible, RelativeTime resumes ticking normally.
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await flushMicrotasks();
    });
    expect(getLastSeen()).toBe("30s ago");
  });

  it("aborts in-flight requests and removes visibilitychange listeners on unmount and class close", async () => {
    const addSpy = vi.spyOn(document, "addEventListener");
    const removeSpy = vi.spyOn(document, "removeEventListener");

    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "ABCDE", token: "tok-123" }),
    );

    const signals: Array<AbortSignal | undefined> = [];
    clientMocks.fetchClassState
      .mockResolvedValueOnce({
        modified: true,
        state: initialState,
        etag: '"etag-1"',
      })
      .mockImplementationOnce((_code, _token, _etag, signal) => {
        signals.push(signal);
        return new Promise<ClassStateFetchResult>((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      });
    clientMocks.closeClass.mockResolvedValueOnce(undefined);

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });

    // Advance 3s so poll #2 is in flight.
    await act(async () => {
      vi.advanceTimersByTime(3000);
      await flushMicrotasks();
    });
    expect(signals[0]?.aborted).toBe(false);

    const addedBeforeClose = addSpy.mock.calls.filter(
      ([type]) => type === "visibilitychange",
    ).length;
    expect(addedBeforeClose).toBeGreaterThanOrEqual(1);

    // Click "Close class" then "Confirm close" — must abort in-flight poll #2 and remove polling visibility listener.
    const closeBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Close class",
    );
    expect(closeBtn).toBeDefined();

    await act(async () => {
      closeBtn!.click();
      await flushMicrotasks();
    });
    expect(signals[0]?.aborted).toBe(false);

    const confirmCloseBtn = Array.from(
      container.querySelectorAll("button"),
    ).find((b) => b.textContent === "Confirm close");
    expect(confirmCloseBtn).toBeDefined();

    await act(async () => {
      confirmCloseBtn!.click();
      await flushMicrotasks();
    });
    expect(signals[0]?.aborted).toBe(true);
    expect(container.querySelector('[role="alert"]')).toBeNull();

    // Unmount — removes remaining visibilitychange listener (RelativeTime ticker).
    await act(async () => {
      root!.unmount();
      root = null;
    });

    const addedTotal = addSpy.mock.calls.filter(
      ([type]) => type === "visibilitychange",
    ).length;
    const removedTotal = removeSpy.mock.calls.filter(
      ([type]) => type === "visibilitychange",
    ).length;
    expect(removedTotal).toBe(addedTotal);

    // Also verify unmounting directly while a poll is in flight aborts it and removes listeners.
    addSpy.mockClear();
    removeSpy.mockClear();
    let unmountSignal: AbortSignal | undefined;
    clientMocks.fetchClassState.mockImplementationOnce(
      (_code, _token, _etag, signal) => {
        unmountSignal = signal;
        return new Promise<ClassStateFetchResult>((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      },
    );

    root = createRoot(container);
    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });
    expect(unmountSignal?.aborted).toBe(false);

    await act(async () => {
      root!.unmount();
      root = null;
      await flushMicrotasks();
    });
    expect(unmountSignal?.aborted).toBe(true);

    const addedOnRemount = addSpy.mock.calls.filter(
      ([type]) => type === "visibilitychange",
    ).length;
    const removedOnUnmount = removeSpy.mock.calls.filter(
      ([type]) => type === "visibilitychange",
    ).length;
    expect(addedOnRemount).toBe(1);
    expect(removedOnUnmount).toBe(1);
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
    expect(container.textContent).toContain("Leave this class view");
    expect(container.textContent).not.toContain("Unbind this desk");
  });
});

describe("TeacherPage lesson upload validation and plain copy", () => {
  it("shows Easy/Advanced labels, Upload lesson file button, and inline validation issues capped at 5", async () => {
    vi.useRealTimers();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });

    const options = Array.from(container.querySelectorAll("select option")).map(
      (o) => o.textContent,
    );
    expect(options.some((t) => t?.includes("· Easy"))).toBe(true);
    expect(options.some((t) => t?.includes("· intro"))).toBe(false);
    expect(container.textContent).toContain("Upload lesson file");
    expect(container.textContent).not.toContain("Import lesson JSON");

    // Upload a lesson with 7 validation issues to verify inline list + 5-item cap.
    const invalidLesson = {
      id: "",
      title: "",
      level: "expert",
      objectives: [""],
      steps: [
        {
          id: "",
          title: "",
          prompt: "",
          level: "intro",
          checks: [{ kind: "angle-at", min: -5, max: 90 }],
        },
      ],
    };
    const fileInput = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const file = new File([JSON.stringify(invalidLesson)], "broken.json", {
      type: "application/json",
    });
    Object.defineProperty(file, "text", {
      value: async () => JSON.stringify(invalidLesson),
    });

    await act(async () => {
      Object.defineProperty(fileInput, "files", {
        value: [file],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() => {
      expect(container?.querySelector(".teacher-validation")).not.toBeNull();
    });

    const callout = container.querySelector(".teacher-validation");
    expect(callout?.getAttribute("role")).toBe("alert");
    expect(callout?.textContent).toContain("Could not load lesson file");
    const items = callout?.querySelectorAll("li") ?? [];
    expect(items).toHaveLength(5);
    expect(callout?.textContent).toMatch(/and \d+ more issues?\./);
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
    expect(hostBtn.disabled).toBe(false);
    expect(hostBtn.getAttribute("aria-disabled")).toBe("true");
    expect(hostBtn.getAttribute("aria-busy")).toBe("true");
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
    const confirmBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Confirm close",
    ) as HTMLButtonElement | undefined;
    expect(confirmBtn).toBeDefined();
    await act(async () => {
      confirmBtn!.click();
      await flushMicrotasks();
    });
    expect(confirmBtn!.disabled).toBe(false);
    expect(confirmBtn!.getAttribute("aria-disabled")).toBe("true");
    expect(confirmBtn!.getAttribute("aria-busy")).toBe("true");
    expect(confirmBtn!.textContent).toBe("Closing class…");

    await act(async () => {
      resolveClose();
      await flushMicrotasks();
    });
    expect(container.textContent).toContain("Class ended");
  });
});

describe("TeacherPage header chrome and ThemeToggle", () => {
  it("renders shared Wordmark, Desktop lab link, and ThemeToggle that persists dark mode", async () => {
    vi.useRealTimers();
    document.documentElement.dataset.theme = "light";
    localStorage.clear();

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });

    const wordmark = container.querySelector("header h1.hl-wordmark");
    expect(wordmark?.textContent).toBe("handlab · teacher");

    const backLink = container.querySelector(
      'header a.hl-btn.hl-btn--secondary[href="/"]',
    );
    expect(backLink?.textContent).toContain("Desktop lab");

    const toggle = container.querySelector(
      'header button[role="switch"].theme-toggle',
    ) as HTMLButtonElement | null;
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      toggle!.click();
      await flushMicrotasks();
    });

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("handlab-theme")).toBe("dark");
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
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

describe("TeacherPage destructive action confirmation", () => {
  async function mountLiveClass() {
    vi.useRealTimers();
    localStorage.setItem(
      HOSTING_KEY,
      JSON.stringify({ code: "ABCDE", token: "tok-123" }),
    );
    clientMocks.fetchClassState.mockResolvedValue({
      modified: true,
      state: initialState,
      etag: '"etag-live"',
    });
    clientMocks.closeClass.mockResolvedValue(undefined);

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<TeacherPage />);
      await flushMicrotasks();
    });
  }

  function findButton(label: string): HTMLButtonElement | undefined {
    return Array.from(container!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === label,
    );
  }

  it("styles Close class and Unbind this desk as destructive and requires inline confirmation before closing", async () => {
    await mountLiveClass();

    const exportBtn = findButton("Export CSV");
    const closeBtn = findButton("Close class");
    const unbindBtn = findButton("Leave this class view");

    expect(exportBtn?.className).not.toContain("danger");
    expect(closeBtn?.className).toContain("danger");
    expect(unbindBtn?.className).toContain("danger");

    // First click reveals inline confirmation without calling closeClass.
    await act(async () => {
      closeBtn!.click();
      await flushMicrotasks();
    });
    expect(clientMocks.closeClass).not.toHaveBeenCalled();
    expect(findButton("Confirm close")).toBeDefined();
    expect(findButton("Cancel")).toBeDefined();

    // Cancel dismisses the confirmation without calling closeClass.
    await act(async () => {
      findButton("Cancel")!.click();
      await flushMicrotasks();
    });
    expect(clientMocks.closeClass).not.toHaveBeenCalled();
    expect(findButton("Confirm close")).toBeUndefined();

    // Second flow: click Close class, then Confirm close -> calls closeClass.
    await act(async () => {
      findButton("Close class")!.click();
      await flushMicrotasks();
    });
    await act(async () => {
      findButton("Confirm close")!.click();
      await flushMicrotasks();
    });
    expect(clientMocks.closeClass).toHaveBeenCalledTimes(1);
    expect(clientMocks.closeClass).toHaveBeenCalledWith("ABCDE", "tok-123");
  });

  it("requires inline confirmation for Unbind this desk and warns about stranding the live session", async () => {
    await mountLiveClass();

    await act(async () => {
      findButton("Leave this class view")!.click();
      await flushMicrotasks();
    });

    // Local host token must still exist until confirmed.
    expect(localStorage.getItem(HOSTING_KEY)).not.toBeNull();
    expect(container!.textContent).toMatch(/local host token/i);
    expect(container!.textContent).toMatch(/strands the live session/i);
    expect(findButton("Confirm unbind")).toBeDefined();
    expect(findButton("Cancel")).toBeDefined();

    // Confirming removes handlab.teacher.v1 and returns to hosting form.
    await act(async () => {
      findButton("Confirm unbind")!.click();
      await flushMicrotasks();
    });
    expect(localStorage.getItem(HOSTING_KEY)).toBeNull();
    expect(findButton("Host a class")).toBeDefined();
  });
});
