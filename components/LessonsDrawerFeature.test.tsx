// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LabEngine } from "../lib/engine";
import type {
  JoinState,
  PostProgressCallbacks,
  StudentStateFetchResult,
} from "../lib/classroom/client";
import type { Lesson } from "../lib/lessons/types";
import { LiveAnnouncerProvider } from "./LiveAnnouncer";
import LessonsDrawerFeature from "./LessonsDrawerFeature";
// Warm dynamic import so applyAssignedLesson settles within microtask flushes.
import "../lib/lessons/validation";

const clientMocks = vi.hoisted(() => ({
  clearJoinState: vi.fn(),
  fetchStudentState:
    vi.fn<
      (
        code: string,
        etag?: string | null,
        signal?: AbortSignal,
      ) => Promise<StudentStateFetchResult>
    >(),
  getStudentId: vi.fn(() => "stu-12345678"),
  joinClass: vi.fn(),
  loadJoinState: vi.fn<() => JoinState | null>(() => null),
  postProgress: vi.fn(),
  saveJoinState: vi.fn(),
}));

vi.mock("../lib/classroom/client", () => clientMocks);

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const lessonA: Lesson = {
  id: "lesson-a",
  title: "Cube Basics",
  level: "intro",
  objectives: ["Explore cubes"],
  steps: [
    { id: "a1", title: "Step A1", prompt: "First", level: "intro", checks: [] },
    {
      id: "a2",
      title: "Step A2",
      prompt: "Second",
      level: "intro",
      checks: [],
    },
    {
      id: "a3",
      title: "Step A3",
      prompt: "Third",
      level: "intro",
      checks: [
        {
          kind: "quiz",
          question: "Q1?",
          options: ["No", "Yes"],
          answer: 1,
        },
      ],
    },
  ],
};

const lessonB: Lesson = {
  id: "lesson-b",
  title: "Cylinder Volume & Net",
  level: "intro",
  objectives: ["Explore cylinders"],
  steps: [
    {
      id: "b1",
      title: "Step B1",
      prompt: "First B",
      level: "intro",
      checks: [],
    },
    {
      id: "b2",
      title: "Step B2",
      prompt: "Second B",
      level: "intro",
      checks: [
        {
          kind: "quiz",
          question: "Q2?",
          options: ["Wrong", "Right"],
          answer: 1,
        },
      ],
    },
    {
      id: "b3",
      title: "Step B3",
      prompt: "Third B",
      level: "intro",
      checks: [],
    },
  ],
};

let container: HTMLElement | null = null;
let portal: HTMLElement | null = null;
let root: Root | null = null;

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
}

