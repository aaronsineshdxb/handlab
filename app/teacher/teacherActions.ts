import { hostClass } from "../../lib/classroom/client";
import { LESSONS } from "../../lib/lessons/lessons.geometry";
import type { Lesson } from "../../lib/lessons/types";
import {
  validateLesson,
  type LessonValidationIssue,
} from "../../lib/lessons/validation";
import type { BannerError, Hosting } from "./LiveClassDesk";

export type ImportLessonResult =
  | { ok: true; lesson: Lesson }
  | { ok: false; issues: LessonValidationIssue[] }
  | { ok: false; error: BannerError };

export function resolveLesson(
  importedLesson: Lesson | null,
  lessonChoice: string,
): Lesson | null {
  if (importedLesson) return importedLesson;
  return LESSONS.find(({ id }) => id === lessonChoice) ?? null;
}

export async function startHostedClass(
  importedLesson: Lesson | null,
  lessonChoice: string,
  secret: string,
  hostingKey: string,
): Promise<Hosting> {
  const lesson = resolveLesson(importedLesson, lessonChoice);
  const res = await hostClass(lesson, secret);
  try {
    localStorage.setItem(hostingKey, JSON.stringify(res));
  } catch {
    /* private mode — hosting just won't survive a reload */
  }
  return res;
}

export async function importLessonFile(
  file: File,
): Promise<ImportLessonResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    return {
      ok: false,
      issues: [
        {
          path: "",
          label: "Lesson file",
          reason:
            "Could not read this file as JSON. Check for missing commas or quotes.",
        },
      ],
    };
  }
  try {
    const result = validateLesson(parsed);
    if (!result.ok) {
      return {
        ok: false,
        issues: result.issues,
      };
    }
    return { ok: true, lesson: result.lesson };
  } catch {
    return {
      ok: false,
      error: { message: "Could not validate the selected lesson file." },
    };
  }
}
