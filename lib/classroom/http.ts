/** Request-body handling shared by the classroom route handlers. */

/** Validated lessons are far smaller; this only stops a giant raw body from
 *  being parsed before validation. */
export const MAX_LESSON_BODY_BYTES = 2_000_000;

/** join / progress / close carry a code, an id and a handful of numbers. */
export const MAX_SMALL_BODY_BYTES = 8_000;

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
 * Every classroom route goes through here: field-level validation runs only
 * after the body is parsed, so on its own it caps nothing.
 */
export async function readJsonBody(
  req: Request,
  maxBytes: number,
  what = "request",
): Promise<{ value: unknown } | { error: string; status: number }> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { error: `${what} too large`, status: 413 };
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
        return { error: `${what} too large`, status: 413 };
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

/** The small fixed-shape classroom body (join / progress / close), or the
 *  error response to return for it. */
export async function readSmallBody(
  req: Request,
): Promise<
  { value: Record<string, unknown> } | { error: string; status: number }
> {
  const parsed = await readJsonBody(req, MAX_SMALL_BODY_BYTES);
  if ("error" in parsed) return parsed;
  return { value: (parsed.value ?? {}) as Record<string, unknown> };
}
