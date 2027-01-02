import type { Lesson } from "../lessons/types";
import type {
  ClassLessonMeta,
  ClassProgressEntry,
  ClassState,
  HostResponse,
  JoinResponse,
  StudentClassState,
} from "./types";

/**
 * Browser-side classroom API. All endpoints are same-origin (/api/class/*),
 * which the CSP's connect-src 'self' already allows. Student identity is a
 * UUID persisted in localStorage — no accounts, no server-side auth.
 */

const CLASS_KEY = "handlab.class.v1";
const STUDENT_KEY = "handlab.student.v1";

/** The joined-class state the lab persists across reloads. */
export interface JoinState {
  code: string;
  studentId: string;
  name: string;
  lessonId: string;
}

function randomStudentId(): string {
  const uuid =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  // Store API expects [a-zA-Z0-9_-]{8,64}
  return uuid.replace(/-/g, "");
}

export function getStudentId(): string {
  try {
    const existing = localStorage.getItem(STUDENT_KEY);
    if (existing) return existing;
    const id = randomStudentId();
    localStorage.setItem(STUDENT_KEY, id);
    return id;
  } catch {
    return randomStudentId();
  }
}

export function loadJoinState(): JoinState | null {
  try {
    const raw = localStorage.getItem(CLASS_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const s = parsed as Partial<JoinState>;
    if (
      typeof s.code !== "string" ||
      typeof s.studentId !== "string" ||
      typeof s.name !== "string" ||
      typeof s.lessonId !== "string"
    )
      return null;
    return s as JoinState;
  } catch {
    return null;
  }
}

export function saveJoinState(state: JoinState): void {
  try {
    localStorage.setItem(CLASS_KEY, JSON.stringify(state));
  } catch {
    /* private mode */
  }
}

export function clearJoinState(): void {
  try {
    localStorage.removeItem(CLASS_KEY);
  } catch {
    /* ignore */
  }
}

async function postJson<T>(
  url: string,
  body: unknown,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      data && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : `request failed (${res.status})`;
    const issues =
      data &&
      typeof data === "object" &&
      "issues" in data &&
      Array.isArray((data as { issues: unknown }).issues)
        ? (data as { issues: unknown[] }).issues
        : undefined;
    // Status attached so callers can tell a definitive answer (404 unknown,
    // 410 ended) from a network blip.
    throw Object.assign(new Error(message), {
      status: res.status,
      ...(issues ? { issues } : {}),
    });
  }
  return data as T;
}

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

export async function joinClass(
  code: string,
  name: string,
): Promise<JoinResponse> {
  const studentId = getStudentId();
  const data = await postJson<JoinResponse>("/api/class/join", {
    code,
    studentId,
    name,
  });
  return { ...data, studentId };
}

/** Waits between upload attempts: rides out a Wi-Fi blip of under a minute. */
// The last wait outlasts the server's one-minute progress limit.
const PROGRESS_RETRY_MS = [2_000, 10_000, 30_000, 60_000];

export interface ProgressResponse {
  ok: true;
  lessonId?: string | null;
  closed?: boolean;
}

export interface PostProgressCallbacks {
  /** Called when the server definitively rejects the upload with 404 or 410,
   *  or reports `closed: true` in the response payload. */
  onClassEnded?: (status: number) => void;
  /** Called when the server reports a different active lessonId than the
   *  uploaded entry's lessonId (including null when the lesson was cleared). */
  onLessonMismatch?: (serverLessonId: string | null) => void;
}

/** Fire-and-forget progress upload. A dropped connection or a server error is
 *  retried, since each step is only uploaded once; the server keeps the best
 *  record, so a late retry cannot undo a newer one. Definitive 404/410
 *  responses and piggybacked lesson mismatches notify optional callbacks. */
export function postProgress(
  code: string,
  studentId: string,
  entry: ClassProgressEntry,
  callbacks?: PostProgressCallbacks,
  attempt = 0,
): void {
  postJson<ProgressResponse>("/api/class/progress", {
    code,
    studentId,
    entry,
  })
    .then((res) => {
      if (!res || typeof res !== "object") return;
      if (res.closed === true) {
        callbacks?.onClassEnded?.(410);
        return;
      }
      if (
        "lessonId" in res &&
        res.lessonId !== undefined &&
        res.lessonId !== entry.lessonId
      ) {
        callbacks?.onLessonMismatch?.(res.lessonId);
      }
    })
    .catch((err: { status?: number }) => {
      if (err.status === 404 || err.status === 410) {
        callbacks?.onClassEnded?.(err.status);
        return;
      }
      const refused =
        err.status !== undefined && err.status < 500 && err.status !== 429;
      const wait = PROGRESS_RETRY_MS[attempt];
      if (refused || wait === undefined) return;
      setTimeout(
        () => postProgress(code, studentId, entry, callbacks, attempt + 1),
        wait,
      );
    });
}

export type StudentStateFetchResult =
  | { modified: true; state: StudentClassState; etag: string | null }
  | { modified: false; etag: string | null };

export async function fetchStudentState(
  code: string,
  etag?: string | null,
  signal?: AbortSignal,
): Promise<StudentStateFetchResult> {
  const headers: Record<string, string> = {};
  if (etag) headers["if-none-match"] = etag;
  const res = await fetch(
    `/api/class/student-state?code=${encodeURIComponent(code)}`,
    {
      headers,
      cache: "no-store",
      ...(signal ? { signal } : {}),
    },
  );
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
  return {
    modified: true,
    state: data as StudentClassState,
    etag: responseEtag,
  };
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
  return postJson<UpdateLessonResponse>(
    `/api/class/lesson?code=${encodeURIComponent(code)}`,
    { lesson },
    { "x-host-token": token },
  );
}
