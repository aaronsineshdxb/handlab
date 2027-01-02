import type { Lesson } from "../lessons/types";

/** One joined student. `id` is generated client-side (UUID) and persisted
 *  in localStorage so a page reload rejoins as the same student. */
export interface ClassStudent {
  id: string;
  name: string;
  joinedAt: number;
  updatedAt: number;
  /** Per-lesson progress, keyed by lesson id (same Progress shape the lab
   *  stores locally, plus hint usage). */
  progress: Record<string, ClassProgressEntry>;
}

export interface ClassProgressEntry {
  lessonId: string;
  stepIdx: number;
  done: boolean;
  score: number;
  updatedAt: number;
  hintsUsed?: number;
}

/** Lightweight lesson summary stored inside `<code>.json` so hot-path
 *  session reads and writes never touch the full immutable Lesson JSON. */
export interface ClassLessonMeta {
  id: string;
  title: string;
}

/** A hosted class. Mutable roster state lives in `<code>.json`; when a
 *  lesson is assigned, its immutable JSON lives in `<code>.lesson.json`.
 *  `code` is the join capability, `token` gates teacher-only operations. */
export interface ClassSession {
  code: string;
  token: string;
  createdAt: number;
  closed: boolean;
  /** Summary of the assigned lesson persisted in `<code>.json`. Optional
   *  only so legacy single-file records with inline `lesson` stay assignable. */
  lessonMeta?: ClassLessonMeta | null;
  /** Legacy inline lesson payload (read-only backward compatibility for
   *  pre-split `<code>.json` files, or hydrated on joinSession return). */
  lesson?: Lesson | null;
  students: Record<string, ClassStudent>;
}

/* ---------- API payloads ---------- */

export interface HostResponse {
  code: string;
  token: string;
}

export interface JoinResponse {
  studentId: string;
  name: string;
  lesson: Lesson | null;
}

/** Teacher-side roster snapshot: what GET /api/class/state returns. */
export interface ClassState {
  code: string;
  closed: boolean;
  createdAt: number;
  lesson: ClassLessonMeta | null;
  students: ClassStudent[];
}

/** Student-facing class snapshot: what GET /api/class/student-state returns.
 *  Deliberately omits teacher token and roster/other students' names. */
export interface StudentClassState {
  closed: boolean;
  lessonMeta: ClassLessonMeta | null;
  lesson: Lesson | null;
}

export const MAX_CLASS_NAME_LENGTH = 40;
export const MAX_STUDENTS = 60;
/** Progress records kept per student. A client may post an entry for any
 *  lesson id, so the map needs a ceiling — otherwise one student can grow
 *  the session file without bound (and every later write re-reads and
 *  rewrites the whole file). */
export const MAX_PROGRESS_ENTRIES = 50;
/** Ceilings for the counts a student's progress upload may carry. */
export const MAX_PROGRESS_STEP = 10_000;
export const MAX_HINTS = 10_000;
/** Session files on disk at once (live + closed records awaiting TTL sweep);
 *  caps disk use since POST /api/class/host needs no auth. */
export const MAX_SESSIONS = 100;
