import { NextResponse } from "next/server";
import { sanitizeLesson } from "@/lib/lessons/validation";
import { updateSessionLesson, verifySessionHost } from "@/lib/classroom/store";
import { MAX_LESSON_BODY_BYTES, readJsonBody } from "@/lib/classroom/http";
import {
  createRateLimiter,
  getClientIp,
  isJsonContentType,
  isSameOrigin,
} from "@/lib/classroom/guards";
import type { Lesson } from "@/lib/lessons/types";

export const dynamic = "force-dynamic";

const lessonRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  maxKeys: 1000,
});

/**
 * Teacher switches the assigned lesson on a live class:
 * POST ?code=… with x-host-token header and body { lesson } -> { ok: true, lesson }.
 * Rejects cross-origin, burst, non-JSON, and unauthenticated requests before
 * buffering the request body, and validates authorized lesson payloads once.
 */
export async function POST(req: Request): Promise<NextResponse> {
  if (!isSameOrigin(req)) {
    return NextResponse.json(
      { error: "updating a class lesson must come from the teacher desk" },
      { status: 403 },
    );
  }

  const rate = lessonRateLimiter.check(getClientIp(req));
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "too many lesson update requests — try again shortly" },
      {
        status: 429,
        headers: { "retry-after": String(rate.retryAfterSec) },
      },
    );
  }

  if (!isJsonContentType(req)) {
    return NextResponse.json(
      { error: "content-type must be application/json" },
      { status: 415 },
    );
  }

  const url = new URL(req.url);
  const code =
    url.searchParams.get("code")?.trim() ||
    req.headers.get("x-class-code")?.trim() ||
    "";
  const token = req.headers.get("x-host-token")?.trim() ?? "";
  const auth = await verifySessionHost(code, token);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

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
    const sanitized = sanitizeLesson(payload.lesson);
    if (!sanitized) {
      return NextResponse.json(
        { error: "assigned lesson JSON failed validation" },
        { status: 400 },
      );
    }
    lesson = sanitized;
  }

  const result = await updateSessionLesson(auth.code, token, lesson);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ ok: true, lesson: result.lesson });
}
