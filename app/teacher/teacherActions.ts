import { hostClass } from "../../lib/classroom/client";
import { LESSONS } from "../../lib/lessons/lessons.geometry";
import type { Lesson } from "../../lib/lessons/types";
import { sanitizeLesson } from "../../lib/lessons/validation";
import type { BannerError, Hosting } from "./LiveClassDesk";

export type ImportLessonResult =
  { ok: true; lesson: Lesson } | { ok: false; error: BannerError };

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
      error: {
        message: "That file isn't valid JSON.",
        recovery: "Export a lesson JSON file from the lab and try again.",
      },
    };
  }
  try {
    const sanitized = sanitizeLesson(parsed);
    if (!sanitized) {
      return {
        ok: false,
        error: {
          message: "Lesson JSON failed validation.",
          recovery: "Check that the file matches the HandLab lesson format.",
        },
      };
    }
    return { ok: true, lesson: sanitized };
  } catch {
    return {
      ok: false,
      error: { message: "Could not validate the selected lesson file." },
    };
  }
}
