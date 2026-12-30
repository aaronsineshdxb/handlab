import { NextResponse } from "next/server";
import { closeSession } from "@/lib/classroom/store";
import { readSmallBody } from "@/lib/classroom/http";

export const dynamic = "force-dynamic";

/** Teacher ends the class: POST { code, token }. Joins and progress posts
 *  are rejected afterwards; the session file remains for records. */
export async function POST(req: Request): Promise<NextResponse> {
  const parsed = await readSmallBody(req);
  if ("error" in parsed) {
    return NextResponse.json(
      { error: parsed.error },
      { status: parsed.status },
    );
  }
  const b = parsed.value;
  const result = await closeSession(b.code, b.token);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ ok: true });
}
