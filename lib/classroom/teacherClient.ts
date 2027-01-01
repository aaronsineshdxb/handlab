import type { Lesson } from "../lessons/types";
import { postJson } from "./postJson";
import type { ClassLessonMeta, ClassState, HostResponse } from "./types";

export async function hostClass(
  lesson: Lesson | null,
  hostSecret: string,
): Promise<HostResponse> {
  return postJson<HostResponse>(
    "/api/class/host",
    { lesson },
    { "x-host-secret": hostSecret.trim() },
  );
}

export type ClassStateFetchResult =
  | { modified: true; state: ClassState; etag: string | null }
  | { modified: false; etag: string | null };

export async function fetchClassState(
  code: string,
  token: string,
  etag?: string | null,
  signal?: AbortSignal,
): Promise<ClassStateFetchResult> {
  const headers: Record<string, string> = {
    // The token rides in a header: a query string would land in server
    // access logs, browser history and the Referer header.
    "x-host-token": token,
  };
  if (etag) headers["if-none-match"] = etag;
  const res = await fetch(`/api/class/state?code=${encodeURIComponent(code)}`, {
    headers,
    cache: "no-store",
    ...(signal ? { signal } : {}),
  });
  const responseEtag = res.headers.get("etag");
  if (res.status === 304) {
    return { modified: false, etag: responseEtag ?? etag ?? null };
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      data && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : `request failed (${res.status})`;
    throw Object.assign(new Error(message), { status: res.status });
  }
  return { modified: true, state: data as ClassState, etag: responseEtag };
}

export async function closeClass(code: string, token: string): Promise<void> {
  await postJson("/api/class/close", { code, token });
}

export interface UpdateLessonResponse {
  ok: true;
  lesson: ClassLessonMeta | null;
}

export async function updateClassLesson(
  code: string,
  token: string,
  lesson: Lesson | null,
): Promise<UpdateLessonResponse> {
  return postJson<UpdateLessonResponse>("/api/class/lesson", {
    code,
    token,
    lesson,
  });
}
