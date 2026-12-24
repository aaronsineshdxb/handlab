import { mkdtempSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  closeSession,
  hostSession,
  isValidCode,
  joinSession,
  newCode,
  pruneExpired,
  recordProgress,
  sanitizeName,
  teacherState,
} from "./store";
import { CODE_LENGTH } from "./constants";
import { MAX_PROGRESS_ENTRIES, MAX_SESSIONS, type ClassSession } from "./types";

const minimalLesson = {
  id: "class-lesson",
  title: "Class Lesson",
  level: "intro" as const,
  objectives: ["Do the thing"],
  steps: [
    {
      id: "s1",
      title: "Step",
      prompt: "Do it.",
      level: "intro" as const,
      checks: [],
    },
  ],
};

let dir: string;
const originalEnv = process.env.HANDLAB_CLASSROOM_DIR;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "handlab-class-"));
  process.env.HANDLAB_CLASSROOM_DIR = dir;
});

afterEach(() => {
  if (originalEnv === undefined) delete process.env.HANDLAB_CLASSROOM_DIR;
  else process.env.HANDLAB_CLASSROOM_DIR = originalEnv;
});

describe("codes and names", () => {
  it("generates unambiguous fixed-length codes", () => {
    for (let i = 0; i < 200; i++) {
      const code = newCode();
      expect(code).toHaveLength(CODE_LENGTH);
      expect(isValidCode(code)).toBe(true);
    }
  });

  it("accepts the code alphabet only", () => {
    expect(isValidCode("ABC12")).toBe(false); // 0/1 excluded from alphabet
    expect(isValidCode("AB2")).toBe(false);
    expect(isValidCode(12345)).toBe(false);
  });

  it("sanitizes student names", () => {
    expect(sanitizeName("  Ada  ")).toBe("Ada");
    expect(sanitizeName("Ada\u0000Lovelace")).toBe("AdaLovelace");
    expect(sanitizeName("x".repeat(80))).toHaveLength(40);
    expect(sanitizeName("   ")).toBeNull();
    expect(sanitizeName(42)).toBeNull();
  });
});

describe("host → join → progress → close roundtrip", () => {
  it("runs the full classroom flow", async () => {
    const hosted = await hostSession(minimalLesson);
    expect("error" in hosted).toBe(false);
    if ("error" in hosted) return unreachable();
    expect(isValidCode(hosted.code)).toBe(true);

    // Join rejects unknown codes and bad ids before any file IO.
    expect((await joinSession("ZZZZZ", "abcd1234abcd", "Ada")).ok).toBe(false);

    const joined = await joinSession(hosted.code, "abcd1234abcd", "Ada");
    expect(joined.ok).toBe(true);
    if (!joined.ok) return unreachable();
    expect(joined.student.name).toBe("Ada");
    expect(joined.session.lesson?.id).toBe("class-lesson");

    // Re-joining the same id keeps one roster entry.
    await joinSession(hosted.code, "abcd1234abcd", "Ada L");
    const state1 = await teacherState(hosted.code, hosted.token);
    expect(state1.ok).toBe(true);
    if (!state1.ok) return unreachable();
    expect(state1.state.students).toHaveLength(1);
    expect(state1.state.students[0]!.name).toBe("Ada L");

    // Teacher-only: wrong token → not found.
    expect((await teacherState(hosted.code, "wrong")).ok).toBe(false);

    // Progress upsert lands in the teacher snapshot.
    const posted = await recordProgress(hosted.code, "abcd1234abcd", {
      lessonId: "class-lesson",
      stepIdx: 1,
      done: true,
      score: 1,
      updatedAt: Date.now(),
      hintsUsed: 2,
    });
    expect(posted.ok).toBe(true);
    const state2 = await teacherState(hosted.code, hosted.token);
    if (!state2.ok) return unreachable();
    expect(state2.state.students[0]!.progress["class-lesson"]?.stepIdx).toBe(1);
    expect(state2.state.students[0]!.progress["class-lesson"]?.hintsUsed).toBe(2);

    // Progress from a student who never joined is rejected.
    expect(
      (
        await recordProgress(hosted.code, "ffff0000ffff", {
          lessonId: "class-lesson",
          stepIdx: 0,
          done: true,
          score: 1,
          updatedAt: Date.now(),
        })
      ).ok,
    ).toBe(false);

    // Close blocks joins and further progress.
    expect((await closeSession(hosted.code, hosted.token)).ok).toBe(true);
    expect((await joinSession(hosted.code, "eeee1111eeee", "Bo")).ok).toBe(false);
    expect((await teacherState(hosted.code, hosted.token)).ok).toBe(true); // teacher still reads
    const closed = await teacherState(hosted.code, hosted.token);
    if (!closed.ok) return unreachable();
    expect(closed.state.closed).toBe(true);
  });

  it("caps the roster", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    for (let i = 0; i < 60; i++) {
      expect(
        (
          await joinSession(
            hosted.code,
            `student${String(i).padStart(4, "0")}x`,
            `S${i}`,
          )
        ).ok,
      ).toBe(true);
    }
    const full = await joinSession(hosted.code, "overflow00000xx", "Extra");
    expect(full.ok).toBe(false);
  });

  it("merges progress monotonically — a hint event never regresses a completion", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(true);
    // Complete the lesson (step 3 = stepIdx 2).
    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          lessonId: "dogfood-vol",
          stepIdx: 2,
          done: true,
          score: 1,
          updatedAt: 1000,
          hintsUsed: 1,
        })
      ).ok,
    ).toBe(true);
    // A later hint/ghost event at step 0 must not regress the record.
    const beforeHint = Date.now();
    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          lessonId: "dogfood-vol",
          stepIdx: 0,
          done: false,
          score: 0,
          updatedAt: 2000,
          hintsUsed: 3,
        })
      ).ok,
    ).toBe(true);
    const state = await teacherState(hosted.code, hosted.token);
    if (!state.ok) return unreachable();
    const entry = state.state.students[0]!.progress["dogfood-vol"]!;
    // updatedAt is server-stamped: the client's 2000 must not win.
    expect(entry.updatedAt).toBeGreaterThanOrEqual(beforeHint);
    expect(entry).toMatchObject({
      lessonId: "dogfood-vol",
      stepIdx: 2,
      done: true,
      score: 1,
      hintsUsed: 3,
    });
  });
});