function dispatchVisibilityChange(hidden: boolean): void {
  setDocumentHidden(hidden);
  document.dispatchEvent(new Event("visibilitychange"));
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  setDocumentHidden(false);
  localStorage.clear();
  clientMocks.clearJoinState.mockReset();
  clientMocks.fetchStudentState.mockReset();
  clientMocks.joinClass.mockReset();
  clientMocks.loadJoinState.mockReset();
  clientMocks.loadJoinState.mockReturnValue(null);
  clientMocks.postProgress.mockReset();
  clientMocks.saveJoinState.mockReset();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  portal?.remove();
  container = null;
  portal = null;
  setDocumentHidden(false);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function makeEngineRef() {
  const ref = createRef<LabEngine | null>();
  ref.current = {
    exportCheckSnap: vi.fn((quizAnswers: Record<string, number>) => ({
      objects: [],
      chains: [],
      quizAnswers,
    })),
  } as unknown as LabEngine;
  return ref;
}

describe("LessonsDrawerFeature student polling and sync", () => {
  it("polls every 5s while visible, pauses on hidden, polls immediately on visible, and shows Switch now banner with saved step restoration", async () => {
    const saved: JoinState = {
      code: "K7M9P",
      studentId: "stu-12345678",
      name: "Maya",
      lessonId: lessonA.id,
    };
    clientMocks.loadJoinState.mockReturnValue(saved);
    // Pre-populate saved local progress: lessonA at step 1, lessonB at step 1
    localStorage.setItem(
      "handlab.progress.v1",
      JSON.stringify({
        [lessonA.id]: {
          lessonId: lessonA.id,
          stepIdx: 1,
          done: false,
          score: 0.5,
          updatedAt: 1000,
        },
        [lessonB.id]: {
          lessonId: lessonB.id,
          stepIdx: 1,
          done: false,
          score: 0.5,
          updatedAt: 1000,
        },
      }),
    );

    clientMocks.fetchStudentState
      // Initial reconnect poll
      .mockResolvedValueOnce({
        modified: true,
        etag: '"etag-a"',
        state: {
          closed: false,
          lessonMeta: { id: lessonA.id, title: lessonA.title },
          lesson: lessonA,
        },
      })
      // 5s later: unchanged 304
      .mockResolvedValueOnce({
        modified: false,
        etag: '"etag-a"',
      })
      // After tab becomes visible again: teacher switched to lessonB
      .mockResolvedValueOnce({
        modified: true,
        etag: '"etag-b"',
        state: {
          closed: false,
          lessonMeta: { id: lessonB.id, title: lessonB.title },
          lesson: lessonB,
        },
      })
      // Next poll unchanged
      .mockResolvedValue({
        modified: false,
        etag: '"etag-b"',
      });

    const showToast = vi.fn();
    const onActiveLessonChange = vi.fn();
    const onClassStatusChange = vi.fn();

    container = document.createElement("div");
    portal = document.createElement("div");
    document.body.append(container, portal);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <LiveAnnouncerProvider>
          <LessonsDrawerFeature
            isOpen
            portalTarget={portal}
            engineRef={makeEngineRef()}
            engineRev={1}
            sceneTick={0}
            showToast={showToast}
            onActiveLessonChange={onActiveLessonChange}
            onReady={() => {}}
            onClassStatusChange={onClassStatusChange}
          />
        </LiveAnnouncerProvider>,
      );
      await flushMicrotasks();
    });

    // Initial reconnect loaded lessonA at saved step 2 (0-indexed step 1)
    expect(clientMocks.fetchStudentState).toHaveBeenCalledTimes(1);
    expect(portal.textContent).toContain("Step A2");

    // Advance 5s -> second poll sends ETag '"etag-a"' and gets 304
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchStudentState).toHaveBeenNthCalledWith(
      2,
      "K7M9P",
      '"etag-a"',
      expect.any(AbortSignal),
    );

    // Hide tab -> zero polls even after 20s
    await act(async () => {
      dispatchVisibilityChange(true);
      vi.advanceTimersByTime(20_000);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchStudentState).toHaveBeenCalledTimes(2);

    // Show tab -> polls immediately and receives lessonB switch
    await act(async () => {
      dispatchVisibilityChange(false);
      await flushMicrotasks();
    });
    expect(clientMocks.fetchStudentState).toHaveBeenCalledTimes(3);

    // Active lesson is NOT silently reset; inline Switch now banner appears!
    expect(portal.textContent).toContain("Step A2");
    expect(portal.textContent).toContain("New assignment from teacher");
    expect(portal.textContent).toContain("Cylinder Volume & Net");
    expect(onClassStatusChange).toHaveBeenLastCalledWith({
      joined: true,
      hasUpdate: true,
    });

    // LiveAnnouncer announces the new assignment
    await act(async () => {
      vi.advanceTimersByTime(50);
    });
    expect(
      container.querySelector('[data-live-announcer="polite"]')?.textContent,
    ).toContain("Cylinder Volume & Net");

    // Click Switch now -> loads lessonB at saved step 2 (Step B2) and updates JoinState
    const switchBtn = [...portal.querySelectorAll("button")].find(
      (b) => b.textContent === "Switch now",
    ) as HTMLButtonElement;
    expect(switchBtn).toBeDefined();

    await act(async () => {
      switchBtn.click();
      await flushMicrotasks();
    });

    expect(portal.textContent).toContain("Step B2");
    expect(portal.querySelector(".class-update-banner")).toBeNull();
    expect(clientMocks.saveJoinState).toHaveBeenLastCalledWith({
      ...saved,
      lessonId: lessonB.id,
    });
    expect(onClassStatusChange).toHaveBeenLastCalledWith({
      joined: true,
      hasUpdate: false,
    });
  });

  it("shows a toast when teacher switches lessons while the drawer is closed", async () => {
    const saved: JoinState = {
      code: "K7M9P",
      studentId: "stu-12345678",
      name: "Maya",
      lessonId: lessonA.id,
    };
    clientMocks.loadJoinState.mockReturnValue(saved);
    clientMocks.fetchStudentState
      .mockResolvedValueOnce({
        modified: true,
        etag: '"etag-a"',
        state: {
          closed: false,
          lessonMeta: { id: lessonA.id, title: lessonA.title },
          lesson: lessonA,
        },
      })
      .mockResolvedValueOnce({
        modified: true,
        etag: '"etag-b"',
        state: {
          closed: false,
          lessonMeta: { id: lessonB.id, title: lessonB.title },
          lesson: lessonB,
        },
      });

    const showToast = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <LiveAnnouncerProvider>
          <LessonsDrawerFeature
            isOpen={false}
            portalTarget={null}
            engineRef={makeEngineRef()}
            engineRev={1}
            sceneTick={0}
            showToast={showToast}
            onActiveLessonChange={() => {}}
            onReady={() => {}}
          />
        </LiveAnnouncerProvider>,
      );
      await flushMicrotasks();
    });

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await flushMicrotasks();
    });

    expect(showToast).toHaveBeenCalledWith(
      "New lesson from teacher: Cylinder Volume & Net",
    );
  });

  it("clears join state and shows class ended message when polling detects closed: true", async () => {
    const saved: JoinState = {
      code: "K7M9P",
      studentId: "stu-12345678",
      name: "Maya",
      lessonId: lessonA.id,
    };
    clientMocks.loadJoinState.mockReturnValue(saved);
    clientMocks.fetchStudentState
      .mockResolvedValueOnce({
        modified: true,
        etag: '"etag-a"',
        state: {
          closed: false,
          lessonMeta: { id: lessonA.id, title: lessonA.title },
          lesson: lessonA,
        },
      })
      .mockResolvedValueOnce({
        modified: true,
        etag: '"etag-closed"',
        state: {
          closed: true,
          lessonMeta: { id: lessonA.id, title: lessonA.title },
          lesson: null,
        },
      });

    const showToast = vi.fn();
    const onClassStatusChange = vi.fn();
    container = document.createElement("div");
    portal = document.createElement("div");
    document.body.append(container, portal);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <LiveAnnouncerProvider>
          <LessonsDrawerFeature
            isOpen
            portalTarget={portal}
            engineRef={makeEngineRef()}
            engineRev={1}
            sceneTick={0}
            showToast={showToast}
            onActiveLessonChange={() => {}}
            onReady={() => {}}
            onClassStatusChange={onClassStatusChange}
          />
        </LiveAnnouncerProvider>,
      );
      await flushMicrotasks();
    });

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await flushMicrotasks();
    });

    expect(clientMocks.clearJoinState).toHaveBeenCalled();
    expect(
      portal.querySelector('input[aria-label="Class code"]'),
    ).not.toBeNull();
    expect(portal.querySelector('[role="alert"]')?.textContent).toContain(
      "class ended",
    );
    expect(onClassStatusChange).toHaveBeenLastCalledWith({
      joined: false,
      hasUpdate: false,
    });
  });

  it("triggers immediate poll when postProgress reports a lessonId mismatch", async () => {
    const saved: JoinState = {
      code: "K7M9P",
      studentId: "stu-12345678",
      name: "Maya",
      lessonId: lessonA.id,
    };
    clientMocks.loadJoinState.mockReturnValue(saved);
    localStorage.setItem(
      "handlab.progress.v1",
      JSON.stringify({
        [lessonA.id]: {
          lessonId: lessonA.id,
          stepIdx: 0,
          done: false,
          score: 0.3,
          updatedAt: 1000,
        },
      }),
    );

    let capturedCallbacks: PostProgressCallbacks | undefined;
    clientMocks.postProgress.mockImplementation(
      (
        _code: string,
        _sid: string,
        _entry: unknown,
        cbs?: PostProgressCallbacks,
      ) => {
        capturedCallbacks = cbs;
      },
    );

    clientMocks.fetchStudentState
      .mockResolvedValueOnce({
        modified: true,
        etag: '"etag-a"',
        state: {
          closed: false,
          lessonMeta: { id: lessonA.id, title: lessonA.title },
          lesson: lessonA,
        },
      })
      .mockResolvedValueOnce({
        modified: true,
        etag: '"etag-b"',
        state: {
          closed: false,
          lessonMeta: { id: lessonB.id, title: lessonB.title },
          lesson: lessonB,
        },
      });

    container = document.createElement("div");
    portal = document.createElement("div");
    document.body.append(container, portal);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <LiveAnnouncerProvider>
          <LessonsDrawerFeature
            isOpen
            portalTarget={portal}
            engineRef={makeEngineRef()}
            engineRev={1}
            sceneTick={0}
            showToast={() => {}}
            onActiveLessonChange={() => {}}
            onReady={() => {}}
          />
        </LiveAnnouncerProvider>,
      );
      await flushMicrotasks();
    });

    expect(clientMocks.fetchStudentState).toHaveBeenCalledTimes(1);
    expect(capturedCallbacks).toBeDefined();

    // Without advancing the 5s timer, simulate piggybacked mismatch from postProgress
    await act(async () => {
      capturedCallbacks?.onLessonMismatch?.(lessonB.id);
      await flushMicrotasks();
    });

    expect(clientMocks.fetchStudentState).toHaveBeenCalledTimes(2);
    expect(portal.textContent).toContain("Cylinder Volume & Net");
  });
});
