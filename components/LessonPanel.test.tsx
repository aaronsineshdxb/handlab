// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Lesson, Progress } from "../lib/lessons/types";
import * as checks from "../lib/lessons/checks";
import type { SceneSnap } from "../lib/lessons/checks";
import LessonPanel, {
  describeCheck,
  getVisibleStepIndexes,
  matchesLevelMode,
  type LessonLevelMode,
} from "./LessonPanel";
import { LiveAnnouncerProvider } from "./LiveAnnouncer";
import { LESSONS } from "../lib/lessons/lessons.geometry";
import { PLAYLISTS } from "../lib/lessons/playlists";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const emptySnap: SceneSnap = { objects: [], chains: [], quizAnswers: {} };

const lesson: Lesson = {
  id: "lesson-1",
  title: "Lesson 1",
  level: "intro",
  objectives: ["Learn the basics"],
  steps: [
    {
      id: "step-1",
      title: "First step",
      prompt: "Complete the first step.",
      level: "intro",
      checks: [],
    },
    {
      id: "step-2",
      title: "Second step",
      prompt: "Complete the second step.",
      level: "intro",
      checks: [],
    },
    {
      id: "step-3",
      title: "Advanced step",
      prompt: "Complete the advanced step.",
      level: "advanced",
      checks: [],
    },
  ],
};

const noStepsLesson: Lesson = {
  ...lesson,
  steps: [],
};

const numericLesson: Lesson = {
  id: "numeric-lesson",
  title: "Numeric Lesson",
  level: "intro",
  objectives: ["Type the value"],
  steps: [
    {
      id: "type-1",
      title: "Type the volume",
      prompt: "Type the prism's volume.",
      level: "intro",
      checks: [
        {
          kind: "numeric",
          question: "Volume in m³?",
          answer: 12,
          tolerance: 0.5,
        },
      ],
    },
    {
      id: "type-2",
      title: "Second step",
      prompt: "Complete the second step.",
      level: "intro",
      checks: [],
    },
  ],
};

function renderPanel(progress?: Progress): string {
  return renderToStaticMarkup(
    <LessonPanel
      lessons={[lesson]}
      active={lesson.id}
      stepIdx={0}
      progress={progress}
      onSelect={() => {}}
      onNext={() => {}}
      onBack={() => {}}
    />,
  );
}

function renderNumericPanel(progress?: Progress): string {
  return renderToStaticMarkup(
    <LessonPanel
      lessons={[numericLesson]}
      active={numericLesson.id}
      stepIdx={0}
      progress={progress}
      onSelect={() => {}}
      onNext={() => {}}
      onBack={() => {}}
    />,
  );
}

describe("LessonPanel rendering", () => {
  it("renders safely for a lesson with no steps", () => {
    const markup = renderToStaticMarkup(
      <LessonPanel
        lessons={[noStepsLesson]}
        active={noStepsLesson.id}
        stepIdx={0}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );

    expect(markup).toContain("Objectives");
    expect(markup).toContain(
      "No steps are available for this lesson at the selected level.",
    );
    expect(markup).not.toContain("Step 1");
    expect(markup.match(/<button[^>]*disabled=""/g)).toHaveLength(2);
  });

  it("renders course playlist titles as h3 without skipping heading levels", () => {
    const markup = renderToStaticMarkup(
      <LessonPanel
        lessons={[lesson]}
        active={null}
        stepIdx={0}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
        view="courses"
        playlists={[
          { id: "pl-1", title: "Foundations Course", lessonIds: [lesson.id] },
        ]}
      />,
    );

    expect(markup).toContain(
      '<h3 class="solid-math__h lesson-playlist__title">Foundations Course</h3>',
    );
    expect(markup).not.toContain("<h4");
  });

  it("displays Easy and Advanced level labels instead of raw intro IDs", () => {
    const advancedLesson: Lesson = {
      ...lesson,
      id: "lesson-2",
      title: "Advanced Solids",
      level: "advanced",
    };
    const markup = renderToStaticMarkup(
      <LessonPanel
        lessons={[lesson, advancedLesson]}
        active={null}
        stepIdx={0}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );

    expect(markup).toContain("Lesson 1 · Easy");
    expect(markup).toContain("Advanced Solids · Advanced");
    expect(markup).not.toContain("Lesson 1 · intro");
  });

  it("formats place-count checks with human-readable shape labels", () => {
    expect(
      describeCheck({ kind: "place-count", shape: "cube", count: 3 }),
    ).toBe("Place 3 × Cube");
    expect(
      describeCheck({ kind: "place-count", shape: "prism", count: 2 }),
    ).toBe("Place 2 × Rect prism");
    expect(
      describeCheck({ kind: "place-count", shape: "hexPrism", count: 1 }),
    ).toBe("Place 1 × Hex prism");
  });
});

