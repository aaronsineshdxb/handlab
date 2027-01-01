// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Lesson, NumericCheck, QuizCheck } from "../lib/lessons/types";
import { LESSONS } from "../lib/lessons/lessons.geometry";
import { LiveAnnouncerProvider } from "./LiveAnnouncer";
import LessonPanel, { type LessonPanelView } from "./LessonPanel";

/**
 * The hint ladder reveals the hint automatically after a wrong answer. That
 * is a hint the student has seen, so it has to reach the roster exactly like
 * pressing "Show hint" — it never did, and a class's HINTS column stayed 0.
 */
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const step = (checks: (QuizCheck | NumericCheck)[], hint?: string) => ({
  id: "s1",
  title: "Question",
  prompt: "Answer it.",
  level: "intro" as const,
  hint,
  checks,
});
const quiz: QuizCheck = {
  kind: "quiz",
  question: "2 + 2?",
  options: ["3", "4"],
  answer: 1,
};
const numeric: NumericCheck = {
  kind: "numeric",
  question: "3 × 2?",
  answer: 6,
  tolerance: 0,
};
const lesson = (
  checks: (QuizCheck | NumericCheck)[],
  hint?: string,
): Lesson => ({
  id: "L",
  title: "Lesson",
  level: "intro",
  objectives: [],
  steps: [step(checks, hint), { ...step([], hint), id: "s2", title: "Last" }],
});

let root: Root | null = null;
let container: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = container = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mount(
  l: Lesson,
  extra: Partial<React.ComponentProps<typeof LessonPanel>> = {},
) {
  const onHintUsed = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <LessonPanel
        lessons={[l]}
        active={l.id}
        stepIdx={0}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
        onHintUsed={onHintUsed}
        {...extra}
      />,
    ),
  );
  return { onHintUsed, dom: container };
}

