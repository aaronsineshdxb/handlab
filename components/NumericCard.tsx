"use client";

import { useEffect, useId, useState } from "react";
import FormField from "./bits/FormField";
import { useStatusAnnouncer } from "./LiveAnnouncer";
import StepFeedback from "./StepFeedback";

export interface NumericCardProps {
  question: string;
  answer: number;
  tolerance: number;
  hint?: string;
  /** Fires on every valid numeric submit with the parsed value. */
  onAnswer: (value: number) => void;
}

/** Free numeric quiz card. Grey = placeholder entry, green = inside
 *  tolerance, red = outside. Same surface family as QuizCard. */
export default function NumericCard({
  question,
  answer,
  tolerance,
  hint,
  onAnswer,
}: NumericCardProps) {
  const [value, setValue] = useState("");
  const [state, setState] = useState<"idle" | "empty" | "correct" | "wrong">(
    "idle",
  );
  const feedbackId = useId();
  const { announce } = useStatusAnnouncer();

  useEffect(() => {
    setValue("");
    setState("idle");
  }, [question, answer, tolerance]);

  const wrongAnnouncement = hint
    ? `Not quite. Try again. Hint: ${hint}`
    : "Not quite. Try again.";

  const submit = () => {
    if (state === "correct") return;
    // Blank/whitespace must prompt for a number without grading wrong
    // (Number("") === 0 would otherwise read a 0-answer check as correct).
    if (value.trim() === "") {
      setState("empty");
      announce("Enter a number to check your answer.", "assertive");
      return;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      setState("empty");
      announce("Enter a number to check your answer.", "assertive");
      return;
    }
    const correct = Math.abs(parsed - answer) <= tolerance;
    setState(correct ? "correct" : "wrong");
    announce(
      correct ? "Correct! Great job." : wrongAnnouncement,
      correct ? "polite" : "assertive",
    );
    onAnswer(parsed);
  };

  const locked = state === "correct";
  const stateClass =
    state === "correct" ? " is-correct" : state === "wrong" ? " is-wrong" : "";
  const isWrong = state === "wrong";
  const hasFeedback = state === "wrong" || state === "empty";

  return (
    <section className="numeric-card" aria-label="Numeric challenge">
      <FormField
        label={question}
        labelClassName="numeric-card__q"
        error={null}
        announceError={false}
        invalid={isWrong}
        describedBy={hasFeedback ? feedbackId : undefined}
      >
        {(controlProps) => (
          <div className="numeric-card__row">
            <input
              {...controlProps}
              type="number"
              step="any"
              inputMode="decimal"
              value={value}
              readOnly={locked}
              aria-disabled={locked || undefined}
              aria-label={`Your answer for ${question}`}
              onChange={(e) => {
                if (!locked) {
                  setValue(e.target.value);
                  if (state === "empty") setState("idle");
                }
              }}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              className={"numeric-card__input" + stateClass}
            />
            <button
              type="button"
              className="btn ghost"
              aria-disabled={locked || undefined}
              onClick={submit}
            >
              Submit
            </button>
          </div>
        )}
      </FormField>
      {state !== "idle" && (
        <StepFeedback
          id={hasFeedback ? feedbackId : undefined}
          status={state}
        />
      )}
    </section>
  );
}
