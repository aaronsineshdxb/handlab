import {
  access,
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import {
  createHash,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { join } from "node:path";
import { CODE_ALPHABET, CODE_LENGTH } from "./constants";
import type { Lesson } from "../lessons/types";
import {
  MAX_CLASS_NAME_LENGTH,
  MAX_HINTS,
  MAX_PROGRESS_ENTRIES,
  MAX_PROGRESS_STEP,
  MAX_SESSIONS,
  MAX_STUDENTS,
  type ClassLessonMeta,
  type ClassProgressEntry,
  type ClassSession,
  type ClassState,
  type ClassStudent,
  type StudentClassState,
} from "./types";

/**
 * File-backed classroom session store.
 *
 * Mutable roster state lives in `<code>.json`; when a lesson is assigned, its
 * immutable JSON is written once to `<code>.lesson.json` so progress updates,
 * teacher polls, and TTL sweeps never serialize or parse lesson geometry.
 * All file I/O runs asynchronously with per-class write serialization.
 * Works under `next dev` / `next start` on a persistent machine (the teacher's
 * classroom laptop); on ephemeral serverless hosts writes fail and hosting
 * reports that plainly instead of pretending.
 */

/** Sessions expire 12 h after creation; prune runs opportunistically on host. */
export const CLASS_TTL_MS = 12 * 60 * 60 * 1000;

/** Debounce window for suppressing redundant disk rewrites when a progress
 *  upload leaves every stored progress field unchanged. */
export const PROGRESS_NOOP_DEBOUNCE_MS = 5_000;

/** Bound concurrent file reads during pruneExpired so large directories do not
 *  exhaust file descriptors. */
const PRUNE_CONCURRENCY = 16;

const LESSON_FILE_SUFFIX = ".lesson.json";

/** Per-class-code write queue: serializes read-modify-write mutations for the
 *  same class code while allowing reads and mutations on different classes to
 *  run concurrently. Completed tails are removed so memory stays bounded. */
const classWriteQueues = new Map<string, Promise<void>>();

async function withClassLock<T>(
  code: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = classWriteQueues.get(code) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => next);
  classWriteQueues.set(code, tail);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (classWriteQueues.get(code) === tail) {
      classWriteQueues.delete(code);
    }
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

// No 0/O/1/I/L/5/S — codes stay unambiguous read aloud on a projector.
export function classDir(): string {
  return (
    process.env.HANDLAB_CLASSROOM_DIR ??
    join(process.cwd(), ".handlab-classroom")
  );
}

function sessionPath(code: string): string {
  return join(classDir(), `${code}.json`);
}

function lessonPath(code: string): string {
  return join(classDir(), `${code}${LESSON_FILE_SUFFIX}`);
}

/** Uniformly random unambiguous class code; collisions retried by the
 *  caller. The alphabet (no 0/O/1/I/L/5/S) keeps codes readable aloud. */
export function newCode(rng?: () => number): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    const idx = rng
      ? Math.min(
          CODE_ALPHABET.length - 1,
          Math.max(0, Math.floor(rng() * CODE_ALPHABET.length)),
        )
      : randomInt(0, CODE_ALPHABET.length);
    code += CODE_ALPHABET[idx];
  }
  return code;
}

/** First names only, control characters stripped, 1..40 chars. */
export function sanitizeName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const stripped = value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .trim()
    .slice(0, MAX_CLASS_NAME_LENGTH);
  return stripped.length > 0 ? stripped : null;
}

function isStudentId(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(value)) return false;
  // The session file is plain JSON, so its maps carry Object.prototype. A
  // student id naming an Object.prototype member ("__proto__", "toString")
  // would either write through to the prototype — losing the student — or
  // read back as an inherited function instead of a student. Real ids are
  // UUIDs, so rejecting those names costs nothing.
  if (Object.hasOwn(Object.prototype, value)) return false;
  return true;
}

/**
 * Write a key without triggering Object.prototype setters.
 *
 * "map[key] = value" on a plain object with a "__proto__" key changes the
 * map's prototype instead of adding an entry, so the record silently
 * disappears. defineProperty writes a plain own data property, so the key is
 * stored exactly as given.
 */
