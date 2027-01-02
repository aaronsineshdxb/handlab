import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeSession,
  deleteSession,
  computeStateEtag,
  etagMatches,
  hostSession,
  isValidCode,
  joinSession,
  loadSession,
  newCode,
  PROGRESS_NOOP_DEBOUNCE_MS,
  pruneExpired,
  recordProgress,
  sanitizeName,
  studentState,
  teacherState,
  updateSessionLesson,
} from "./store";
import { CODE_ALPHABET, CODE_LENGTH } from "./constants";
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

  it("does not invoke Math.random by default in newCode and hostSession", async () => {
    const randomSpy = vi.spyOn(Math, "random");
    try {
      const code = newCode();
      expect(code).toHaveLength(CODE_LENGTH);
      expect(isValidCode(code)).toBe(true);

      const hosted = await hostSession(null);
      expect("error" in hosted).toBe(false);
      if ("error" in hosted) return unreachable();
      expect(hosted.code).toHaveLength(CODE_LENGTH);
      expect(isValidCode(hosted.code)).toBe(true);

      expect(randomSpy).not.toHaveBeenCalled();
    } finally {
      randomSpy.mockRestore();
    }
  });

  it("produces deterministic codes when a custom rng is provided", async () => {
    const seq = [0, 0.25, 0.5, 0.75, 1];
    let idx = 0;
    const deterministic = () => seq[idx++ % seq.length]!;
    const expected = seq
      .map(
        (v) =>
          CODE_ALPHABET[
            Math.min(
              CODE_ALPHABET.length - 1,
              Math.max(0, Math.floor(v * CODE_ALPHABET.length)),
            )
          ],
      )
      .join("");

    expect(newCode(deterministic)).toBe(expected);

    idx = 0;
    const hosted = await hostSession(null, deterministic);
    expect("error" in hosted).toBe(false);
    if ("error" in hosted) return unreachable();
    expect(hosted.code).toBe(expected);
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
    expect(state2.state.students[0]!.progress["class-lesson"]?.hintsUsed).toBe(
      2,
    );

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
    expect((await joinSession(hosted.code, "eeee1111eeee", "Bo")).ok).toBe(
      false,
    );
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
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      true,
    );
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
    const session = await loadSession(hosted.code);
    expect(session).not.toBeNull();
    const entry = session!.students["abcd1234abcd"]!.progress["dogfood-vol"]!;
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

  it("projects teacherState progress to only the assigned lesson while keeping full history on disk", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      true,
    );
    expect((await joinSession(hosted.code, "efgh5678efgh", "Grace")).ok).toBe(
      true,
    );

    // Record progress for the assigned lesson and 10 other historical lessons for Ada.
    for (let i = 0; i < 10; i++) {
      expect(
        (
          await recordProgress(hosted.code, "abcd1234abcd", {
            lessonId: `other-lesson-${i}`,
            stepIdx: 1,
            done: true,
            score: 0.9,
            updatedAt: Date.now(),
          })
        ).ok,
      ).toBe(true);
    }
    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          lessonId: minimalLesson.id,
          stepIdx: 2,
          done: true,
          score: 1,
          updatedAt: Date.now(),
          hintsUsed: 1,
        })
      ).ok,
    ).toBe(true);
    // Grace only has progress for an unrelated lesson.
    expect(
      (
        await recordProgress(hosted.code, "efgh5678efgh", {
          lessonId: "unrelated-lesson",
          stepIdx: 1,
          done: false,
          score: 0.5,
          updatedAt: Date.now(),
        })
      ).ok,
    ).toBe(true);

    // Full history remains on disk.
    const onDisk = await loadSession(hosted.code);
    expect(
      Object.keys(onDisk!.students["abcd1234abcd"]!.progress),
    ).toHaveLength(11);
    expect(
      Object.keys(onDisk!.students["efgh5678efgh"]!.progress),
    ).toHaveLength(1);

    // teacherState projects each student's progress to at most the assigned lesson.
    const state = await teacherState(hosted.code, hosted.token);
    expect(state.ok).toBe(true);
    if (!state.ok) return unreachable();
    const ada = state.state.students.find((s) => s.id === "abcd1234abcd")!;
    const grace = state.state.students.find((s) => s.id === "efgh5678efgh")!;
    expect(Object.keys(ada.progress)).toEqual([minimalLesson.id]);
    expect(ada.progress[minimalLesson.id]).toMatchObject({
      lessonId: minimalLesson.id,
      stepIdx: 2,
      done: true,
      score: 1,
      hintsUsed: 1,
    });
    expect(grace.progress).toEqual({});
  });

  it("projects teacherState progress to empty objects when session.lesson is null", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      true,
    );
    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          lessonId: "any-lesson",
          stepIdx: 1,
          done: true,
          score: 1,
          updatedAt: Date.now(),
        })
      ).ok,
    ).toBe(true);

    const state = await teacherState(hosted.code, hosted.token);
    expect(state.ok).toBe(true);
    if (!state.ok) return unreachable();
    expect(state.state.students[0]!.progress).toEqual({});
    // Disk still retains the record.
    expect(
      (await loadSession(hosted.code))!.students["abcd1234abcd"]!.progress[
        "any-lesson"
      ],
    ).toBeDefined();
  });
});

