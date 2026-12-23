import type { Progress } from "./types";

/**
 * The record for a student who has just passed the checks of step `stepIdx`
 * (0-based) in a lesson of `steps` steps.
 *
 * `done` and `score` describe the whole lesson — that is how the Courses tab
 * and the teacher's roster read them. They used to be `true` / `1` for any
 * step, so the first quiz of a three-step lesson marked it finished.
 *
 * `stepIdx` is the furthest step reached and never moves backwards: a student
 * who revisits an earlier step keeps the record, and the course it unlocked.
 */
export function progressAt(
  lessonId: string,
  steps: number,
  stepIdx: number,
  previous: Progress | undefined,
  hintsUsed: number,
  now = Date.now(),
): Progress {
  const lastIdx = Math.max(steps - 1, 0);
  const reached = Math.max(stepIdx, previous?.stepIdx ?? -1);
  const done = reached >= lastIdx;
  return {
    lessonId,
    stepIdx: reached,
    done,
    score: done ? 1 : Math.min(1, (reached + 1) / (lastIdx + 1)),
    updatedAt: now,
    hintsUsed,
  };
}

/**
 * The upload for a revealed hint. A hint says nothing about how far the
 * student got, so it keeps the step, done and score of `latest` and only
 * carries the new hint count — overwriting them reported a finished lesson
 * as not done.
 */
export function progressWithHints(
  lessonId: string,
  latest: Progress | undefined,
  hintsUsed: number,
  now = Date.now(),
): Progress {
  return {
    lessonId,
    stepIdx: latest?.stepIdx ?? 0,
    done: latest?.done ?? false,
    score: latest?.score ?? 0,
    updatedAt: now,
    hintsUsed,
  };
}
