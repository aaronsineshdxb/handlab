"use client";

import { useEffect, useState } from "react";
import { CheckIcon, CloseXIcon } from "./icons";
import { useStatusAnnouncer } from "./LiveAnnouncer";

export interface QuizCardProps {
  question: string;
  options: string[];
  answerIndex: number;
  hint?: string;
  onAnswer: (answerIndex: number) => void;
}

export function QuizSuccessToast() {
  return (
    <div className="quiz-success-toast" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => (
        <span
          key={index}
          className="quiz-confetti"
          aria-hidden="true"
        />
      ))}
      <span>Nice!</span>
    </div>
  );
}

export default function QuizCard({
  question,
  options,
  answerIndex,
  hint,
  onAnswer,
}: QuizCardProps) {
  const [selected, setSelected] = useState<number | null>(null);
  const [correct, setCorrect] = useState(false);
  const { announce } = useStatusAnnouncer();

  useEffect(() => {
    setSelected(null);
    setCorrect(false);
  }, [question, answerIndex]);

  const chooseAnswer = (index: number) => {
    if (correct) return;
    setSelected(index);
    const isCorrect = index === answerIndex;
    setCorrect(isCorrect);
    if (isCorrect) {
      announce("Correct! Great job.", "polite");
    } else {
      announce(
        hint ? `Not quite. Try again. Hint: ${hint}` : "Not quite. Try again.",
        "assertive",
      );
    }
    onAnswer(index);
  };

  return (
    <section className="quiz-card" aria-label="Quiz">
      <div className="quiz-card__head">
        <p className="quiz-card__q">{question}</p>
        {correct && <QuizSuccessToast />}
      </div>
      <div
        role="group"
        aria-label={`Answers for ${question}`}
        className="quiz-card__options"
      >
        {options.map((option, index) => {
          const isSelected = selected === index;
          const isAnswer = index === answerIndex;
          const isCorrectOption = correct && isAnswer;
          const isWrongOption = !correct && isSelected;
          const stateClass = isCorrectOption
            ? " is-correct"
            : isWrongOption
              ? " is-wrong"
              : "";
          return (
            <button
              key={`${option}-${index}`}
              type="button"
              className={"btn ghost quiz-card__option" + stateClass}
              aria-disabled={correct || undefined}
              aria-pressed={isSelected}
              onClick={() => chooseAnswer(index)}
            >
              <span className="quiz-card__option-text">
                {isWrongOption && <span className="sr-only">Incorrect: </span>}
                {option}
              </span>
              {isWrongOption && (
                <span className="quiz-card__option-icon" aria-hidden="true">
                  <CloseXIcon size={14} aria-hidden="true" />
                </span>
              )}
              {isCorrectOption && (
                <span className="quiz-card__option-icon" aria-hidden="true">
                  <CheckIcon size={14} aria-hidden="true" />
                </span>
              )}
            </button>
          );
        })}
      </div>
      {correct && (
        <div className="quiz-card__feedback--good">
          Correct! Great job.
        </div>
      )}
      {!correct && selected !== null && (
        <div className="quiz-card__feedback--bad">
          Not quite. Try again.
          {hint && <div className="quiz-card__hint">Hint: {hint}</div>}
        </div>
      )}
    </section>
  );
}