describe("LessonPanel level modes", () => {
  it("filters step indexes by level", () => {
    expect(getVisibleStepIndexes(lesson, "intro")).toEqual([0, 1]);
    expect(getVisibleStepIndexes(lesson, "advanced")).toEqual([2]);
    expect(getVisibleStepIndexes(lesson, "both")).toEqual([0, 1, 2]);
  });

  it("returns an empty visible index list for a nonempty lesson with no matching steps", () => {
    const introOnlyLesson = {
      ...lesson,
      steps: lesson.steps.filter(({ level }) => level === "intro"),
    };

    expect(introOnlyLesson.steps).not.toHaveLength(0);
    expect(getVisibleStepIndexes(introOnlyLesson, "advanced")).toEqual([]);
  });

  it("shows an accessible pressed state for each level mode", () => {
    const markup = renderPanel();
    const levelModeGroup = markup.match(
      /<div[^>]*role="group" aria-label="Lesson level mode"[^>]*>([\s\S]*?)<\/div>/,
    )?.[1];

    expect(levelModeGroup).toBeDefined();
    expect(levelModeGroup?.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(levelModeGroup?.match(/aria-pressed="false"/g)).toHaveLength(2);
    expect(levelModeGroup).toMatch(/aria-pressed="false"[\s\S]*?Easy/);
    expect(levelModeGroup).toMatch(/aria-pressed="false"[\s\S]*?Advanced/);
    expect(levelModeGroup).toMatch(/aria-pressed="true"[\s\S]*?Both/);
  });
});

describe("LessonPanel progress", () => {
  it("does not show progress metadata without stored progress", () => {
    const markup = renderPanel();

    expect(markup).not.toContain("Resume · Step");
    expect(markup).not.toContain('role="progressbar"');
  });

  it("shows Completed when progress.done is true", () => {
    const markup = renderPanel({
      lessonId: lesson.id,
      stepIdx: 1,
      done: true,
      score: 0.75,
      updatedAt: 1,
    });

    expect(markup).toContain("Completed");
    expect(markup).not.toContain("Resume · Step");
    expect(markup).toContain('role="progressbar"');
    expect(markup).toContain('aria-valuenow="75"');
    expect(markup).toContain("75%");
  });

  it("shows Step X of Y while actively working on the saved step", () => {
    const markup = renderPanel({
      lessonId: lesson.id,
      stepIdx: 0,
      done: false,
      score: 0.33,
      updatedAt: 1,
    });

    expect(markup).toContain("Step 1 of 3");
    expect(markup).not.toContain("Resume · Step");
    expect(markup).not.toContain("Completed");
  });

  it("shows Resume · Step N only when returning to a different saved step", () => {
    const markup = renderPanel({
      lessonId: lesson.id,
      stepIdx: 1,
      done: false,
      score: 0.5,
      updatedAt: 1,
    });

    expect(markup).toContain("Resume · Step 2");
    expect(markup).not.toContain("Completed");
  });
});

describe("LessonPanel completion summary card", () => {
  const secondLesson: Lesson = {
    id: "lesson-2",
    title: "Measure & Close",
    level: "intro",
    objectives: ["Close a loop"],
    steps: [
      {
        id: "m1",
        title: "Close a triangle",
        prompt: "Close a triangle.",
        level: "intro",
        checks: [],
      },
    ],
  };

  let root: Root | null = null;
  let container: HTMLElement | null = null;

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    root = null;
    container = null;
  });

  it("replaces disabled Next with a Lesson Complete summary card and invokes Next lesson / Back to lessons", () => {
    const onSelect = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <LessonPanel
          lessons={[lesson, secondLesson]}
          active={lesson.id}
          stepIdx={2}
          progress={{
            lessonId: lesson.id,
            stepIdx: 2,
            done: true,
            score: 1,
            updatedAt: 1,
          }}
          progressAll={{
            [lesson.id]: {
              lessonId: lesson.id,
              stepIdx: 2,
              done: true,
              score: 1,
              updatedAt: 1,
            },
          }}
          playlists={[
            {
              id: "core",
              title: "Geometry Core",
              lessonIds: [lesson.id, secondLesson.id],
            },
          ]}
          onSelect={onSelect}
          onNext={() => {}}
          onBack={() => {}}
        />,
      );
    });

    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.find((b) => b.textContent === "Next")).toBeUndefined();
    const summary = container.querySelector("section.lesson-complete");
    expect(summary).not.toBeNull();
    expect(summary?.textContent).toContain("Lesson 1 complete");
    expect(summary?.textContent).toContain("100%");

    const nextLessonBtn = buttons.find(
      (b) => b.textContent === "Next lesson: Measure & Close",
    ) as HTMLButtonElement;
    expect(nextLessonBtn).toBeDefined();
    expect(nextLessonBtn.disabled).toBe(false);

    act(() => {
      nextLessonBtn.click();
    });
    expect(onSelect).toHaveBeenCalledWith(secondLesson.id);

    const backToLessonsBtn = buttons.find(
      (b) => b.textContent === "Back to lessons",
    ) as HTMLButtonElement;
    expect(backToLessonsBtn).toBeDefined();
    act(() => {
      backToLessonsBtn.click();
    });
    expect(onSelect).toHaveBeenCalledWith(lesson.id);
  });

  it("gates Next lesson inside ordered courses when progressAll has not unlocked it", () => {
    const markup = renderToStaticMarkup(
      <LessonPanel
        lessons={[lesson, secondLesson]}
        active={lesson.id}
        stepIdx={2}
        progressAll={{}}
        playlists={[
          {
            id: "core",
            title: "Geometry Core",
            lessonIds: [lesson.id, secondLesson.id],
          },
        ]}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );

    const nextLessonBtn = markup.match(
      /<button[^>]*>Next lesson: Measure &amp; Close<\/button>/,
    )?.[0];
    expect(nextLessonBtn).toBeDefined();
    expect(nextLessonBtn).toContain('disabled=""');
  });

  it("announces lesson completion once through LiveAnnouncer without stealing focus and transfers focus on Next lesson / Back to lessons", () => {
    vi.useFakeTimers();
    const gatedLesson: Lesson = {
      id: "gated-1",
      title: "Gated Shapes",
      level: "intro",
      objectives: ["Place a cube"],
      steps: [
        {
          id: "g1",
          title: "Place a cube",
          prompt: "Place one cube.",
          level: "intro",
          checks: [{ kind: "place-count", shape: "cube", count: 1 }],
        },
      ],
    };

    const doneSnap: SceneSnap = {
      objects: [{ s: "cube" }],
      chains: [],
      quizAnswers: {},
    };

    let setSnapOuter!: (s: SceneSnap) => void;
    function Harness() {
      const [active, setActive] = useState<string | null>(gatedLesson.id);
      const [stepIdx, setStepIdx] = useState(0);
      const [snap, setSnap] = useState<SceneSnap>(emptySnap);
      setSnapOuter = setSnap;
      return (
        <LiveAnnouncerProvider>
          <button id="keep-focus-btn" type="button">
            Keep focus
          </button>
          <LessonPanel
            lessons={[gatedLesson, secondLesson]}
            active={active}
            stepIdx={stepIdx}
            snap={snap}
            onSelect={(id) => {
              setActive((cur) => (cur === id ? null : id));
              setStepIdx(0);
            }}
            onNext={setStepIdx}
            onBack={setStepIdx}
          />
        </LiveAnnouncerProvider>
      );
    }

    try {
      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => {
        root!.render(<Harness />);
      });

      const keepFocusBtn =
        container.querySelector<HTMLButtonElement>("#keep-focus-btn")!;
      keepFocusBtn.focus();
      expect(document.activeElement).toBe(keepFocusBtn);

      // Complete the final step -> emits one polite announcement without moving focus
      act(() => {
        setSnapOuter(doneSnap);
      });
      act(() => {
        vi.advanceTimersByTime(40);
      });

      const polite = container.querySelector('[data-live-announcer="polite"]');
      expect(polite?.textContent).toBe("Gated Shapes complete. Score: 100%.");
      expect(document.activeElement).toBe(keepFocusBtn);

      // Activate Next lesson -> moves focus to the new lesson's step heading
      const nextLessonBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Next lesson: Measure & Close",
      ) as HTMLButtonElement;
      nextLessonBtn.focus();
      act(() => {
        nextLessonBtn.click();
      });

      const stepHeading = [...container.querySelectorAll("h3")].find(
        (h) => h.textContent === "Step 1 of 1",
      ) as HTMLHeadingElement;
      expect(stepHeading).toBeDefined();
      expect(document.activeElement).toBe(stepHeading);

      // Activate Back to lessons -> unmounts completion card and moves focus to lesson-list button
      const backToLessonsBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Back to lessons",
      ) as HTMLButtonElement;
      backToLessonsBtn.focus();
      act(() => {
        backToLessonsBtn.click();
      });

      expect(container.querySelector("section.lesson-complete")).toBeNull();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.textContent).toBe(
        "Measure & Close · Easy",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("LessonPanel numeric steps", () => {
  it("blocks Next until the numeric answer is correct", () => {
    const markup = renderNumericPanel();

    expect(markup).toContain('aria-label="Numeric challenge"');
    expect(markup).toContain("Volume in m³?");
    expect(markup).toContain('id="next-blocked"');
    expect(markup).toContain("Answer the question correctly to continue.");
    const nextButton = markup.match(/<button[^>]*>Next<\/button>/)?.[0];
    expect(nextButton).toContain('disabled=""');
  });

  it("unblocks Next once progress marks the numeric step done", () => {
    const markup = renderNumericPanel({
      lessonId: numericLesson.id,
      stepIdx: 0,
      done: true,
      score: 1,
      updatedAt: 1,
    });

    expect(markup).not.toContain('id="next-blocked"');
    const nextButton = markup.match(/<button[^>]*>Next<\/button>/)?.[0];
    expect(nextButton).toBeDefined();
    expect(nextButton?.match(/disabled/g)).toBeNull();
  });
});

describe("LessonPanel hint ladder", () => {
  const hintedLesson: Lesson = {
    id: "hinted-lesson",
    title: "Hinted Lesson",
    level: "intro",
    objectives: [],
    steps: [
      {
        id: "h1",
        title: "Close a triangle",
        prompt: "Close a loop.",
        level: "intro",
        hint: "Endpoints snap when close.",
        checks: [{ kind: "chain-closed", minPoints: 3 }],
      },
    ],
  };

  it("hides the hint text behind a Show hint button before any failure", () => {
    const markup = renderToStaticMarkup(
      <LessonPanel
        lessons={[hintedLesson]}
        active={hintedLesson.id}
        stepIdx={0}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
        snap={emptySnap}
      />,
    );

    expect(markup).toContain("Show hint");
    expect(markup).not.toContain("Hint: Endpoints snap when close.");
  });

  it("keeps the solution ghost gated until an attempt fails", () => {
    const ghostLesson: Lesson = {
      ...hintedLesson,
      steps: [
        {
          ...hintedLesson.steps[0]!,
          solution: {
            version: 1,
            objects: [],
            chains: [
              [
                [0, 0, 0],
                [1, 0, 0],
                [1, 1, 0],
              ],
            ],
          },
        },
      ],
    };
    const markup = renderToStaticMarkup(
      <LessonPanel
        lessons={[ghostLesson]}
        active={ghostLesson.id}
        stepIdx={0}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
        snap={emptySnap}
      />,
    );

    expect(markup).toContain("Show hint");
    expect(markup).not.toContain("Show me");
  });

  describe("focus transitions", () => {
    let root: Root | null = null;
    let container: HTMLElement | null = null;

    afterEach(() => {
      act(() => {
        root?.unmount();
      });
      container?.remove();
      root = null;
      container = null;
    });

    it("moves focus to the revealed hint text after Show hint and toggles Show me / Hide guide inline", () => {
      const ghostLesson: Lesson = {
        ...hintedLesson,
        steps: [
          {
            ...hintedLesson.steps[0]!,
            solution: {
              version: 1,
              objects: [],
              chains: [
                [
                  [0, 0, 0],
                  [1, 0, 0],
                  [1, 1, 0],
                ],
              ],
            },
          },
        ],
      };

      const onShowSolution = vi.fn(() => true);
      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);

      act(() => {
        root!.render(
          <LessonPanel
            lessons={[ghostLesson]}
            active={ghostLesson.id}
            stepIdx={0}
            onSelect={() => {}}
            onNext={() => {}}
            onBack={() => {}}
            onShowSolution={onShowSolution}
            snap={emptySnap}
          />,
        );
      });

      const showHintBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Show hint",
      ) as HTMLButtonElement;
      showHintBtn.focus();
      expect(document.activeElement).toBe(showHintBtn);

      act(() => {
        showHintBtn.click();
      });

      const hintParagraph = [...container.querySelectorAll("p")].find((p) =>
        p.textContent?.includes("Hint: Endpoints snap when close."),
      ) as HTMLParagraphElement;
      expect(hintParagraph).toBeDefined();
      expect(hintParagraph.getAttribute("tabindex")).toBe("-1");
      expect(document.activeElement).toBe(hintParagraph);

      const guideBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Show me",
      ) as HTMLButtonElement;
      guideBtn.focus();
      expect(document.activeElement).toBe(guideBtn);
      expect(guideBtn.getAttribute("aria-pressed")).toBe("false");

      act(() => {
        guideBtn.click();
      });

      expect(onShowSolution).toHaveBeenCalledTimes(1);
      expect(onShowSolution).toHaveBeenLastCalledWith(
        JSON.stringify(ghostLesson.steps[0]!.solution),
      );
      expect(guideBtn.textContent).toBe("Hide guide");
      expect(guideBtn.getAttribute("aria-pressed")).toBe("true");
      expect(document.activeElement).toBe(guideBtn);
      expect(container.textContent).not.toContain("Solution ghost showing");

      act(() => {
        guideBtn.click();
      });

      expect(onShowSolution).toHaveBeenCalledTimes(2);
      expect(onShowSolution).toHaveBeenLastCalledWith(null);
      expect(guideBtn.textContent).toBe("Show me");
      expect(guideBtn.getAttribute("aria-pressed")).toBe("false");
    });

    it("moves focus from Back to Next when returning to an unblocked first step", () => {
      function Harness() {
        const [stepIdx, setStepIdx] = useState(1);
        return (
          <LessonPanel
            lessons={[lesson]}
            active={lesson.id}
            stepIdx={stepIdx}
            onSelect={() => {}}
            onNext={setStepIdx}
            onBack={setStepIdx}
          />
        );
      }

      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => {
        root!.render(<Harness />);
      });

      const backBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Back",
      ) as HTMLButtonElement;

      backBtn.focus();
      expect(document.activeElement).toBe(backBtn);

      act(() => {
        backBtn.click();
      });

      const nextBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Next",
      ) as HTMLButtonElement;
      expect(backBtn.disabled).toBe(true);
      expect(nextBtn.disabled).toBe(false);
      expect(document.activeElement).toBe(nextBtn);
    });

    it("falls back from Back to the step heading when returning to a blocked first step", () => {
      function Harness() {
        const [stepIdx, setStepIdx] = useState(1);
        return (
          <LessonPanel
            lessons={[numericLesson]}
            active={numericLesson.id}
            stepIdx={stepIdx}
            onSelect={() => {}}
            onNext={setStepIdx}
            onBack={setStepIdx}
          />
        );
      }

      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => {
        root!.render(<Harness />);
      });

      const backBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Back",
      ) as HTMLButtonElement;

      backBtn.focus();
      act(() => {
        backBtn.click();
      });

      const nextBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Next",
      ) as HTMLButtonElement;
      const stepHeading = [...container.querySelectorAll("h3")].find(
        (h) => h.textContent === "Step 1 of 2",
      ) as HTMLHeadingElement;
      expect(backBtn.disabled).toBe(true);
      expect(nextBtn.disabled).toBe(true);
      expect(stepHeading.getAttribute("tabindex")).toBe("-1");
      expect(document.activeElement).toBe(stepHeading);
    });

    it("moves focus from Next to the step heading when advancing to a blocked or final step", () => {
      const blockedSecondStepLesson: Lesson = {
        id: "blocked-step-2",
        title: "Blocked Step 2",
        level: "intro",
        objectives: [],
        steps: [
          {
            id: "s1",
            title: "Start",
            prompt: "Continue.",
            level: "intro",
            checks: [],
          },
          {
            id: "s2",
            title: "Blocked middle",
            prompt: "Place a cube.",
            level: "intro",
            checks: [{ kind: "place-count", shape: "cube", count: 1 }],
          },
          {
            id: "s3",
            title: "Final step",
            prompt: "All done.",
            level: "intro",
            checks: [],
          },
        ],
      };

      function Harness({ startIdx }: { startIdx: number }) {
        const [stepIdx, setStepIdx] = useState(startIdx);
        return (
          <LessonPanel
            lessons={[blockedSecondStepLesson]}
            active={blockedSecondStepLesson.id}
            stepIdx={stepIdx}
            onSelect={() => {}}
            onNext={setStepIdx}
            onBack={setStepIdx}
            snap={startIdx === 1 ? undefined : emptySnap}
          />
        );
      }

      // Case 1: Next leads to a blocked step
      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => {
        root!.render(<Harness startIdx={0} />);
      });

      const nextBtn1 = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Next",
      ) as HTMLButtonElement;
      nextBtn1.focus();
      act(() => {
        nextBtn1.click();
      });

      const step2Heading = [...container.querySelectorAll("h3")].find(
        (h) => h.textContent === "Step 2 of 3",
      ) as HTMLHeadingElement;
      expect(nextBtn1.disabled).toBe(true);
      expect(step2Heading.getAttribute("tabindex")).toBe("-1");
      expect(document.activeElement).toBe(step2Heading);

      // Case 2: Next leads to the final step
      act(() => {
        root!.unmount();
      });
      root = createRoot(container);
      act(() => {
        root!.render(<Harness startIdx={1} />);
      });

      const nextBtn2 = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Next",
      ) as HTMLButtonElement;
      nextBtn2.focus();
      act(() => {
        nextBtn2.click();
      });

      const step3Heading = [...container.querySelectorAll("h3")].find(
        (h) => h.textContent === "Step 3 of 3",
      ) as HTMLHeadingElement;
      expect(nextBtn2.isConnected).toBe(false);
      expect(step3Heading.getAttribute("tabindex")).toBe("-1");
      expect(document.activeElement).toBe(step3Heading);
    });
  });

  describe("memoization", () => {
    it("skips re-rendering and evalCheck on unrelated parent updates when callbacks are stable", () => {
      const sceneLesson: Lesson = {
        ...lesson,
        id: "scene-check-lesson",
        steps: [
          {
            id: "step-place",
            title: "Place a cube",
            prompt: "Place at least one cube.",
            level: "intro",
            checks: [{ kind: "place-count", shape: "cube", count: 1 }],
          },
        ],
      };
      let host: HTMLDivElement | null = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      const stableLessons = [sceneLesson];
      const onSelect = vi.fn();
      const evalSpy = vi.spyOn(checks, "evalCheck");
      let bumpParent: (() => void) | null = null;

      function Harness() {
        const [tick, setTick] = useState(0);
        const [stepIdx, setStepIdx] = useState(0);
        bumpParent = () => setTick((t) => t + 1);
        return (
          <div data-tick={tick}>
            <LessonPanel
              lessons={stableLessons}
              active={sceneLesson.id}
              stepIdx={stepIdx}
              onSelect={onSelect}
              onNext={setStepIdx}
              onBack={setStepIdx}
              snap={emptySnap}
            />
          </div>
        );
      }

      try {
        act(() => {
          root.render(<Harness />);
        });
        expect(evalSpy).toHaveBeenCalledTimes(1);

        for (let i = 0; i < 5; i++) {
          act(() => {
            bumpParent?.();
          });
        }
        expect(evalSpy).toHaveBeenCalledTimes(1);
      } finally {
        evalSpy.mockRestore();
        act(() => root.unmount());
        host.remove();
        host = null;
      }
    });
  });
});

