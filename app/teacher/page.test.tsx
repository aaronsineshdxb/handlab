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
    const unbindBtn = findButton("Unbind this desk");

    expect(exportBtn?.className).toContain("ghost");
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
      findButton("Unbind this desk")!.click();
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