describe("storage failure and TTL", () => {
  it("reports plainly when the filesystem is not writable", async () => {
    const blocker = join(dir, "blocker.file");
    writeFileSync(blocker, "not a dir");
    process.env.HANDLAB_CLASSROOM_DIR = blocker; // mkdir under a file fails
    const result = await hostSession(null);
    expect("error" in result).toBe(true);
  });

  it("rejects joins, progress and teacher state on expired (not yet pruned) sessions", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    const path = join(dir, `${hosted.code}.json`);
    const expired: ClassSession = {
      code: hosted.code,
      token: hosted.token,
      createdAt: Date.now() - 13 * 60 * 60 * 1000,
      closed: false,
      lesson: null,
      students: {},
    };
    writeFileSync(path, JSON.stringify(expired));
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(false);
    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          lessonId: "x",
          stepIdx: 0,
          done: true,
          score: 1,
          updatedAt: Date.now(),
        })
      ).ok,
    ).toBe(false);
    expect((await teacherState(hosted.code, hosted.token)).ok).toBe(false);
  });

  it("caps the number of session files on disk", async () => {
    for (let i = 0; i < MAX_SESSIONS; i++) {
      // Junk JSON still counts — the cap is a file count, not a validity check.
      writeFileSync(join(dir, `${newCode()}-${i}.json`), "{}");
    }
    const result = await hostSession(null);
    expect("error" in result).toBe(true);
    if (!("error" in result)) return unreachable();
    expect(result.error).toContain(`limit ${MAX_SESSIONS}`);
  });

  it("rejects student ids that name Object.prototype members", async () => {
    // "__proto__" writes through to the prototype (the student vanishes from
    // the roster); "toString" reads back as an inherited function instead of
    // a student. Both are rejected outright.
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    for (const id of ["__proto__", "toString", "constructor"]) {
      const joined = await joinSession(hosted.code, id, "Ada");
      expect(joined.ok, `${id} must be rejected`).toBe(false);
    }
    const state = await teacherState(hosted.code, hosted.token);
    expect(state.ok).toBe(true);
    if (!state.ok) return unreachable();
    expect(state.state.students).toHaveLength(0);
  });

  it("caps the progress records a student can pile up", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(true);
    for (let i = 0; i < MAX_PROGRESS_ENTRIES + 25; i++) {
      const result = await recordProgress(hosted.code, "abcd1234abcd", {
        lessonId: `lesson-${i}`,
        stepIdx: 0,
        done: true,
        score: 1,
        updatedAt: Date.now(),
      });
      expect(result.ok).toBe(true);
    }
    const state = await teacherState(hosted.code, hosted.token);
    expect(state.ok).toBe(true);
    if (!state.ok) return unreachable();
    const student = state.state.students[0];
    expect(Object.keys(student.progress).length).toBeLessThanOrEqual(
      MAX_PROGRESS_ENTRIES,
    );
  });

  it("leaves no temp files behind after writes", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(true);
    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          lessonId: "x",
          stepIdx: 0,
          done: true,
          score: 1,
          updatedAt: Date.now(),
        })
      ).ok,
    ).toBe(true);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toHaveLength(0);
  });

  it("prunes expired sessions", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    const path = join(dir, `${hosted.code}.json`);
    const session: ClassSession = JSON.parse(
      JSON.stringify({
        code: hosted.code,
        token: hosted.token,
        createdAt: Date.now() - 13 * 60 * 60 * 1000,
        closed: false,
        lesson: null,
        students: {},
      }),
    );
    writeFileSync(path, JSON.stringify(session));
    await pruneExpired();
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toHaveLength(0);
  });
});

