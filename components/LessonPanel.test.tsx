// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Lesson, Progress } from "../lib/lessons/types";
import * as checks from "../lib/lessons/checks";
import type { SceneSnap } from "../lib/lessons/checks";
import LessonPanel, { getVisibleStepIndexes } from "./LessonPanel";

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

  it("shows the resume step and score", () => {
    const markup = renderPanel({
      lessonId: lesson.id,
      stepIdx: 1,
      done: true,
      score: 0.75,
      updatedAt: 1,
    });

    expect(markup).toContain("Resume · Step 2");
    expect(markup).toContain('role="progressbar"');
    expect(markup).toContain('aria-valuenow="75"');
    expect(markup).toContain("75%");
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

    it("moves focus to the revealed hint text after Show hint and to the ghost status banner after Show me", () => {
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

      const showMeBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Show me",
      ) as HTMLButtonElement;
      showMeBtn.focus();
      expect(document.activeElement).toBe(showMeBtn);

      act(() => {
        showMeBtn.click();
      });

      expect(onShowSolution).toHaveBeenCalledTimes(1);
      const ghostBanner = container.querySelector(
        'p[role="status"]',
      ) as HTMLParagraphElement;
      expect(ghostBanner).not.toBeNull();
      expect(ghostBanner.textContent).toContain("Solution ghost showing");
      expect(ghostBanner.getAttribute("tabindex")).toBe("-1");
      expect(document.activeElement).toBe(ghostBanner);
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
      const nextBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Next",
      ) as HTMLButtonElement;

      backBtn.focus();
      expect(document.activeElement).toBe(backBtn);

      act(() => {
        backBtn.click();
      });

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
      const nextBtn = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Next",
      ) as HTMLButtonElement;

      backBtn.focus();
      act(() => {
        backBtn.click();
      });

      const stepHeading = [...container.querySelectorAll("h3")].find(
        (h) => h.textContent === "Step 1",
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
        (h) => h.textContent === "Step 2",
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
        (h) => h.textContent === "Step 3",
      ) as HTMLHeadingElement;
      expect(nextBtn2.disabled).toBe(true);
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
