import { NextResponse } from "next/server";
import { joinSession } from "@/lib/classroom/store";
import { readSmallBody } from "@/lib/classroom/http";

export const dynamic = "force-dynamic";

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
  const result = await joinSession(b.code, b.studentId, b.name);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({
    studentId: result.student.id,
    name: result.student.name,
    lesson: result.session.lesson,
  });
}