describe("ETag helpers", () => {
  it("computes deterministic quoted strong ETags", () => {
    const a = computeStateEtag('{"code":"ABCDE"}');
    const b = computeStateEtag('{"code":"ABCDE"}');
    const c = computeStateEtag('{"code":"ABCDF"}');
    expect(a).toMatch(/^"[0-9a-f]{32}"$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("matches exact, weak, comma-separated, and wildcard If-None-Match headers", () => {
    const etag = '"abc123"';
    expect(etagMatches('"abc123"', etag)).toBe(true);
    expect(etagMatches('W/"abc123"', etag)).toBe(true);
    expect(etagMatches('"other", W/"abc123", "third"', etag)).toBe(true);
    expect(etagMatches("*", etag)).toBe(true);
    expect(etagMatches('"different"', etag)).toBe(false);
    expect(etagMatches(null, etag)).toBe(false);
    expect(etagMatches("", etag)).toBe(false);
  });
});

describe("storage failure and TTL", () => {
  it("reports plainly when the filesystem is not writable", async () => {
    const blocker = join(dir, "blocker.file");
    writeFileSync(blocker, "not a dir");
    process.env.HANDLAB_CLASSROOM_DIR = blocker; // mkdir under a file fails
    const result = await hostSession(null);
    expect("error" in result).toBe(true);
    if ("error" in result) {
      expect(result.error).not.toContain("npm start");
      expect(result.error).not.toContain("npm run dev");
    }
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
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      false,
    );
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
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      true,
    );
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
    const onDisk = await loadSession(hosted.code);
    expect(onDisk).not.toBeNull();
    const student = onDisk!.students["abcd1234abcd"]!;
    expect(Object.keys(student.progress).length).toBe(MAX_PROGRESS_ENTRIES);
    // And teacherState projects null-lesson progress to {}.
    const state = await teacherState(hosted.code, hosted.token);
    expect(state.ok).toBe(true);
    if (!state.ok) return unreachable();
    expect(state.state.students[0]!.progress).toEqual({});
  });

  it("leaves no temp files behind after writes", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      true,
    );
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
      const s = finalState.state.students.find(
        (st) => st.id === students[i]!.id,
      );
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
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toHaveLength(
      40,
    );
  });
});

