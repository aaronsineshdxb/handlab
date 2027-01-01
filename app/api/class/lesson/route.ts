import { NextResponse } from "next/server";
import { isLesson, sanitizeLesson } from "@/lib/lessons/validation";
import { updateSessionLesson } from "@/lib/classroom/store";
import { MAX_LESSON_BODY_BYTES, readJsonBody } from "@/lib/classroom/http";
import type { Lesson } from "@/lib/lessons/types";

export const dynamic = "force-dynamic";

/**
 * Teacher switches the assigned lesson on a live class:
 * POST { code, token, lesson } -> { ok: true, lesson }.
 * Authenticated by the session's host token and bounded by
 * MAX_LESSON_BODY_BYTES.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const parsed = await readJsonBody(req, MAX_LESSON_BODY_BYTES, "lesson JSON");
  if ("error" in parsed) {
    return NextResponse.json(
      { error: parsed.error },
      { status: parsed.status },
    );
  }
  const body = parsed.value;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "body must be a JSON object" },
      { status: 400 },
    );
  }
  const payload = body as Record<string, unknown>;
  if (!("lesson" in payload)) {
    return NextResponse.json(
      { error: "assigned lesson is required" },
      { status: 400 },
    );
  }

  let lesson: Lesson | null = null;
  if (payload.lesson !== null) {
    if (!isLesson(payload.lesson)) {
      return NextResponse.json(
        { error: "assigned lesson JSON failed validation" },
        { status: 400 },
      );
    }
    const sanitized = sanitizeLesson(payload.lesson);
    if (!sanitized) {
      return NextResponse.json(
        { error: "assigned lesson JSON failed validation" },
        { status: 400 },
      );
    }
    lesson = sanitized;
  }

  const result = await updateSessionLesson(payload.code, payload.token, lesson);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ ok: true, lesson: result.lesson });
}