function setOwn(
  map: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(map, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Constant-time token comparison. The token is an unguessable UUIDv4, but a
 *  plain "!==" leaks its bytes through timing and the fix is free. */
function tokenMatches(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function isValidCode(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === CODE_LENGTH &&
    [...value].every((ch) => CODE_ALPHABET.includes(ch))
  );
}

export async function loadSession(code: string): Promise<ClassSession | null> {
  try {
    const raw = await readFile(sessionPath(code), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isSession(parsed)) return null;
    // Enforce TTL on read too — prune-on-host alone would let an expired
    // class keep accepting joins until someone hosts again.
    if (Date.now() - parsed.createdAt > CLASS_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isLessonMeta(value: unknown): value is ClassLessonMeta {
  if (!value || typeof value !== "object") return false;
  const m = value as Partial<ClassLessonMeta>;
  return typeof m.id === "string" && typeof m.title === "string";
}

function isSession(value: unknown): value is ClassSession {
  if (!value || typeof value !== "object") return false;
  const s = value as Partial<ClassSession>;
  return (
    typeof s.code === "string" &&
    typeof s.token === "string" &&
    typeof s.createdAt === "number" &&
    typeof s.closed === "boolean" &&
    (s.lessonMeta === undefined ||
      s.lessonMeta === null ||
      isLessonMeta(s.lessonMeta)) &&
    typeof s.students === "object" &&
    s.students !== null
  );
}

async function writeJsonAtomic(path: string, data: unknown): Promise<boolean> {
  try {
    const dir = classDir();
    await mkdir(dir, { recursive: true });
    // Write-then-rename: a crash mid-write must never leave a torn class
    // file, which would read back as "no class with that code is live"
    // for every student mid-lesson. rename is atomic on POSIX.
    // Unique temp name per write: a shared "${path}.tmp" means two
    // concurrent writers clobber each other — one renames the other's bytes
    // into place, the second rename then fails with ENOENT, and the class
    // reports "classroom storage unavailable" on a perfectly healthy disk.
    const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(data), "utf8");
      await rename(tmp, path);
    } catch (err) {
      try {
        await unlink(tmp);
      } catch {
        /* nothing to clean up */
      }
      throw err;
    }
    return true;
  } catch {
    // Read-only filesystem (e.g. serverless) — hosting is unavailable here.
    return false;
  }
}

async function saveSession(session: ClassSession): Promise<boolean> {
  return writeJsonAtomic(sessionPath(session.code), session);
}

async function saveLesson(code: string, lesson: Lesson): Promise<boolean> {
  return writeJsonAtomic(lessonPath(code), lesson);
}

async function loadLesson(code: string): Promise<Lesson | null> {
  try {
    const raw = await readFile(lessonPath(code), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as Lesson;
  } catch {
    return null;
  }
}

export function getLessonMeta(session: ClassSession): ClassLessonMeta | null {
  if (session.lessonMeta !== undefined) return session.lessonMeta;
  if (session.lesson) {
    return { id: session.lesson.id, title: session.lesson.title };
  }
  return null;
}

async function resolveSessionLesson(
  session: ClassSession,
): Promise<Lesson | null> {
  if (session.lessonMeta === null) return null;
  const fromFile = await loadLesson(session.code);
  if (fromFile) return fromFile;
  return session.lesson ?? null;
}

async function unlinkIfExists(path: string): Promise<boolean> {
  try {
    await unlink(path);
    return true;
  } catch {
    return false;
  }
}

/** Delete both `<code>.json` and `<code>.lesson.json` for a class code. */
export async function deleteSession(code: unknown): Promise<boolean> {
  if (!isValidCode(code)) return false;
  return withClassLock(code, async () => {
    const removedSession = await unlinkIfExists(sessionPath(code));
    const removedLesson = await unlinkIfExists(lessonPath(code));
    return removedSession || removedLesson;
  });
}

async function unlinkIgnoringEnoent(path: string): Promise<boolean> {
  try {
    await unlink(path);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException | null)?.code === "ENOENT";
  }
}

interface ClosedSessionFile {
  sessionPath: string;
  lessonPath: string;
  createdAt: number;
}

/**
 * Opportunistic TTL sweep and disk-cap enforcement; called before hosting a
 * new class.
 *
 * Returns how many non-evictable session files count against the host cap
 * (live sessions plus invalid or unreadable `.json` files). Closed classes do
 * not lock the teacher out of hosting, but total session files on disk are
 * still capped at `MAX_SESSIONS`: when `occupying < MAX_SESSIONS` and
 * `occupying + closedSessions.length` exceeds the target ceiling, the oldest
 * closed sessions (by `createdAt` ascending) are evicted first.
 */
export async function pruneExpired(
  now: number = Date.now(),
  options: { reserveSlot?: boolean } = {},
): Promise<number> {
  let dir: string;
  try {
    dir = classDir();
  } catch {
    return 0;
  }
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return 0;
  }
  const jsonFiles = entries.filter(
    (entry) => entry.endsWith(".json") && !entry.endsWith(LESSON_FILE_SUFFIX),
  );
  let occupying = 0;
  const closedSessions: ClosedSessionFile[] = [];
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < jsonFiles.length) {
      const entry = jsonFiles[cursor++]!;
      const filePath = join(dir, entry);
      const code = entry.slice(0, -".json".length);
      const siblingLessonPath = join(dir, `${code}${LESSON_FILE_SUFFIX}`);
      try {
        const raw = await readFile(filePath, "utf8");
        const parsed: unknown = JSON.parse(raw);
        if (isSession(parsed)) {
          if (now - parsed.createdAt > CLASS_TTL_MS) {
            if (await unlinkIgnoringEnoent(filePath)) {
              await unlinkIfExists(siblingLessonPath);
            } else {
              occupying++;
            }
          } else if (parsed.closed) {
            closedSessions.push({
              sessionPath: filePath,
              lessonPath: siblingLessonPath,
              createdAt: parsed.createdAt,
            });
          } else {
            occupying++;
          }
          continue;
        }
        // Not a valid session (junk or a torn write): it still occupies disk,
        // so it counts toward the cap.
        occupying++;
      } catch (err) {
        // If another request deleted the file concurrently, it no longer
        // occupies disk. Otherwise (corrupt JSON, unreadable file), count it
        // toward the cap so malformed files cannot bypass MAX_SESSIONS.
        if ((err as NodeJS.ErrnoException | null)?.code !== "ENOENT") {
          occupying++;
        }
      }
    }
  };
  const workerCount = Math.min(PRUNE_CONCURRENCY, jsonFiles.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  const maxTotal = options.reserveSlot ? MAX_SESSIONS - 1 : MAX_SESSIONS;
  if (
    occupying < MAX_SESSIONS &&
    occupying + closedSessions.length > maxTotal
  ) {
    closedSessions.sort(
      (a, b) =>
        a.createdAt - b.createdAt || a.sessionPath.localeCompare(b.sessionPath),
    );
    let remainingClosed = closedSessions.length;
    for (const closed of closedSessions) {
      if (occupying + remainingClosed <= maxTotal) break;
      if (await unlinkIgnoringEnoent(closed.sessionPath)) {
        await unlinkIfExists(closed.lessonPath);
        remainingClosed--;
      }
    }
  }
  return occupying;
}

export async function hostSession(
  lesson: Lesson | null,
  rng?: () => number,
): Promise<{ code: string; token: string } | { error: string }> {
  // Evict expired sessions and oldest closed sessions so total files on disk
  // stay strictly below MAX_SESSIONS before writing the new session file.
  const liveSessions = await pruneExpired(Date.now(), { reserveSlot: true });
  const dir = classDir();
  try {
    await mkdir(dir, { recursive: true });
    // Probe writability before committing to a code.
    await writeFile(join(dir, ".probe"), "ok");
  } catch {
    return {
      error:
        "Class hosting is unavailable because this server cannot save class records. Host from a computer running the app with local storage enabled, or ask your IT administrator for help.",
    };
  }
  // Host is the only unauthenticated write endpoint; without a cap, a
  // scripted loop of POSTs fills the teacher machine's disk.
  if (liveSessions >= MAX_SESSIONS) {
    return {
      error: `too many saved classes (limit ${MAX_SESSIONS}) — old class records expire 12 h after they start`,
    };
  }
  for (let attempt = 0; attempt < 50; attempt++) {
    const code = newCode(rng);
    if (
      (await fileExists(sessionPath(code))) ||
      (await fileExists(lessonPath(code)))
    ) {
      continue;
    }
    const token = randomUUID();
    if (lesson !== null && !(await saveLesson(code, lesson))) {
      return { error: "classroom storage unavailable on this host" };
    }
    const session: ClassSession = {
      code,
      token,
      createdAt: Date.now(),
      closed: false,
      lessonMeta: lesson ? { id: lesson.id, title: lesson.title } : null,
      students: {},
    };
    if (!(await saveSession(session))) {
      if (lesson !== null) await unlinkIfExists(lessonPath(code));
      return { error: "classroom storage unavailable on this host" };
    }
    return { code, token };
  }
  return { error: "could not allocate a free class code" };
}

export type JoinResult =
  | {
      ok: true;
      session: ClassSession & { lesson: Lesson | null };
      lesson: Lesson | null;
      student: ClassStudent;
    }
  | { ok: false; status: number; error: string };

export async function joinSession(
  code: unknown,
  studentId: unknown,
  name: unknown,
): Promise<JoinResult> {
  if (!isValidCode(code)) {
    return {
      ok: false,
      status: 400,
      error: "enter the 5-character class code",
    };
  }
  const cleanName = sanitizeName(name);
  if (!cleanName) {
    return { ok: false, status: 400, error: "enter your name" };
  }
  if (!isStudentId(studentId)) {
    return { ok: false, status: 400, error: "invalid student id" };
  }
  return withClassLock(code, async () => {
    const session = await loadSession(code);
    if (!session) {
      return {
        ok: false,
        status: 404,
        error: "no class with that code is live",
      };
    }
    if (session.closed) {
      return { ok: false, status: 410, error: "this class has ended" };
    }
    const now = Date.now();
    // hasOwn, not a bare read: a bare read finds inherited members
    // ("toString") and treats them as an existing student.
    const existing = Object.hasOwn(session.students, studentId)
      ? session.students[studentId]
      : undefined;
    if (!existing && Object.keys(session.students).length >= MAX_STUDENTS) {
      return { ok: false, status: 409, error: "this class is full" };
    }
    // Re-joining refreshes the name + presence and keeps accumulated progress.
    const student: ClassStudent = existing
      ? { ...existing, name: cleanName, updatedAt: now }
      : {
          id: studentId,
          name: cleanName,
          joinedAt: now,
          updatedAt: now,
          progress: {},
        };
    setOwn(session.students, studentId, student);
    if (!(await saveSession(session))) {
      return { ok: false, status: 500, error: "classroom storage unavailable" };
    }
    const lesson = await resolveSessionLesson(session);
    return { ok: true, session: { ...session, lesson }, lesson, student };
  });
}

export type ProgressResult =
  | { ok: true; session: ClassSession }
  | { ok: false; status: number; error: string };

/** A finite float from a client, as a count: non-negative integer, capped. */
const boundedInt = (value: number, max: number): number =>
  Math.min(Math.max(0, Math.floor(value)), max);

const isEntry = (value: unknown): value is ClassProgressEntry => {
  if (!value || typeof value !== "object") return false;
  const e = value as Partial<ClassProgressEntry>;
  return (
    typeof e.lessonId === "string" &&
    e.lessonId.length <= 100 &&
    typeof e.stepIdx === "number" &&
    Number.isFinite(e.stepIdx) &&
    typeof e.done === "boolean" &&
    typeof e.score === "number" &&
    Number.isFinite(e.score) &&
    typeof e.updatedAt === "number" &&
    Number.isFinite(e.updatedAt) &&
    (e.hintsUsed === undefined ||
      (typeof e.hintsUsed === "number" && Number.isFinite(e.hintsUsed)))
  );
};

export async function recordProgress(
  code: unknown,
  studentId: unknown,
  entry: unknown,
): Promise<ProgressResult> {
  if (!isValidCode(code)) {
    return { ok: false, status: 400, error: "invalid class code" };
  }
  if (!isStudentId(studentId)) {
    return { ok: false, status: 400, error: "invalid student id" };
  }
  if (!isEntry(entry)) {
    return { ok: false, status: 400, error: "invalid progress payload" };
  }
  return withClassLock(code, async () => {
    const session = await loadSession(code);
    if (!session) {
      return {
        ok: false,
        status: 404,
        error: "no class with that code is live",
      };
    }
    if (session.closed) {
      return { ok: false, status: 410, error: "this class has ended" };
    }
    const student = Object.hasOwn(session.students, studentId)
      ? session.students[studentId]
      : undefined;
    if (!student) {
      return { ok: false, status: 404, error: "join the class first" };
    }
    const now = Date.now();
    // Built field by field. A spread would copy every extra key the client
    // sent into the session file (isEntry only checks the known ones), and
    // the numbers are clamped so one upload cannot put 1e308 on the roster.
    const cleanEntry: ClassProgressEntry = {
      lessonId: entry.lessonId,
      stepIdx: boundedInt(entry.stepIdx, MAX_PROGRESS_STEP),
      done: entry.done,
      score: Math.min(Math.max(entry.score, 0), 1),
      // Server clock — the teacher's "last activity" column must not depend
      // on each student's device clock being right.
      updatedAt: now,
    };
    if (entry.hintsUsed !== undefined) {
      cleanEntry.hintsUsed = boundedInt(entry.hintsUsed, MAX_HINTS);
    }
    const prev = Object.hasOwn(student.progress, cleanEntry.lessonId)
      ? student.progress[cleanEntry.lessonId]
      : undefined;
    // Merge, don't replace: hint/ghost events ride the same endpoint as
    // completions, and a step-0 hint must never regress a completed record.
    // Completion is monotonic (best attempt so far); only hints + timestamp
    // are taken unconditionally.
    const merged: ClassProgressEntry = prev
      ? {
          lessonId: cleanEntry.lessonId,
          stepIdx: Math.max(prev.stepIdx, cleanEntry.stepIdx),
          done: prev.done || cleanEntry.done,
          score: Math.max(prev.score, cleanEntry.score),
          updatedAt: cleanEntry.updatedAt,
          hintsUsed: Math.max(prev.hintsUsed ?? 0, cleanEntry.hintsUsed ?? 0),
        }
      : cleanEntry;
    // Skip redundant atomic rewrites when no progress field changed and the
    // student's last-activity timestamp was refreshed recently.
    if (
      prev &&
      merged.stepIdx === prev.stepIdx &&
      merged.done === prev.done &&
      merged.score === prev.score &&
      (merged.hintsUsed ?? 0) === (prev.hintsUsed ?? 0) &&
      now - student.updatedAt >= 0 &&
      now - student.updatedAt < PROGRESS_NOOP_DEBOUNCE_MS
    ) {
      return { ok: true, session };
    }
    // Keep the map bounded: a client may post an entry for any lesson id, so
    // without a ceiling one student could grow the session file without limit
    // (and every later write re-reads and rewrites the whole file).
    if (!prev && Object.keys(student.progress).length >= MAX_PROGRESS_ENTRIES) {
      let oldestId: string | null = null;
      let oldestAt = Infinity;
      for (const [id, e] of Object.entries(student.progress)) {
        if (e.updatedAt < oldestAt) {
          oldestAt = e.updatedAt;
          oldestId = id;
        }
      }
      if (oldestId !== null) delete student.progress[oldestId];
    }
    setOwn(student.progress, cleanEntry.lessonId, merged);
    student.updatedAt = now;
    if (!(await saveSession(session))) {
      return { ok: false, status: 500, error: "classroom storage unavailable" };
    }
    return { ok: true, session };
  });
}

/** Compute a deterministic strong ETag for a serialized ClassState JSON body. */
export function computeStateEtag(serializedState: string): string {
  const hash = createHash("sha256")
    .update(serializedState)
    .digest("hex")
    .slice(0, 32);
  return `"${hash}"`;
}

/** RFC 9110 §13.1.2 weak comparison for If-None-Match headers. */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const trimmed = ifNoneMatch.trim();
  if (trimmed === "*") return true;
  const target = etag.startsWith("W/") ? etag.slice(2) : etag;
  for (const part of trimmed.split(",")) {
    const candidate = part.trim();
    const normalized = candidate.startsWith("W/")
      ? candidate.slice(2)
      : candidate;
    if (normalized === target) return true;
  }
  return false;
}

