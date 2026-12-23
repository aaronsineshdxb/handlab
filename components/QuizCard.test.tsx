// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import QuizCard, { QuizSuccessToast } from "./QuizCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

describe("QuizSuccessToast", () => {
  it("renders a small success toast with confetti accents", () => {
    const markup = renderToStaticMarkup(createElement(QuizSuccessToast));

    expect(markup).toContain('class="quiz-success-toast"');
    expect(markup).toContain("Nice!");
    expect(markup.match(/class="quiz-confetti/g)).toHaveLength(6);
  });
});

describe("QuizCard focus and aria-disabled behavior", () => {
  it("keeps focus on the chosen option with aria-disabled=true, blocks repeat submission, and announces status", () => {
    const onAnswer = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <QuizCard
          question="What is 2 + 2?"
          options={["3", "4", "5"]}
          answerIndex={1}
          onAnswer={onAnswer}
        />,
      );
    });

    const buttons = [...container.querySelectorAll("button")];
    const correctBtn = buttons[1] as HTMLButtonElement;
    correctBtn.focus();
    expect(document.activeElement).toBe(correctBtn);

    act(() => {
      correctBtn.click();
    });

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith(1);
    expect(document.activeElement).toBe(correctBtn);
    for (const btn of buttons) {
      expect(btn.disabled).toBe(false);
      expect(btn.getAttribute("aria-disabled")).toBe("true");
    }

    const status = container.querySelector('[role="status"]');
    expect(status?.textContent).toContain("Correct! Great job.");

    // Repeat activation on any option must be blocked by the chooseAnswer guard.
    act(() => {
      correctBtn.click();
      buttons[0]?.click();
    });
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });
});
