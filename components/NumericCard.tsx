"use client";

import { useEffect, useState } from "react";
import { CheckIcon } from "./icons";
import FormField from "./bits/FormField";
import { useStatusAnnouncer } from "./LiveAnnouncer";

export interface NumericCardProps {
  question: string;
  answer: number;
  tolerance: number;
  hint?: string;
  /** Fires on every submit with the parsed value (NaN-guarded upstream). */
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
  const [state, setState] = useState<"idle" | "correct" | "wrong">("idle");
  const { announce } = useStatusAnnouncer();

  useEffect(() => {
    setValue("");
    setState("idle");
  }, [question, answer, tolerance]);

  const wrongAnnouncement = hint
    ? `Not quite — try again. Hint: ${hint}`
    : "Not quite — try again.";

  const submit = () => {
    if (state === "correct") return;
    // Blank/whitespace must grade invalid, not parse as the answer
    // (Number("") === 0 would otherwise read a 0-answer check as correct).
    const parsed = value.trim() === "" ? Number.NaN : Number(value);
    if (!Number.isFinite(parsed)) {
      setState("wrong");
      announce(wrongAnnouncement, "assertive");
      onAnswer(Number.NaN);
      return;
    }
    const correct = Math.abs(parsed - answer) <= tolerance;
    setState(correct ? "correct" : "wrong");
    announce(
      correct ? "Inside tolerance." : wrongAnnouncement,
      correct ? "polite" : "assertive",
    );
    onAnswer(parsed);
  };

  const locked = state === "correct";
  const stateClass =
    state === "correct" ? " is-correct" : state === "wrong" ? " is-wrong" : "";
  const isWrong = state === "wrong";

  return (
    <section className="numeric-card" aria-label="Numeric challenge">
      <FormField
        label={question}
        labelClassName="numeric-card__q"
        error={isWrong ? "Not quite — try again." : null}
        announceError={false}
        errorClassName="quiz-card__feedback--bad"
        invalid={isWrong}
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
                if (!locked) setValue(e.target.value);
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
      {state === "correct" && (
        <p className="m-sub numeric-card__ok">
          <span>Inside tolerance</span>
          <CheckIcon size={13} />
        </p>
      )}
    </section>
  );
}