export async function teacherState(
  code: unknown,
  token: unknown,
): Promise<
  { ok: true; state: ClassState } | { ok: false; status: number; error: string }
> {
  if (!isValidCode(code) || typeof token !== "string" || token.length === 0) {
    return { ok: false, status: 400, error: "invalid code or token" };
  }
  const session = await loadSession(code);
  if (!session || !tokenMatches(session.token, token)) {
    return { ok: false, status: 404, error: "class not found" };
  }
  const assignedLessonId = getLessonMeta(session)?.id ?? null;
  const students: ClassStudent[] = Object.values(session.students)
    .map((student) => {
      const progress: Record<string, ClassProgressEntry> = {};
      if (
        assignedLessonId !== null &&
        Object.hasOwn(student.progress, assignedLessonId)
      ) {
        setOwn(progress, assignedLessonId, student.progress[assignedLessonId]);
      }
      return {
        id: student.id,
        name: student.name,
        joinedAt: student.joinedAt,
        updatedAt: student.updatedAt,
        progress,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return {
    ok: true,
    state: {
      code: session.code,
      closed: session.closed,
      createdAt: session.createdAt,
      lesson: getLessonMeta(session),
      students,
    },
  };
}

export type StudentStateResult =
  | { ok: true; modified: false; etag: string }
  | { ok: true; modified: true; etag: string; state: StudentClassState }
  | { ok: false; status: number; error: string };

/** Read-only student sync snapshot. Computes ETag strictly from `code`,
 *  `closed`, and `lessonMeta` so unchanged 304 polls never read
 *  `<code>.lesson.json` from disk. Never returns roster or teacher data. */
export async function studentState(
  code: unknown,
  ifNoneMatch?: string | null,
): Promise<StudentStateResult> {
  if (!isValidCode(code)) {
    return { ok: false, status: 400, error: "invalid class code" };
  }
  const session = await loadSession(code);
  if (!session) {
    return {
      ok: false,
      status: 404,
      error: "no class with that code is live",
    };
  }
  const lessonMeta = getLessonMeta(session);
  const etag = computeStateEtag(
    JSON.stringify({
      code: session.code,
      closed: session.closed,
      lessonMeta,
    }),
  );
  if (etagMatches(ifNoneMatch ?? null, etag)) {
    return { ok: true, modified: false, etag };
  }
  const lesson = session.closed ? null : await resolveSessionLesson(session);
  return {
    ok: true,
    modified: true,
    etag,
    state: {
      closed: session.closed,
      lessonMeta,
      lesson,
    },
  };
}

export type CloseResult =
  { ok: true } | { ok: false; status: number; error: string };

export async function closeSession(
  code: unknown,
  token: unknown,
): Promise<CloseResult> {
  if (!isValidCode(code) || typeof token !== "string" || token.length === 0) {
    return { ok: false, status: 400, error: "invalid code or token" };
  }
  return withClassLock(code, async () => {
    const session = await loadSession(code);
    if (!session || !tokenMatches(session.token, token)) {
      return { ok: false, status: 404, error: "class not found" };
    }
    session.closed = true;
    if ("lesson" in session) {
      session.lessonMeta = getLessonMeta(session);
      delete session.lesson;
    }
    if (!(await saveSession(session))) {
      return { ok: false, status: 500, error: "classroom storage unavailable" };
    }
    return { ok: true };
  });
}

export type VerifyHostResult =
  { ok: true; code: string } | { ok: false; status: number; error: string };

/**
 * Verify class code and host token before buffering a large request body.
 * Returns 401 when the token is missing, 400 for malformed codes, uniform 404
 * for unknown codes or wrong tokens, and 410 for closed sessions.
 */
export async function verifySessionHost(
  code: unknown,
  token: unknown,
): Promise<VerifyHostResult> {
  if (typeof token !== "string" || token.length === 0) {
    return { ok: false, status: 401, error: "host token required" };
  }
  if (!isValidCode(code)) {
    return { ok: false, status: 400, error: "invalid code or token" };
  }
  const session = await loadSession(code);
  if (!session || !tokenMatches(session.token, token)) {
    return { ok: false, status: 404, error: "class not found" };
  }
  if (session.closed) {
    return { ok: false, status: 410, error: "this class has ended" };
  }
  return { ok: true, code };
}

export type UpdateLessonResult =
  | { ok: true; lesson: ClassLessonMeta | null }
  | { ok: false; status: number; error: string };

/**
 * Reassign the active lesson on an open class without interrupting the roster.
 * Writes `<code>.lesson.json` atomically before updating `<code>.json`, and
 * leaves every student's per-lesson `progress` map untouched so prior lesson
 * scores remain exportable.
 */
export async function updateSessionLesson(
  code: unknown,
  token: unknown,
  lesson: Lesson | null,
): Promise<UpdateLessonResult> {
  if (!isValidCode(code) || typeof token !== "string" || token.length === 0) {
    return { ok: false, status: 400, error: "invalid code or token" };
  }
  return withClassLock(code, async () => {
    const session = await loadSession(code);
    if (!session || !tokenMatches(session.token, token)) {
      return { ok: false, status: 404, error: "class not found" };
    }
    if (session.closed) {
      return { ok: false, status: 410, error: "this class has ended" };
    }
    if (lesson !== null && !(await saveLesson(code, lesson))) {
      return { ok: false, status: 500, error: "classroom storage unavailable" };
    }
    const nextMeta: ClassLessonMeta | null = lesson
      ? { id: lesson.id, title: lesson.title }
      : null;
    session.lessonMeta = nextMeta;
    if ("lesson" in session) {
      delete session.lesson;
    }
    if (!(await saveSession(session))) {
      return { ok: false, status: 500, error: "classroom storage unavailable" };
    }
    if (lesson === null) {
      await unlinkIfExists(lessonPath(code));
    }
    return { ok: true, lesson: nextMeta };
  });
}