describe("split lesson storage", () => {
  it("stores lessonMeta in <code>.json and immutable lesson in <code>.lesson.json", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) return unreachable();

    const sessionFile = join(dir, `${hosted.code}.json`);
    const lessonFile = join(dir, `${hosted.code}.lesson.json`);
    expect(existsSync(sessionFile)).toBe(true);
    expect(existsSync(lessonFile)).toBe(true);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toHaveLength(0);

    const savedSession = JSON.parse(
      readFileSync(sessionFile, "utf8"),
    ) as Record<string, unknown>;
    expect(savedSession.lessonMeta).toEqual({
      id: minimalLesson.id,
      title: minimalLesson.title,
    });
    expect("lesson" in savedSession).toBe(false);

    const savedLesson = JSON.parse(readFileSync(lessonFile, "utf8"));
    expect(savedLesson).toEqual(minimalLesson);

    // Hosting without a lesson creates only <code>.json with lessonMeta: null.
    const emptyHosted = await hostSession(null);
    if ("error" in emptyHosted) return unreachable();
    expect(existsSync(join(dir, `${emptyHosted.code}.json`))).toBe(true);
    expect(existsSync(join(dir, `${emptyHosted.code}.lesson.json`))).toBe(
      false,
    );
    const emptySaved = JSON.parse(
      readFileSync(join(dir, `${emptyHosted.code}.json`), "utf8"),
    ) as Record<string, unknown>;
    expect(emptySaved.lessonMeta).toBeNull();
    expect("lesson" in emptySaved).toBe(false);
  });

  it("never rewrites <code>.lesson.json during joinSession, recordProgress, teacherState, or closeSession", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) return unreachable();

    const sessionFile = join(dir, `${hosted.code}.json`);
    const lessonFile = join(dir, `${hosted.code}.lesson.json`);
    const beforeStat = statSync(lessonFile);

    const joined = await joinSession(hosted.code, "abcd1234abcd", "Ada");
    expect(joined.ok).toBe(true);
    if (!joined.ok) return unreachable();
    expect(joined.lesson).toEqual(minimalLesson);
    expect(joined.session.lesson).toEqual(minimalLesson);

    // Ensure joinSession did not serialize `lesson` back into <code>.json.
    const afterJoinSession = JSON.parse(
      readFileSync(sessionFile, "utf8"),
    ) as Record<string, unknown>;
    expect("lesson" in afterJoinSession).toBe(false);

    for (let i = 0; i < 5; i++) {
      const posted = await recordProgress(hosted.code, "abcd1234abcd", {
        lessonId: minimalLesson.id,
        stepIdx: i,
        done: i === 4,
        score: (i + 1) / 5,
        updatedAt: Date.now(),
        hintsUsed: i,
      });
      expect(posted.ok).toBe(true);
    }

    const state = await teacherState(hosted.code, hosted.token);
    expect(state.ok).toBe(true);
    if (!state.ok) return unreachable();
    expect(state.state.lesson).toEqual({
      id: minimalLesson.id,
      title: minimalLesson.title,
    });

    expect((await closeSession(hosted.code, hosted.token)).ok).toBe(true);

    const afterStat = statSync(lessonFile);
    expect(afterStat.ino).toBe(beforeStat.ino);
    expect(afterStat.mtimeMs).toBe(beforeStat.mtimeMs);
  });

  it("prunes both <code>.json and <code>.lesson.json and does not double-count lesson files toward MAX_SESSIONS", async () => {
    // Create MAX_SESSIONS - 1 live sessions, each with a sibling .lesson.json
    // (198 files total on disk). Hosting the 100th must still succeed.
    for (let i = 0; i < MAX_SESSIONS - 1; i++) {
      const code = `A${String(i).padStart(4, "2")}`
        .replace(/0/g, "2")
        .replace(/1/g, "3");
      // Use valid session records directly to keep test fast while exercising
      // both .json and .lesson.json files on disk.
      const session: ClassSession = {
        code,
        token: `tok-${i}`,
        createdAt: Date.now(),
        closed: false,
        lessonMeta: { id: minimalLesson.id, title: minimalLesson.title },
        students: {},
      };
      writeFileSync(join(dir, `${code}-${i}.json`), JSON.stringify(session));
      writeFileSync(
        join(dir, `${code}-${i}.lesson.json`),
        JSON.stringify(minimalLesson),
      );
    }
    expect(await pruneExpired()).toBe(MAX_SESSIONS - 1);

    // The 100th session succeeds.
    const hundredth = await hostSession(minimalLesson);
    expect("error" in hundredth).toBe(false);
    if ("error" in hundredth) return unreachable();
    expect(await pruneExpired()).toBe(MAX_SESSIONS);

    // The 101st session hits the cap.
    const overflow = await hostSession(minimalLesson);
    expect("error" in overflow).toBe(true);
    if (!("error" in overflow)) return unreachable();
    expect(overflow.error).toContain(`limit ${MAX_SESSIONS}`);

    // Expiring the 100th session removes both its .json and .lesson.json.
    const sessionFile = join(dir, `${hundredth.code}.json`);
    const lessonFile = join(dir, `${hundredth.code}.lesson.json`);
    const expired: ClassSession = {
      code: hundredth.code,
      token: hundredth.token,
      createdAt: Date.now() - 13 * 60 * 60 * 1000,
      closed: false,
      lessonMeta: { id: minimalLesson.id, title: minimalLesson.title },
      students: {},
    };
    writeFileSync(sessionFile, JSON.stringify(expired));
    expect(await pruneExpired()).toBe(MAX_SESSIONS - 1);
    expect(existsSync(sessionFile)).toBe(false);
    expect(existsSync(lessonFile)).toBe(false);
  });

  it("deleteSession unlinks both <code>.json and <code>.lesson.json", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) return unreachable();

    const sessionFile = join(dir, `${hosted.code}.json`);
    const lessonFile = join(dir, `${hosted.code}.lesson.json`);
    expect(existsSync(sessionFile)).toBe(true);
    expect(existsSync(lessonFile)).toBe(true);

    expect(await deleteSession("bad")).toBe(false);
    expect(await deleteSession(hosted.code)).toBe(true);
    expect(existsSync(sessionFile)).toBe(false);
    expect(existsSync(lessonFile)).toBe(false);
    expect(await deleteSession(hosted.code)).toBe(false);
  });

  it("supports backward-compatible reads of legacy single-file sessions with inline lesson", async () => {
    const code = newCode();
    const token = "legacy-token-1234";
    const legacy: ClassSession = {
      code,
      token,
      createdAt: Date.now(),
      closed: false,
      lesson: minimalLesson,
      students: {},
    };
    writeFileSync(join(dir, `${code}.json`), JSON.stringify(legacy));
    expect(existsSync(join(dir, `${code}.lesson.json`))).toBe(false);

    const state = await teacherState(code, token);
    expect(state.ok).toBe(true);
    if (!state.ok) return unreachable();
    expect(state.state.lesson).toEqual({
      id: minimalLesson.id,
      title: minimalLesson.title,
    });

    const join1 = await joinSession(code, "abcd1234abcd", "Ada");
    expect(join1.ok).toBe(true);
    if (!join1.ok) return unreachable();
    expect(join1.lesson).toEqual(minimalLesson);
    expect(join1.session.lesson).toEqual(minimalLesson);

    // Second student joining after saveSession must still receive the inline lesson.
    const join2 = await joinSession(code, "efgh5678efgh", "Grace");
    expect(join2.ok).toBe(true);
    if (!join2.ok) return unreachable();
    expect(join2.lesson).toEqual(minimalLesson);

    expect(
      (
        await recordProgress(code, "abcd1234abcd", {
          lessonId: minimalLesson.id,
          stepIdx: 1,
          done: true,
          score: 1,
          updatedAt: Date.now(),
        })
      ).ok,
    ).toBe(true);

    expect((await closeSession(code, token)).ok).toBe(true);
    const savedClosed = JSON.parse(
      readFileSync(join(dir, `${code}.json`), "utf8"),
    ) as Record<string, unknown>;
    expect("lesson" in savedClosed).toBe(false);
    expect(savedClosed.lessonMeta).toEqual({
      id: minimalLesson.id,
      title: minimalLesson.title,
    });
    const closedState = await teacherState(code, token);
    expect(closedState.ok).toBe(true);
    if (!closedState.ok) return unreachable();
    expect(closedState.state.closed).toBe(true);
    expect(closedState.state.lesson).toEqual({
      id: minimalLesson.id,
      title: minimalLesson.title,
    });
  });
});