describe("LessonPanel level filtering and recovery", () => {
  let root: Root | null = null;
  let container: HTMLElement | null = null;

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    root = null;
    container = null;
  });

  it("filters Lessons and Courses lists by levelMode and displays filtered counts", () => {
    const easyLessonsMarkup = renderToStaticMarkup(
      <LessonPanel
        lessons={LESSONS}
        active={null}
        stepIdx={0}
        levelMode="intro"
        playlists={PLAYLISTS}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );
    expect(easyLessonsMarkup).toContain("Showing 2 Easy lessons");
    expect(easyLessonsMarkup).toContain("Shapes 101");
    expect(easyLessonsMarkup).toContain("Measure &amp; Close");
    expect(easyLessonsMarkup).not.toContain("Volume Thinking");
    expect(easyLessonsMarkup).not.toContain("Angle Hunt");
    expect(easyLessonsMarkup).not.toContain("Estimate Then Verify");

    const easyCoursesMarkup = renderToStaticMarkup(
      <LessonPanel
        lessons={LESSONS}
        active={null}
        stepIdx={0}
        view="courses"
        levelMode="intro"
        playlists={PLAYLISTS}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );
    expect(easyCoursesMarkup).toContain("Showing 1 Easy course");
    expect(easyCoursesMarkup).toContain("Geometry Core");
    expect(easyCoursesMarkup).not.toContain("Geometry Advanced");

    const advCoursesMarkup = renderToStaticMarkup(
      <LessonPanel
        lessons={LESSONS}
        active={null}
        stepIdx={0}
        view="courses"
        levelMode="advanced"
        playlists={PLAYLISTS}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );
    expect(advCoursesMarkup).toContain("Showing 1 Advanced course");
    expect(advCoursesMarkup).toContain("Geometry Advanced");
    expect(advCoursesMarkup).not.toContain("Geometry Core");

    expect(matchesLevelMode(LESSONS[0]!, "intro")).toBe(true);
    expect(matchesLevelMode(LESSONS[3]!, "intro")).toBe(false);
    expect(matchesLevelMode(LESSONS[3]!, "both")).toBe(true);
  });

  it("preserves controlled levelMode across remounts", () => {
    const modes: LessonLevelMode[] = [];
    const onLevelModeChange = (mode: LessonLevelMode): void => {
      modes.push(mode);
    };

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <LessonPanel
          lessons={LESSONS}
          active={null}
          stepIdx={0}
          onSelect={() => {}}
          onNext={() => {}}
          onBack={() => {}}
          onLevelModeChange={onLevelModeChange}
        />,
      );
    });

    const easyBtn = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[aria-label="Lesson level mode"] button',
      ),
    ].find((b) => b.textContent === "Easy");
    expect(easyBtn).toBeDefined();
    act(() => {
      easyBtn!.click();
    });
    expect(modes).toEqual(["intro"]);

    // Simulate drawer close (unmount) and reopen (remount) with lifted state.
    act(() => {
      root!.unmount();
    });
    root = createRoot(container);
    act(() => {
      root!.render(
        <LessonPanel
          lessons={LESSONS}
          active={null}
          stepIdx={0}
          levelMode={modes[0]}
          onLevelModeChange={onLevelModeChange}
          onSelect={() => {}}
          onNext={() => {}}
          onBack={() => {}}
        />,
      );
    });

    const easyBtnAfter = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[aria-label="Lesson level mode"] button',
      ),
    ].find((b) => b.textContent === "Easy");
    expect(easyBtnAfter?.getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Showing 2 Easy lessons");
  });

  it("matches progress header and step heading totals when filtered", () => {
    const introMarkup = renderToStaticMarkup(
      <LessonPanel
        lessons={[lesson]}
        active={lesson.id}
        stepIdx={0}
        levelMode="intro"
        progress={{
          lessonId: lesson.id,
          stepIdx: 0,
          done: false,
          score: 0.5,
          updatedAt: 1,
        }}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );
    expect(introMarkup.match(/Step 1 of 2/g)).toHaveLength(2);
    expect(introMarkup).not.toContain("Step 1 of 3");

    const advMarkup = renderToStaticMarkup(
      <LessonPanel
        lessons={[lesson]}
        active={lesson.id}
        stepIdx={2}
        levelMode="advanced"
        progress={{
          lessonId: lesson.id,
          stepIdx: 2,
          done: false,
          score: 0.5,
          updatedAt: 1,
        }}
        onSelect={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );
    expect(advMarkup.match(/Step 1 of 1/g)).toHaveLength(2);
    expect(advMarkup).not.toContain("Step 1 of 3");
  });

  it("shows an inline recovery card with one-click actions when zero steps match", () => {
    function Harness({ initialMode }: { initialMode: LessonLevelMode }) {
      const [mode, setMode] = useState<LessonLevelMode>(initialMode);
      const [stepIdx, setStepIdx] = useState(0);
      return (
        <LessonPanel
          lessons={LESSONS}
          active="angles-adv"
          stepIdx={stepIdx}
          levelMode={mode}
          onLevelModeChange={setMode}
          onSelect={() => {}}
          onNext={setStepIdx}
          onBack={setStepIdx}
        />
      );
    }

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(<Harness initialMode="intro" />);
    });

    const recovery = container.querySelector("section.lesson-recovery");
    expect(recovery).not.toBeNull();
    expect(recovery?.textContent).toContain(
      "Angle Hunt only has Advanced steps.",
    );

    const switchBothBtn = [...recovery!.querySelectorAll("button")].find(
      (b) => b.textContent === "Switch to Both",
    ) as HTMLButtonElement;
    expect(switchBothBtn).toBeDefined();

    act(() => {
      switchBothBtn.click();
    });

    expect(container.querySelector("section.lesson-recovery")).toBeNull();
    expect(container.textContent).toContain("Step 1 of 3");
    expect(container.textContent).toContain("Make a right angle");

    // Switch back to Easy and recover via "Show Advanced steps"
    const easyBtn = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[aria-label="Lesson level mode"] button',
      ),
    ].find((b) => b.textContent === "Easy")!;
    act(() => {
      easyBtn.click();
    });

    const showAdvBtn = [
      ...container.querySelectorAll<HTMLButtonElement>(
        "section.lesson-recovery button",
      ),
    ].find((b) => b.textContent === "Show Advanced steps")!;
    expect(showAdvBtn).toBeDefined();
    act(() => {
      showAdvBtn.click();
    });

    expect(container.querySelector("section.lesson-recovery")).toBeNull();
    expect(container.textContent).toContain("Step 1 of 3");
  });
});

