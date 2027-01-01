// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveAnnouncerProvider } from "./LiveAnnouncer";
import NumericCard, { type NumericCardProps } from "./NumericCard";

describe("NumericCard", () => {
  it("renders the question as a label bound to the input, plus a submit control", () => {
    const html = renderToStaticMarkup(
      <NumericCard
        question="Volume in m³?"
        answer={12}
        tolerance={0.5}
        onAnswer={() => {}}
      />,
    );
    const labelFor = html.match(
      /<label for="([^"]+)"[^>]*>Volume in m³\?<\/label>/,
    )?.[1];
    expect(labelFor).toBeTruthy();
    expect(html).toContain(`<input id="${labelFor}"`);
    expect(html).toContain("Submit");
  });

  it("associates the input with its visible label for screen readers", () => {
    const html = renderToStaticMarkup(
      <NumericCard question="Q" answer={1} tolerance={0} onAnswer={() => {}} />,
    );
    const labelFor = html.match(/<label for="([^"]+)"[^>]*>Q<\/label>/)?.[1];
    expect(labelFor).toBeTruthy();
    expect(html).toContain(`id="${labelFor}"`);
  });
});

/* Interactive suite: a real DOM so blank/whitespace submits and the
 * wrong-state feedback can be exercised end to end. */
let container: HTMLElement | null = null;
let rendered: ReturnType<typeof createRoot> | null = null;

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function mountNumericCard(answer: number, hint?: string) {
  const onAnswer = vi.fn<(value: number) => void>();
  container = document.createElement("div");
  document.body.append(container);
  rendered = createRoot(container);
  const cardProps: Omit<NumericCardProps, "onAnswer"> = {
    question: "Test numeric?",
    answer,
    tolerance: 0,
    hint,
  };
  act(() => {
    rendered?.render(
      <LiveAnnouncerProvider>
        <NumericCard {...cardProps} onAnswer={onAnswer} />
      </LiveAnnouncerProvider>,
    );
  });
  return {
    onAnswer,
    card: container.querySelector("section.numeric-card") as HTMLElement,
    input: container.querySelector("input") as HTMLInputElement,
    submit: container.querySelector("button") as HTMLButtonElement,
    assertive: container.querySelector(
      '[data-live-announcer="assertive"]',
    ) as HTMLElement,
    polite: container.querySelector(
      '[data-live-announcer="polite"]',
    ) as HTMLElement,
  };
}

/* React suppresses onChange when the DOM value matches its value tracker's
 * lastValue, so route the edit through the native value setter with the
 * tracker reset — the standard way to simulate typing into a controlled
 * React input. */
function fireInput(input: HTMLInputElement, value: string) {
  const setNativeValue = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!;
  const tracker = (
    input as unknown as { _valueTracker?: { setValue(value: string): void } }
  )._valueTracker;
  act(() => {
    setNativeValue.call(input, value);
    tracker?.setValue("");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function fireClick(button: HTMLButtonElement) {
  act(() => {
    button.click();
  });
}

afterEach(() => {
  act(() => {
    rendered?.unmount();
  });
  rendered = null;
  container?.remove();
  container = null;
  vi.useRealTimers();
});

describe("NumericCard grading", () => {
  it("prompts for a number on blank submit without grading wrong or calling onAnswer", () => {
    vi.useFakeTimers();
    const { onAnswer, card, input, submit, assertive } = mountNumericCard(0);
    expect(input.value).toBe("");

    fireClick(submit);

    expect(onAnswer).not.toHaveBeenCalled();
    expect(card.querySelector('[role="alert"]')).toBeNull();
    const feedback = card.querySelector(".step-feedback--empty");
    expect(feedback?.textContent).toBe("Enter a number to check your answer.");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.className).not.toContain("is-wrong");
    expect(card.textContent).not.toContain("Correct! Great job.");
    act(() => vi.advanceTimersByTime(40));
    expect(assertive.textContent).toBe("Enter a number to check your answer.");
    expect(input.disabled).toBe(false);
    expect(submit.disabled).toBe(false);
  });

  it("prompts for a number on whitespace-only submit without grading wrong", () => {
    vi.useFakeTimers();
    const { onAnswer, card, input, submit, assertive } = mountNumericCard(0);

    fireInput(input, " ");
    fireInput(input, "   ");
    fireClick(submit);

    expect(onAnswer).not.toHaveBeenCalled();
    expect(card.querySelector('[role="alert"]')).toBeNull();
    const feedback = card.querySelector(".step-feedback--empty");
    expect(feedback?.textContent).toBe("Enter a number to check your answer.");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.className).not.toContain("is-wrong");
    act(() => vi.advanceTimersByTime(40));
    expect(assertive.textContent).toBe("Enter a number to check your answer.");
    expect(input.disabled).toBe(false);
    expect(submit.disabled).toBe(false);
  });

  it("announces a wrong (but numeric) answer and hint through LiveAnnouncer with aria-describedby linkage and no local role=alert", () => {
    vi.useFakeTimers();
    const { onAnswer, card, input, submit, assertive } = mountNumericCard(
      0,
      "Check the scale.",
    );

    fireInput(input, "7");
    fireClick(submit);

    expect(onAnswer).toHaveBeenCalledWith(7);
    expect(card.querySelector('[role="alert"]')).toBeNull();
    const err = card.querySelector(".step-feedback--bad");
    expect(err).not.toBeNull();
    expect(err?.textContent).toBe("Not quite. Try again.");
    expect(err?.id).toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(err?.id);
    expect(card.textContent).not.toContain("Correct! Great job.");
    act(() => vi.advanceTimersByTime(40));
    expect(assertive.textContent).toBe(
      "Not quite. Try again. Hint: Check the scale.",
    );
  });

  it("keeps focus on the Submit button with aria-disabled=true, readOnly input, and single polite announcement on a correct answer", () => {
    vi.useFakeTimers();
    const { onAnswer, card, input, submit, polite } = mountNumericCard(12);

    fireInput(input, "12");
    submit.focus();
    expect(document.activeElement).toBe(submit);

    fireClick(submit);

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith(12);
    expect(document.activeElement).toBe(submit);
    expect(input.disabled).toBe(false);
    expect(input.readOnly).toBe(true);
    expect(input.getAttribute("aria-disabled")).toBe("true");
    expect(submit.disabled).toBe(false);
    expect(submit.getAttribute("aria-disabled")).toBe("true");

    expect(card.querySelector('[role="status"], [aria-live]')).toBeNull();
    expect(card.querySelector(".step-feedback--good")?.textContent).toContain(
      "Correct! Great job.",
    );
    act(() => vi.advanceTimersByTime(40));
    expect(polite.textContent).toBe("Correct! Great job.");

    // Repeat submission must be blocked by the submit guard.
    fireClick(submit);
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it("keeps focus on the input when submitting a correct answer with Enter", () => {
    const { onAnswer, input } = mountNumericCard(12);

    fireInput(input, "12");
    input.focus();
    expect(document.activeElement).toBe(input);

    act(() => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith(12);
    expect(document.activeElement).toBe(input);
    expect(input.readOnly).toBe(true);
    expect(input.getAttribute("aria-disabled")).toBe("true");

    act(() => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });
});