describe("concurrent mutations and per-class write queue", () => {
  it("persists every parallel joinSession and recordProgress update without lost writes", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) return unreachable();

    const studentCount = 30;
    const students = Array.from({ length: studentCount }, (_, i) => ({
      id: `parallel_${String(i).padStart(4, "0")}_id`,
      name: `Student ${String(i).padStart(2, "0")}`,
    }));

    // Parallel joins for distinct students in the same class.
    const joinResults = await Promise.all(
      students.map((s) => joinSession(hosted.code, s.id, s.name)),
    );
    expect(joinResults.every((r) => r.ok)).toBe(true);

    // Parallel progress updates for all students interleaved with teacher polls.
    const progressOps = students.map((s, idx) =>
      recordProgress(hosted.code, s.id, {
        lessonId: "class-lesson",
        stepIdx: idx + 1,
        done: true,
        score: 1,
        updatedAt: Date.now(),
        hintsUsed: idx % 4,
      }),
    );
    const pollOps = Array.from({ length: 10 }, () =>
      teacherState(hosted.code, hosted.token),
    );
    const [progressResults, pollResults] = await Promise.all([
      Promise.all(progressOps),
      Promise.all(pollOps),
    ]);

    expect(progressResults.every((r) => r.ok)).toBe(true);
    expect(pollResults.every((r) => r.ok)).toBe(true);

    const finalState = await teacherState(hosted.code, hosted.token);
    expect(finalState.ok).toBe(true);
    if (!finalState.ok) return unreachable();
    expect(finalState.state.students).toHaveLength(studentCount);

    for (let i = 0; i < studentCount; i++) {
      const s = finalState.state.students.find((st) => st.id === students[i]!.id);
      expect(s, `student ${students[i]!.id} must persist`).toBeDefined();
      expect(s!.progress["class-lesson"]).toMatchObject({
        lessonId: "class-lesson",
        stepIdx: i + 1,
        done: true,
        score: 1,
        hintsUsed: i % 4,
      });
    }

    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toHaveLength(0);
  });

  it("prunes large directories asynchronously with bounded concurrency", async () => {
    const now = Date.now();
    // 80 expired + 25 closed (non-expired) + 15 live = 120 files
    for (let i = 0; i < 120; i++) {
      const expired = i < 80;
      const closed = i >= 80 && i < 105;
      const session: ClassSession = {
        code: `A${String(i).padStart(4, "0")}`,
        token: `tok-${i}`,
        createdAt: expired ? now - 13 * 60 * 60 * 1000 : now - 1000,
        closed,
        lesson: null,
        students: {},
      };
      writeFileSync(
        join(dir, `BATCH${String(i).padStart(3, "0")}.json`),
        JSON.stringify(session),
      );
    }

    const occupying = await pruneExpired(now);
    expect(occupying).toBe(15);
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toHaveLength(40);
  });
});

function unreachable(): never {
  throw new Error("expected success path");
}
