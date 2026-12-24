import { NextResponse } from "next/server";
import { teacherState } from "@/lib/classroom/store";

export const dynamic = "force-dynamic";

/** Teacher roster poll: GET ?code=… with the host token in a header →
 *  ClassState. The token travels in a header, not the query string: a URL
 *  lands in server access logs, browser history and the Referer header. */
export async function GET(req: Request): Promise<NextResponse> {
  const url = new URL(req.url);
  const result = await teacherState(
    url.searchParams.get("code"),
    req.headers.get("x-host-token") ?? "",
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json(result.state);
}