describe("closed-session eviction and disk cap", () => {
  it("caps total session files at MAX_SESSIONS when hosting and closing more than MAX_SESSIONS classes", async () => {
    const codes: string[] = [];
    for (let i = 0; i < MAX_SESSIONS + 5; i++) {
      const hosted = await hostSession(null);
      expect("error" in hosted).toBe(false);
      if ("error" in hosted) return unreachable();
      expect((await closeSession(hosted.code, hosted.token)).ok).toBe(true);
      codes.push(hosted.code);
      const sessionFiles = readdirSync(dir).filter(
        (f) => f.endsWith(".json") && !f.endsWith(".lesson.json"),
      );
      expect(sessionFiles.length).toBeLessThanOrEqual(MAX_SESSIONS);
    }

    const finalFiles = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(finalFiles).toHaveLength(MAX_SESSIONS);
  });

  it("evicts the oldest closed session (and its sibling .lesson.json) first", async () => {
    const baseTime = Date.now() - 60_000;
    const codes: string[] = [];
    for (let i = 0; i < MAX_SESSIONS; i++) {
      const code = `C${String(i).padStart(4, "2")}`
        .replace(/0/g, "2")
        .replace(/1/g, "3");
      const fileStem = `${code}-${i}`;
      codes.push(fileStem);
      const session: ClassSession = {
        code,
        token: `tok-${i}`,
        createdAt: baseTime + i * 10,
        closed: true,
        lessonMeta: { id: minimalLesson.id, title: minimalLesson.title },
        students: {},
      };
      writeFileSync(join(dir, `${fileStem}.json`), JSON.stringify(session));
      writeFileSync(
        join(dir, `${fileStem}.lesson.json`),
        JSON.stringify(minimalLesson),
      );
    }

    // Hosting one new session evicts only the single oldest closed session.
    const hosted = await hostSession(minimalLesson);
    expect("error" in hosted).toBe(false);
    if ("error" in hosted) return unreachable();

    expect(existsSync(join(dir, `${codes[0]}.json`))).toBe(false);
    expect(existsSync(join(dir, `${codes[0]}.lesson.json`))).toBe(false);
    expect(existsSync(join(dir, `${codes[1]}.json`))).toBe(true);
    expect(existsSync(join(dir, `${codes[1]}.lesson.json`))).toBe(true);
    expect(existsSync(join(dir, `${hosted.code}.json`))).toBe(true);
    expect(existsSync(join(dir, `${hosted.code}.lesson.json`))).toBe(true);

    const sessionFiles = readdirSync(dir).filter(
      (f) => f.endsWith(".json") && !f.endsWith(".lesson.json"),
    );
    expect(sessionFiles).toHaveLength(MAX_SESSIONS);
  });

  it("still rejects hosting when MAX_SESSIONS live sessions are active and does not evict them", async () => {
    const liveFiles: string[] = [];
    for (let i = 0; i < MAX_SESSIONS; i++) {
      const file = join(dir, `LIVE-${i}.json`);
      liveFiles.push(file);
      const session: ClassSession = {
        code: `L${String(i).padStart(4, "2")}`
          .replace(/0/g, "2")
          .replace(/1/g, "3"),
        token: `tok-${i}`,
        createdAt: Date.now() - (MAX_SESSIONS - i) * 10,
        closed: false,
        lessonMeta: null,
        students: {},
      };
      writeFileSync(file, JSON.stringify(session));
    }

    const overflow = await hostSession(null);
    expect("error" in overflow).toBe(true);
    if (!("error" in overflow)) return unreachable();
    expect(overflow.error).toContain(`limit ${MAX_SESSIONS}`);
    for (const file of liveFiles) {
      expect(existsSync(file)).toBe(true);
    }
  });

  it("counts unparseable corrupt .json files toward MAX_SESSIONS", async () => {
    for (let i = 0; i < MAX_SESSIONS; i++) {
      writeFileSync(join(dir, `corrupt-${i}.json`), "{not valid json");
    }
    expect(await pruneExpired()).toBe(MAX_SESSIONS);
    const result = await hostSession(null);
    expect("error" in result).toBe(true);
    if (!("error" in result)) return unreachable();
    expect(result.error).toContain(`limit ${MAX_SESSIONS}`);
  });
});

