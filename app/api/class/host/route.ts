import { NextResponse } from "next/server";
import { isLesson } from "@/lib/lessons/validation";
import { hostSession } from "@/lib/classroom/store";

// Classroom sessions live on the server's filesystem (see lib/classroom/
// store.ts), so route handlers must never be statically optimized.
export const dynamic = "force-dynamic";

/** Validated lessons are far smaller; this only stops a giant raw body from
 *  being parsed before validation. Other routes take small fixed-shape
 *  bodies, so they rely on their field-level validation instead. */
const MAX_BODY_BYTES = 2_000_000;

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

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/**
 * Read and parse the body with a hard byte cap.
 *
 * A chunked request carries no content-length, so the header guard alone can
 * be bypassed and the whole body is buffered before validation runs. Reading
 * the stream ourselves stops at the cap no matter how the request is framed.
 */
async function readJsonBody(
  req: Request,
  maxBytes: number,
): Promise<{ value: unknown } | { error: string; status: number }> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { error: "lesson JSON too large", status: 413 };
  }
  const body = req.body;
  if (!body) {
    try {
      return { value: await req.json() };
    } catch {
      return { error: "body must be JSON", status: 400 };
    }
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { error: "lesson JSON too large", status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { error: "body must be JSON", status: 400 };
  }
  try {
    return { value: JSON.parse(new TextDecoder().decode(concat(chunks))) };
  } catch {
    return { error: "body must be JSON", status: 400 };
  }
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
  const parsed = await readJsonBody(req, MAX_BODY_BYTES);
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
    if (!isLesson(body.lesson)) {
      return NextResponse.json(
        { error: "assigned lesson JSON failed validation" },
        { status: 400 },
      );
    }
    lesson = body.lesson;
  }
  const result = hostSession(lesson);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json(result, { status: 201 });
}