const click = (el: Element | null | undefined): void => {
  if (!el) throw new Error("element not rendered");
  act(() => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
};
const button = (dom: HTMLElement, text: string): HTMLElement | null =>
  [...dom.querySelectorAll("button")].find(
    ({ textContent }) =>
      textContent === text || textContent === `Incorrect: ${text}`,
  ) ?? null;
const type = (dom: HTMLElement, value: string): void => {
  const input = dom.querySelector("input");
  if (!input) throw new Error("input not rendered");
  act(() => {
    nativeSetValue(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
};
// React tracks the value setter; go through the prototype so the input's
// onChange sees a real edit.
const nativeSetValue = (input: HTMLInputElement, value: string): void => {
  Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!.call(input, value);
};

describe("LessonPanel hint ladder accounting", () => {
  it("counts the hint a wrong quiz answer reveals, once per step", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { onHintUsed, dom } = mount(
      lesson([quiz], "Endpoints snap when close."),
    );
    expect(dom.textContent).not.toContain("Hint: Endpoints snap when close.");
    click(button(dom, "3")); // wrong
    expect(onHintUsed).toHaveBeenCalledTimes(1);
    expect(dom.textContent).toContain("Hint: Endpoints snap when close.");
    expect(
      dom.textContent?.match(/Hint: Endpoints snap when close\./g),
    ).toHaveLength(1);
    click(button(dom, "3"));
    click(button(dom, "3"));
    expect(onHintUsed).toHaveBeenCalledTimes(1);
  });

  it("counts the hint a wrong numeric answer reveals", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { onHintUsed } = mount(lesson([numeric], "Double it."));
    type(container!, "5");
    click(button(container!, "Submit"));
    expect(onHintUsed).toHaveBeenCalledTimes(1);
  });

  it("counts nothing when the step has no hint to reveal", () => {
    const { onHintUsed } = mount(lesson([quiz]));
    click(button(container!, "3"));
    expect(onHintUsed).not.toHaveBeenCalled();
  });

  it("does not count the same hint twice when Show hint was pressed first", () => {
    const { onHintUsed, dom } = mount(
      lesson([quiz], "Endpoints snap when close."),
    );
    click(button(dom, "Show hint"));
    click(button(dom, "3"));
    expect(onHintUsed).toHaveBeenCalledTimes(1);
  });
});

describe("LessonPanel browse tab", () => {
  const playlist = { id: "p", title: "Course", lessonIds: ["L"] };
  const tab = (dom: HTMLElement): HTMLElement | null =>
    dom.querySelector<HTMLElement>(
      '[aria-label="Browse mode"] button:nth-of-type(2)',
    );

  it("resets to Lessons when the panel is uncontrolled and remounted", () => {
    const first = mount(lesson([quiz]), { playlists: [playlist] });
    click(tab(first.dom));
    expect(tab(first.dom)?.getAttribute("aria-pressed")).toBe("true");
    act(() => root!.unmount());
    root = null;
    // Closing the lab's drawer unmounts the panel; reopening remounts it.
    const again = mount(lesson([quiz]), { playlists: [playlist] });
    expect(tab(again.dom)?.getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the tab the lab owns across a remount", () => {
    const views: LessonPanelView[] = [];
    const onViewChange = (view: LessonPanelView): void => {
      views.push(view);
    };
    const first = mount(lesson([quiz]), {
      playlists: [playlist],
      onViewChange,
    });
    click(tab(first.dom));
    expect(views).toEqual(["courses"]);
    act(() => root!.unmount());
    root = null;
    const again = mount(lesson([quiz]), {
      playlists: [playlist],
      view: views[0],
      onViewChange,
    });
    expect(tab(again.dom)?.getAttribute("aria-pressed")).toBe("true");
  });

  it("exposes accurate aria-pressed on course playlist lesson buttons", () => {
    const secondLesson = { ...lesson([quiz]), id: "L2", title: "Lesson 2" };
    const pl = { id: "p", title: "Course", lessonIds: ["L", "L2"] };
    const { dom } = mount(lesson([quiz]), {
      lessons: [lesson([quiz]), secondLesson],
      playlists: [pl],
      view: "courses",
      progressAll: {
        L: { lessonId: "L", stepIdx: 1, done: true, score: 1, updatedAt: 1 },
      },
    });
    const buttons = [
      ...dom.querySelectorAll<HTMLButtonElement>(
        ".lesson-playlist__list button",
      ),
    ];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("LessonPanel LiveAnnouncer integration", () => {
  it("announces both wrong-answer feedback and hint once for QuizCard without clobbering", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const l = lesson([quiz], "Endpoints snap when close.");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() =>
      root!.render(
        <LiveAnnouncerProvider>
          <LessonPanel
            lessons={[l]}
            active={l.id}
            stepIdx={0}
            onSelect={() => {}}
            onNext={() => {}}
            onBack={() => {}}
          />
        </LiveAnnouncerProvider>,
      ),
    );
    const assertive = container.querySelector(
      '[data-live-announcer="assertive"]',
    )!;
    click(button(container, "3"));
    act(() => vi.advanceTimersByTime(40));
    expect(assertive.textContent).toBe(
      "Not quite. Try again. Hint: Endpoints snap when close.",
    );
  });

  it("announces both wrong-answer feedback and hint once for live estimate-1 guess numeric step with zero local role=alert", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const estimateLesson = LESSONS.find((l) => l.id === "estimate-1")!;
    expect(estimateLesson).toBeDefined();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() =>
      root!.render(
        <LiveAnnouncerProvider>
          <LessonPanel
            lessons={[estimateLesson]}
            active={estimateLesson.id}
            stepIdx={0}
            onSelect={() => {}}
            onNext={() => {}}
            onBack={() => {}}
          />
        </LiveAnnouncerProvider>,
      ),
    );
    const assertive = container.querySelector(
      '[data-live-announcer="assertive"]',
    )!;
    const numericCard = container.querySelector("section.numeric-card")!;
    type(container, "5");
    click(button(container, "Submit"));
    expect(numericCard.querySelector('[role="alert"]')).toBeNull();
    act(() => vi.advanceTimersByTime(40));
    expect(assertive.textContent).toBe(
      `Not quite. Try again. Hint: ${estimateLesson.steps[0]!.hint}`,
    );
  });
});