describe("updateSessionLesson", () => {
  const secondLesson = {
    id: "second-lesson",
    title: "Second Lesson",
    level: "intro" as const,
    objectives: ["Switch cleanly"],
    steps: [
      {
        id: "s1",
        title: "Step 1",
        prompt: "Do step 1.",
        level: "intro" as const,
        checks: [],
      },
    ],
  };

  it("updates the active lesson atomically, preserves student progress, and delivers the new lesson on re-join", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) return unreachable();

    const joined1 = await joinSession(hosted.code, "abcd1234abcd", "Ada");
    expect(joined1.ok).toBe(true);
    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          lessonId: minimalLesson.id,
          stepIdx: 1,
          done: true,
          score: 0.9,
          updatedAt: Date.now(),
          hintsUsed: 1,
        })
      ).ok,
    ).toBe(true);

    const updated = await updateSessionLesson(
      hosted.code,
      hosted.token,
      secondLesson,
    );
    expect(updated).toEqual({
      ok: true,
      lesson: { id: "second-lesson", title: "Second Lesson" },
    });

    // Student progress for the prior lesson remains intact on disk.
    const rawSession = await loadSession(hosted.code);
    expect(rawSession?.lessonMeta).toEqual({
      id: "second-lesson",
      title: "Second Lesson",
    });
    expect(
      rawSession?.students["abcd1234abcd"]?.progress[minimalLesson.id]?.score,
    ).toBe(0.9);

    // Re-joining delivers the new lesson without losing the student or prior progress.
    const joined2 = await joinSession(hosted.code, "abcd1234abcd", "Ada");
    expect(joined2.ok).toBe(true);
    if (!joined2.ok) return unreachable();
    expect(joined2.lesson?.id).toBe("second-lesson");
    expect(joined2.student.progress[minimalLesson.id]?.score).toBe(0.9);

    // Switching back to the prior lesson exposes the preserved score in teacherState.
    const switchedBack = await updateSessionLesson(
      hosted.code,
      hosted.token,
      minimalLesson,
    );
    expect(switchedBack.ok).toBe(true);
    const state = await teacherState(hosted.code, hosted.token);
    expect(state.ok).toBe(true);
    if (!state.ok) return unreachable();
    expect(state.state.students[0]?.progress[minimalLesson.id]?.score).toBe(
      0.9,
    );
  });

  it("rejects invalid code, wrong token, and closed classes", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) return unreachable();

    expect(
      await updateSessionLesson("BAD", hosted.token, secondLesson),
    ).toMatchObject({ ok: false, status: 400 });
    expect(
      await updateSessionLesson(hosted.code, "wrong-token", secondLesson),
    ).toMatchObject({ ok: false, status: 404 });

    expect((await closeSession(hosted.code, hosted.token)).ok).toBe(true);
    expect(
      await updateSessionLesson(hosted.code, hosted.token, secondLesson),
    ).toMatchObject({ ok: false, status: 410 });
  });
});

