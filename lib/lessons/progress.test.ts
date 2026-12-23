import { describe, expect, it } from "vitest";
import type { Progress } from "./types";
import { progressAt, progressWithHints } from "./progress";

const record = (stepIdx: number, done: boolean, score: number): Progress => ({
  lessonId: "L",
  stepIdx,
  done,
  score,
  updatedAt: 1,
  hintsUsed: 0,
});

describe("progressAt", () => {
  it("is only done on the last step, and scores the fraction of the lesson", () => {
    expect(progressAt("L", 3, 0, undefined, 0, 7)).toEqual({
      ...record(0, false, 1 / 3),
      updatedAt: 7,
    });
    expect(progressAt("L", 3, 1, undefined, 0).score).toBeCloseTo(2 / 3);
    expect(progressAt("L", 3, 2, undefined, 0)).toMatchObject({
      done: true,
      score: 1,
    });
  });

  it("is finished by the only step of a single-step lesson", () => {
    expect(progressAt("L", 1, 0, undefined, 0)).toMatchObject({
      stepIdx: 0,
      done: true,
      score: 1,
    });
  });

  it("never moves backwards when an earlier step is revisited", () => {
    const finished = record(2, true, 1);
    expect(progressAt("L", 3, 0, finished, 1)).toMatchObject({
      stepIdx: 2,
      done: true,
      score: 1,
      hintsUsed: 1,
    });
  });

  it("carries the hint count for the lesson", () => {
    expect(progressAt("L", 2, 0, undefined, 3).hintsUsed).toBe(3);
  });
});

describe("progressWithHints", () => {
  it("keeps how far the student got and only adds the hint", () => {
    const latest = record(1, true, 1);
    expect(progressWithHints("L", latest, 2, 9)).toEqual({
      ...latest,
      hintsUsed: 2,
      updatedAt: 9,
    });
  });

  it("reports a hint before any step was completed as not done", () => {
    expect(progressWithHints("L", undefined, 1)).toMatchObject({
      stepIdx: 0,
      done: false,
      score: 0,
      hintsUsed: 1,
    });
  });
});
