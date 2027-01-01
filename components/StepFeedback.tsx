"use client";

import { CheckIcon } from "./icons";

export type StepFeedbackStatus = "correct" | "wrong" | "empty";

export interface StepFeedbackProps {
  status: StepFeedbackStatus;
  id?: string;
  message?: string;
}

const DEFAULT_MESSAGES: Record<StepFeedbackStatus, string> = {
  correct: "Correct! Great job.",
  wrong: "Not quite. Try again.",
  empty: "Enter a number to check your answer.",
};

const STATUS_CLASSES: Record<StepFeedbackStatus, string> = {
  correct: "step-feedback step-feedback--good quiz-card__feedback--good",
  wrong: "step-feedback step-feedback--bad quiz-card__feedback--bad",
  empty: "step-feedback step-feedback--empty",
};

/**
 * Shared inline feedback banner for QuizCard and NumericCard.
 * Announcements are handled by LiveAnnouncer in the parent card so this
 * component intentionally omits local role="alert" / role="status".
 */
export default function StepFeedback({
  status,
  id,
  message,
}: StepFeedbackProps) {
  const text = message ?? DEFAULT_MESSAGES[status];
  return (
    <div id={id} className={STATUS_CLASSES[status]}>
      {status === "correct" && (
        <span className="step-feedback__icon" aria-hidden="true">
          <CheckIcon size={14} aria-hidden="true" />
        </span>
      )}
      <span>{text}</span>
    </div>
  );
}
