import { NextResponse } from "next/server";
import { studentState } from "@/lib/classroom/store";

export const dynamic = "force-dynamic";

/** Read-only student class sync: GET ?code=… → { closed, lessonMeta, lesson }
 *  (or 304 Not Modified when If-None-Match matches the current ETag). */
export async function GET(req: Request): Promise<NextResponse> {
  const url = new URL(req.url);
  const result = await studentState(
    url.searchParams.get("code"),
    req.headers.get("if-none-match"),
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  if (!result.modified) {
    return new NextResponse(null, {
      status: 304,
      headers: {
        ETag: result.etag,
        "Cache-Control": "no-cache",
      },
    });
  }
  return new NextResponse(JSON.stringify(result.state), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      ETag: result.etag,
      "Cache-Control": "no-cache",
    },
  });
}
