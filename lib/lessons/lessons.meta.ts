import type { Lesson } from "./types";

export type LessonMeta = Pick<Lesson, "id" | "title" | "level">;

export const LESSON_META: readonly LessonMeta[] = [
  { id: "shapes-101", title: "Shapes 101", level: "intro" },
  { id: "measure-lines", title: "Measure & Close", level: "intro" },
  { id: "volume-adv", title: "Volume Thinking", level: "advanced" },
  { id: "angles-adv", title: "Angle Hunt", level: "advanced" },
  { id: "estimate-1", title: "Estimate Then Verify", level: "advanced" },
];
