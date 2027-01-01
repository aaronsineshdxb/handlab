import { postJson } from "./postJson";
import type { ClassProgressEntry, JoinResponse } from "./types";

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
const PROGRESS_RETRY_MS = [2_000, 10_000, 30_000];

/** Fire-and-forget progress upload. A dropped connection or a server error is
 *  retried, since each step is only uploaded once; the server keeps the best
 *  record, so a late retry cannot undo a newer one. Failures stay silent. */
export function postProgress(
  code: string,
  studentId: string,
  entry: ClassProgressEntry,
  attempt = 0,
): void {
  postJson("/api/class/progress", { code, studentId, entry }).catch(
    (err: { status?: number }) => {
      const refused = err.status !== undefined && err.status < 500;
      const wait = PROGRESS_RETRY_MS[attempt];
      if (refused || wait === undefined) return;
      setTimeout(() => postProgress(code, studentId, entry, attempt + 1), wait);
    },
  );
}
