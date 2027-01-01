import { NextResponse } from "next/server";
import { joinSession } from "@/lib/classroom/store";
import { readSmallBody } from "@/lib/classroom/http";
import {
  createSlidingWindowRateLimiter,
  getClientIp,
  parsePositiveIntEnv,
} from "@/lib/classroom/rateLimit";

export const dynamic = "force-dynamic";

const DEFAULT_JOIN_RATE_LIMIT_MAX = 5;
const joinRateLimiter = createSlidingWindowRateLimiter({
  windowMs: 60_000,
  maxRequests: DEFAULT_JOIN_RATE_LIMIT_MAX,
  maxKeys: 2000,
});

/** Student joins: POST { code, studentId, name } → { studentId, name, lesson }. */
export async function POST(req: Request): Promise<NextResponse> {
  const parsed = await readSmallBody(req);
  if ("error" in parsed) {
    return NextResponse.json(
      { error: parsed.error },
      { status: parsed.status },
    );
  }
  const b = parsed.value;
  const clientIp = getClientIp(req);
  const maxNewJoins = parsePositiveIntEnv(
    "HANDLAB_JOIN_RATE_LIMIT_MAX",
    DEFAULT_JOIN_RATE_LIMIT_MAX,
  );
  const result = await joinSession(b.code, b.studentId, b.name, {
    checkNewStudentLimit: () =>
      joinRateLimiter.check(
        `${clientIp}:${String(b.code)}`,
        Date.now(),
        maxNewJoins,
      ),
  });
  if (!result.ok) {
    const headers =
      result.retryAfterSec !== undefined
        ? { "retry-after": String(result.retryAfterSec) }
        : undefined;
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers },
    );
  }
  return NextResponse.json({
    studentId: result.student.id,
    name: result.student.name,
    lesson: result.session.lesson,
  });
}
