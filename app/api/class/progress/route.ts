import { NextResponse } from "next/server";
import { getLessonMeta, recordProgress } from "@/lib/classroom/store";
import { readSmallBody } from "@/lib/classroom/http";
import { createRateLimiter } from "@/lib/classroom/guards";

export const dynamic = "force-dynamic";

// Keyed per student only: a whole class usually shares one school IP, so an IP
// limit would refuse real scores.
const studentLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  maxKeys: 2_000,
});

/** Student progress upload: POST { code, studentId, entry }. Best-effort
 *  from the client; still validated and rate-limited here. Piggybacks the
 *  current assigned lessonId and closed status so clients detect switches
 *  immediately. */
export async function POST(req: Request): Promise<NextResponse> {
  const parsed = await readSmallBody(req);
  if ("error" in parsed) {
    return NextResponse.json(
      { error: parsed.error },
      { status: parsed.status },
    );
  }

  const b = parsed.value;
  if (
    typeof b.code === "string" &&
    typeof b.studentId === "string" &&
    b.code.length > 0 &&
    b.code.length <= 16 &&
    b.studentId.length > 0 &&
    b.studentId.length <= 64
  ) {
    const studentRate = studentLimiter.check(`${b.code}:${b.studentId}`);
    if (!studentRate.allowed) {
      return NextResponse.json(
        { error: "too many progress updates — try again shortly" },
        {
          status: 429,
          headers: { "retry-after": String(studentRate.retryAfterSec) },
        },
      );
    }
  }

  const result = await recordProgress(b.code, b.studentId, b.entry);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const lessonId = getLessonMeta(result.session)?.id ?? null;
  return NextResponse.json({
    ok: true,
    lessonId,
    closed: result.session.closed,
  });
}
