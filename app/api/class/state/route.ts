import { NextResponse } from "next/server";
import {
  computeStateEtag,
  etagMatches,
  teacherState,
} from "@/lib/classroom/store";

export const dynamic = "force-dynamic";

/** Teacher roster poll: GET ?code=… with the host token in a header →
 *  ClassState (or 304 Not Modified when If-None-Match matches the current
 *  ETag). The token travels in a header, not the query string: a URL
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
  const body = JSON.stringify(result.state);
  const etag = computeStateEtag(body);
  if (etagMatches(req.headers.get("if-none-match"), etag)) {
    return new NextResponse(null, {
      status: 304,
      headers: {
        ETag: etag,
        "Cache-Control": "no-cache",
      },
    });
  }
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      ETag: etag,
      "Cache-Control": "no-cache",
    },
  });
}
