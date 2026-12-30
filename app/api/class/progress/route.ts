import { NextResponse } from "next/server";
import { recordProgress } from "@/lib/classroom/store";
import { readSmallBody } from "@/lib/classroom/http";

export const dynamic = "force-dynamic";

/** Student progress upload: POST { code, studentId, entry }. Best-effort
 *  from the client; still validated fully here. */
export async function POST(req: Request): Promise<NextResponse> {
  const parsed = await readSmallBody(req);
  if ("error" in parsed) {
    return NextResponse.json(
      { error: parsed.error },
      { status: parsed.status },
    );
  }
  const b = parsed.value;
  const result = await recordProgress(b.code, b.studentId, b.entry);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ ok: true });
}
