import { NextResponse } from "next/server";
import { getLessonMeta, recordProgress } from "@/lib/classroom/store";
import { readSmallBody } from "@/lib/classroom/http";
import {
  getClientIp,
  SlidingWindowRateLimiter,
} from "@/lib/classroom/rateLimit";

export const dynamic = "force-dynamic";

const RATE_LIMIT_WINDOW_MS = 60_000;
const STUDENT_RATE_LIMIT_MAX = 30;
const STUDENT_RATE_LIMIT_MAX_KEYS = 2_000;
const IP_RATE_LIMIT_MAX = 120;
const IP_RATE_LIMIT_MAX_KEYS = 1_000;

const studentLimiter = new SlidingWindowRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequests: STUDENT_RATE_LIMIT_MAX,
  maxKeys: STUDENT_RATE_LIMIT_MAX_KEYS,
});

const ipLimiter = new SlidingWindowRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequests: IP_RATE_LIMIT_MAX,
  maxKeys: IP_RATE_LIMIT_MAX_KEYS,
});

function rateLimitResponse(retryAfterSec: number): NextResponse {
  return NextResponse.json(
    { error: "too many progress updates — try again shortly" },
    {
      status: 429,
      headers: { "retry-after": String(retryAfterSec) },
    },
  );
}

/** Student progress upload: POST { code, studentId, entry }. Best-effort
 *  from the client; still validated and rate-limited here. Piggybacks the
 *  current assigned lessonId and closed status so clients detect switches
 *  immediately. */
export async function POST(req: Request): Promise<NextResponse> {
  const ip = getClientIp(req);
  const ipPeek = ipLimiter.peek(ip);
  if (!ipPeek.allowed) {
    return rateLimitResponse(ipPeek.retryAfterSec);
  }

  const parsed = await readSmallBody(req);
  if ("error" in parsed) {
    const ipRate = ipLimiter.check(ip);
    if (!ipRate.allowed) {
      return rateLimitResponse(ipRate.retryAfterSec);
    }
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
      return rateLimitResponse(studentRate.retryAfterSec);
    }
  }

  const ipRate = ipLimiter.check(ip);
  if (!ipRate.allowed) {
    return rateLimitResponse(ipRate.retryAfterSec);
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