describe("LessonPanel embedded focused view", () => {
  const secondLesson: Lesson = {
    id: "lesson-2",
    title: "Measure & Close",
    level: "intro",
    objectives: ["Close a loop"],
    steps: [
      {
        id: "m1",
        title: "Close a triangle",
        prompt: "Close a triangle.",
        level: "intro",
        checks: [],
      },
    ],
  };

  let root: Root | null = null;
  let container: HTMLElement | null = null;

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    root = null;
    container = null;
  });

  it("renders mutually exclusive browse and active views and returns focus to the selected lesson button", () => {
    function Harness() {
      const [active, setActive] = useState<string | null>(null);
      const [stepIdx, setStepIdx] = useState(0);
      return (
        <LessonPanel
          embedded
          lessons={[lesson, secondLesson]}
          active={active}
          stepIdx={stepIdx}
          playlists={[
            {
              id: "core",
              title: "Geometry Core",
              lessonIds: [lesson.id, secondLesson.id],
            },
          ]}
          onSelect={(id) => {
            setActive((cur) => (cur === id ? null : id));
            setStepIdx(0);
          }}
          onNext={setStepIdx}
          onBack={setStepIdx}
        />
      );
    }

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root!.render(<Harness />);
    });

    // Browse view shows filters and catalog, not active lesson.
    expect(
      container.querySelector('[aria-label="Lesson level mode"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[aria-label="Browse mode"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('nav[aria-label="Lesson list"]'),
    ).not.toBeNull();
    expect(container.textContent).not.toContain("All lessons");

    // Select secondLesson.
    const lesson2Btn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Measure & Close"),
    ) as HTMLButtonElement;
    expect(lesson2Btn).toBeDefined();
    act(() => {
      lesson2Btn.click();
    });

    // Focused active-lesson view hides filters/catalog and shows All lessons + 0% ring + Objectives + Step 1.
    expect(
      container.querySelector('[aria-label="Lesson level mode"]'),
    ).toBeNull();
    expect(container.querySelector('[aria-label="Browse mode"]')).toBeNull();
    expect(container.querySelector('nav[aria-label="Lesson list"]')).toBeNull();
    const allLessonsBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("All lessons"),
    ) as HTMLButtonElement;
    expect(allLessonsBtn).toBeDefined();
    expect(
      container
        .querySelector('[role="progressbar"]')
        ?.getAttribute("aria-valuenow"),
    ).toBe("0");
    expect(container.textContent).toContain("Measure & Close");
    expect(container.textContent).toContain("Objectives");
    expect(container.textContent).toContain("Step 1 of 1");

    // Clicking All lessons clears active lesson and returns focus to Measure & Close button.
    allLessonsBtn.focus();
    act(() => {
      allLessonsBtn.click();
    });

    const restoredLesson2Btn = [...container.querySelectorAll("button")].find(
      (b) => b.textContent?.includes("Measure & Close"),
    ) as HTMLButtonElement;
    expect(restoredLesson2Btn).toBeDefined();
    expect(document.activeElement).toBe(restoredLesson2Btn);

    // Re-open Measure & Close (single unblocked step shows Back to lessons) and verify focus return from Back to lessons too.
    act(() => {
      restoredLesson2Btn.click();
    });
    const backToLessonsBtn = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Back to lessons",
    ) as HTMLButtonElement;
    expect(backToLessonsBtn).toBeDefined();
    backToLessonsBtn.focus();
    act(() => {
      backToLessonsBtn.click();
    });

    const restoredAgain = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Measure & Close"),
    ) as HTMLButtonElement;
    expect(restoredAgain).toBeDefined();
    expect(document.activeElement).toBe(restoredAgain);
  });
});
