import { NextResponse } from "next/server";
import { sanitizeLesson } from "@/lib/lessons/validation";
import { hostSession } from "@/lib/classroom/store";
import { MAX_LESSON_BODY_BYTES, readJsonBody } from "@/lib/classroom/http";

// Classroom sessions live on the server's filesystem (see lib/classroom/
// store.ts), so route handlers must never be statically optimized.
export const dynamic = "force-dynamic";

/**
 * The host endpoint is unauthenticated (the teacher desk has no account), so
 * it must at least be same-origin. Without this, any page the teacher
 * happens to visit could POST cross-site — a simple request needs no
 * preflight — and fill the teacher's disk with session files until the cap
 * locks them out of hosting. Students never call this route, so a
 * cross-origin request here is always unwanted.
 */
function isSameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const host = req.headers.get("host");
      if (host && new URL(origin).host !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Teacher hosts a class: POST { lesson } → { code, token }. The token is
 *  kept server-side in the session file and client-side on the teacher
 *  machine only; it gates the state/close endpoints. */
export async function POST(req: Request): Promise<NextResponse> {
  if (!isSameOrigin(req)) {
    return NextResponse.json(
      { error: "hosting a class must come from the teacher desk" },
      { status: 403 },
    );
  }
  const parsed = await readJsonBody(req, MAX_LESSON_BODY_BYTES, "lesson JSON");
  if ("error" in parsed) {
    return NextResponse.json(
      { error: parsed.error },
      { status: parsed.status },
    );
  }
  const body = parsed.value;
  let lesson = null;
  if (
    body &&
    typeof body === "object" &&
    "lesson" in body &&
    body.lesson !== null
  ) {
    const sanitized = sanitizeLesson(body.lesson);
    if (!sanitized) {
      return NextResponse.json(
        { error: "assigned lesson JSON failed validation" },
        { status: 400 },
      );
    }
    lesson = sanitized;
  }
  const result = hostSession(lesson);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json(result, { status: 201 });
}
