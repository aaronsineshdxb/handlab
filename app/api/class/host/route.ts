import { randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { validateLesson } from "@/lib/lessons/validation";
import { hostSession } from "@/lib/classroom/store";
import { MAX_LESSON_BODY_BYTES, readJsonBody } from "@/lib/classroom/http";

// Classroom sessions live on the server's filesystem (see lib/classroom/
// store.ts), so route handlers must never be statically optimized.
export const dynamic = "force-dynamic";

const STARTUP_SECRET_KEY = Symbol.for("handlab.hostSecret");
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 10;
const RATE_LIMIT_MAX_KEYS = 1000;

const rateLimitHits = new Map<string, number[]>();

function getOrCreateStartupSecret(): string {
  const g = globalThis as Record<symbol, string | undefined>;
  if (!g[STARTUP_SECRET_KEY]) {
    const secret = randomBytes(16).toString("hex");
    g[STARTUP_SECRET_KEY] = secret;
    console.log(
      `[handlab] Teacher host passcode (set HANDLAB_HOST_SECRET to override): ${secret}`,
    );
  }
  return g[STARTUP_SECRET_KEY];
}

function getHostSecret(): string {
  const configured = process.env.HANDLAB_HOST_SECRET?.trim();
  if (configured) return configured;
  return getOrCreateStartupSecret();
}

// Print the per-process startup passcode once on server boot when no
// HANDLAB_HOST_SECRET env var is configured.
if (
  process.env.NEXT_PHASE !== "phase-production-build" &&
  process.env.NODE_ENV !== "test" &&
  !process.env.HANDLAB_HOST_SECRET?.trim()
) {
  getOrCreateStartupSecret();
}

function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Fail-closed same-origin check: Host must be present, any Sec-Fetch-Site
 * header must be "same-origin", and either Origin must match Host or
 * Sec-Fetch-Site must equal "same-origin". Students never call this route,
 * and non-browser / cross-site requests without matching origin headers must
 * be rejected.
 */
function isSameOrigin(req: Request): boolean {
  const host = req.headers.get("host")?.trim();
  if (!host) return false;

  const site = req.headers.get("sec-fetch-site")?.trim();
  if (site && site !== "same-origin") return false;

  const origin = req.headers.get("origin")?.trim();
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  return site === "same-origin";
}

function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local";
}

function checkRateLimit(
  ip: string,
  now: number = Date.now(),
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  if (rateLimitHits.size >= RATE_LIMIT_MAX_KEYS && !rateLimitHits.has(ip)) {
    for (const [key, timestamps] of rateLimitHits) {
      const recent = timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) rateLimitHits.delete(key);
      else rateLimitHits.set(key, recent);
    }
    // If still full after pruning expired entries, evict oldest key.
    if (rateLimitHits.size >= RATE_LIMIT_MAX_KEYS) {
      const oldestKey = rateLimitHits.keys().next().value;
      if (oldestKey !== undefined) rateLimitHits.delete(oldestKey);
    }
  }

  const recent = (rateLimitHits.get(ip) ?? []).filter((t) => t > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000),
    );
    rateLimitHits.set(ip, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  rateLimitHits.set(ip, recent);
  return { allowed: true };
}

/** Teacher hosts a class: POST { lesson } → { code, token }. Requires a
 *  same-origin request and the server's teacher host passcode in
 *  x-host-secret. The returned token is kept server-side in the session file
 *  and client-side on the teacher machine only; it gates state/close. */
export async function POST(req: Request): Promise<NextResponse> {
  if (!isSameOrigin(req)) {
    return NextResponse.json(
      { error: "hosting a class must come from the teacher desk" },
      { status: 403 },
    );
  }

  const rate = checkRateLimit(getClientIp(req));
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "too many host requests — try again shortly" },
      {
        status: 429,
        headers: { "retry-after": String(rate.retryAfterSec) },
      },
    );
  }

  const providedSecret = req.headers.get("x-host-secret")?.trim() ?? "";
  if (!providedSecret) {
    return NextResponse.json(
      {
        error:
          "host passcode required — check the server terminal or HANDLAB_HOST_SECRET",
      },
      { status: 401 },
    );
  }
  if (!secretMatches(providedSecret, getHostSecret())) {
    return NextResponse.json(
      {
        error:
          "invalid host passcode — check the server terminal or HANDLAB_HOST_SECRET",
      },
      { status: 401 },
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
    const validated = validateLesson(body.lesson);
    if (!validated.ok) {
      const summary = validated.issues
        .slice(0, 5)
        .map((issue) =>
          issue.label ? `${issue.label}: ${issue.reason}` : issue.reason,
        )
        .join("; ");
      return NextResponse.json(
        {
          error: summary || "Assigned lesson failed validation.",
          issues: validated.issues,
        },
        { status: 400 },
      );
    }
    lesson = validated.lesson;
  }
  const result = await hostSession(lesson);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json(result, { status: 201 });
}
