// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import QuizCard, { QuizSuccessToast } from "./QuizCard";
import { LiveAnnouncerProvider } from "./LiveAnnouncer";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
  vi.useRealTimers();
});

describe("QuizSuccessToast", () => {
  it("renders a decorative success toast without generic aria-label", () => {
    const markup = renderToStaticMarkup(createElement(QuizSuccessToast));

    expect(markup).toContain('class="quiz-success-toast"');
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).not.toContain('aria-label="Quiz success toast"');
    expect(markup).toContain("Nice!");
    expect(markup.match(/class="quiz-confetti/g)).toHaveLength(6);
  });
});

describe("QuizCard focus and aria-disabled behavior", () => {
  it("keeps focus on the chosen option with aria-disabled=true, blocks repeat submission, and announces status", () => {
    vi.useFakeTimers();
    const onAnswer = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <LiveAnnouncerProvider>
          <QuizCard
            question="What is 2 + 2?"
            options={["3", "4", "5"]}
            answerIndex={1}
            onAnswer={onAnswer}
          />
        </LiveAnnouncerProvider>,
      );
    });

    const buttons = [
      ...container.querySelectorAll(".quiz-card__option"),
    ] as HTMLButtonElement[];
    const correctBtn = buttons[1]!;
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

    act(() => {
      vi.advanceTimersByTime(40);
    });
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

describe("QuizCard accessibility", () => {
  it("renders non-color wrong/correct cues and re-announces repeated wrong attempts", () => {
    vi.useFakeTimers();
    const onAnswer = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <LiveAnnouncerProvider>
          <QuizCard
            question="2 + 2?"
            options={["3", "4"]}
            answerIndex={1}
            hint="Count on your fingers."
            onAnswer={onAnswer}
          />
        </LiveAnnouncerProvider>,
      );
    });

    const buttons =
      container.querySelectorAll<HTMLButtonElement>(".quiz-card__option");
    const assertive = container.querySelector(
      '[data-live-announcer="assertive"]',
    )!;
    const polite = container.querySelector('[data-live-announcer="polite"]')!;

    // First wrong click
    act(() => {
      buttons[0]!.click();
    });
    expect(buttons[0]!.className).toContain("is-wrong");
    expect(buttons[0]!.textContent).toContain("Incorrect: 3");
    expect(buttons[0]!.querySelector("svg")).not.toBeNull();
    expect(container.querySelector(".quiz-card__hint")).toBeNull();
    expect(container.querySelector(".step-feedback--bad")?.textContent).toBe(
      "Not quite. Try again.",
    );
    expect(assertive.textContent).toBe("");
    act(() => {
      vi.advanceTimersByTime(40);
    });
    expect(assertive.textContent).toBe(
      "Not quite. Try again. Hint: Count on your fingers.",
    );

    // Second identical wrong click clears first, then re-queues
    act(() => {
      buttons[0]!.click();
    });
    expect(assertive.textContent).toBe("");
    act(() => {
      vi.advanceTimersByTime(40);
    });
    expect(assertive.textContent).toBe(
      "Not quite. Try again. Hint: Count on your fingers.",
    );

    // Correct click shows CheckIcon and announces politely
    act(() => {
      buttons[1]!.click();
    });
    expect(buttons[1]!.className).toContain("is-correct");
    expect(buttons[1]!.querySelector("svg")).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(40);
    });
    expect(polite.textContent).toBe("Correct! Great job.");
  });
});