describe("recordProgress no-op disk write suppression", () => {
  it("skips redundant atomic rewrites for identical rapid uploads within the debounce window", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      true,
    );

    const sessionFile = join(dir, `${hosted.code}.json`);
    const payload = {
      lessonId: "inert-lesson",
      stepIdx: 0,
      done: false,
      score: 0,
      updatedAt: 0,
    };

    // First upload creates the progress entry and writes <CODE>.json.
    expect(
      (await recordProgress(hosted.code, "abcd1234abcd", payload)).ok,
    ).toBe(true);
    const afterFirstIno = statSync(sessionFile).ino;

    // Repeated identical uploads within PROGRESS_NOOP_DEBOUNCE_MS must not
    // rewrite <CODE>.json.
    for (let i = 0; i < 10; i++) {
      expect(
        (await recordProgress(hosted.code, "abcd1234abcd", payload)).ok,
      ).toBe(true);
      expect(statSync(sessionFile).ino).toBe(afterFirstIno);
    }

    // Any monotonic increase (stepIdx, score, hintsUsed, done) must persist
    // immediately even within the debounce window.
    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          ...payload,
          stepIdx: 1,
        })
      ).ok,
    ).toBe(true);
    const afterStepIno = statSync(sessionFile).ino;
    expect(afterStepIno).not.toBe(afterFirstIno);

    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          ...payload,
          stepIdx: 1,
          score: 0.5,
        })
      ).ok,
    ).toBe(true);
    const afterScoreIno = statSync(sessionFile).ino;
    expect(afterScoreIno).not.toBe(afterStepIno);

    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          ...payload,
          stepIdx: 1,
          score: 0.5,
          hintsUsed: 1,
        })
      ).ok,
    ).toBe(true);
    const afterHintIno = statSync(sessionFile).ino;
    expect(afterHintIno).not.toBe(afterScoreIno);

    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          ...payload,
          stepIdx: 1,
          score: 0.5,
          hintsUsed: 1,
          done: true,
        })
      ).ok,
    ).toBe(true);
    const afterDoneIno = statSync(sessionFile).ino;
    expect(afterDoneIno).not.toBe(afterHintIno);
  });

  it("refreshes updatedAt on disk once the debounce window has elapsed", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      true,
    );

    const sessionFile = join(dir, `${hosted.code}.json`);
    const payload = {
      lessonId: "debounce-lesson",
      stepIdx: 1,
      done: false,
      score: 0.25,
      updatedAt: 0,
      hintsUsed: 0,
    };

    const baseNow = Date.now();
    const nowSpy = vi.spyOn(Date, "now");
    try {
      nowSpy.mockReturnValue(baseNow);
      expect(
        (await recordProgress(hosted.code, "abcd1234abcd", payload)).ok,
      ).toBe(true);
      const firstIno = statSync(sessionFile).ino;

      // Within the debounce window: skipped.
      nowSpy.mockReturnValue(baseNow + PROGRESS_NOOP_DEBOUNCE_MS - 1);
      expect(
        (await recordProgress(hosted.code, "abcd1234abcd", payload)).ok,
      ).toBe(true);
      expect(statSync(sessionFile).ino).toBe(firstIno);

      // At/after the debounce window: persisted with refreshed timestamp.
      const later = baseNow + PROGRESS_NOOP_DEBOUNCE_MS;
      nowSpy.mockReturnValue(later);
      expect(
        (await recordProgress(hosted.code, "abcd1234abcd", payload)).ok,
      ).toBe(true);
      expect(statSync(sessionFile).ino).not.toBe(firstIno);

      const saved = await loadSession(hosted.code);
      expect(saved?.students["abcd1234abcd"]?.updatedAt).toBe(later);
      expect(
        saved?.students["abcd1234abcd"]?.progress["debounce-lesson"]?.updatedAt,
      ).toBe(later);
    } finally {
      nowSpy.mockRestore();
    }
  });
});

describe("studentState", () => {
  const nextLesson = {
    id: "next-lesson",
    title: "Next Lesson",
    level: "intro" as const,
    objectives: ["Next objective"],
    steps: [
      {
        id: "s1",
        title: "Step 1",
        prompt: "Do it",
        level: "intro" as const,
        checks: [],
      },
    ],
  };

  it("returns { closed, lessonMeta, lesson } without roster or token, and supports 304 without reading .lesson.json", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      true,
    );

    const first = await studentState(hosted.code);
    expect(first.ok).toBe(true);
    if (!first.ok || !first.modified) return unreachable();
    expect(first.state).toEqual({
      closed: false,
      lessonMeta: { id: minimalLesson.id, title: minimalLesson.title },
      lesson: minimalLesson,
    });
    expect("students" in first.state).toBe(false);
    expect("token" in first.state).toBe(false);

    // Corrupting .lesson.json proves an unchanged 304 poll does not read it.
    writeFileSync(join(dir, `${hosted.code}.lesson.json`), "{not-json");
    const unchanged = await studentState(hosted.code, first.etag);
    expect(unchanged).toEqual({ ok: true, modified: false, etag: first.etag });

    // Switching lessons changes the ETag and returns the new lesson payload.
    expect(
      (await updateSessionLesson(hosted.code, hosted.token, nextLesson)).ok,
    ).toBe(true);
    const switched = await studentState(hosted.code, first.etag);
    expect(switched.ok).toBe(true);
    if (!switched.ok || !switched.modified) return unreachable();
    expect(switched.etag).not.toBe(first.etag);
    expect(switched.state).toEqual({
      closed: false,
      lessonMeta: { id: nextLesson.id, title: nextLesson.title },
      lesson: nextLesson,
    });

    // Closing the class changes the ETag and returns closed: true with lesson: null.
    expect((await closeSession(hosted.code, hosted.token)).ok).toBe(true);
    const closed = await studentState(hosted.code, switched.etag);
    expect(closed.ok).toBe(true);
    if (!closed.ok || !closed.modified) return unreachable();
    expect(closed.etag).not.toBe(switched.etag);
    expect(closed.state.closed).toBe(true);
    expect(closed.state.lesson).toBeNull();
  });

  it("rejects invalid and unknown codes", async () => {
    expect(await studentState("BAD")).toMatchObject({ ok: false, status: 400 });
    expect(await studentState(newCode())).toMatchObject({
      ok: false,
      status: 404,
    });
  });
});

function unreachable(): never {
  throw new Error("expected success path");
}
