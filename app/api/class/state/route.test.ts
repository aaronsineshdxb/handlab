import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET } from "./route";
import {
  closeSession,
  hostSession,
  joinSession,
  loadSession,
  recordProgress,
} from "@/lib/classroom/store";
import {
  MAX_PROGRESS_ENTRIES,
  MAX_STUDENTS,
  type ClassState,
  type ClassStudent,
} from "@/lib/classroom/types";

const minimalLesson = {
  id: "lesson-0",
  title: "Lesson 0",
  level: "intro" as const,
  objectives: ["Objective"],
  steps: [
    {
      id: "s1",
      title: "Step 1",
      prompt: "Do it.",
      level: "intro" as const,
      checks: [],
    },
  ],
};

let dir: string;
const originalEnv = process.env.HANDLAB_CLASSROOM_DIR;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "handlab-state-route-"));
  process.env.HANDLAB_CLASSROOM_DIR = dir;
});

afterEach(() => {
  if (originalEnv === undefined) delete process.env.HANDLAB_CLASSROOM_DIR;
  else process.env.HANDLAB_CLASSROOM_DIR = originalEnv;
});

function makeReq(code: string, headers: Record<string, string> = {}): Request {
  return new Request(`http://localhost/api/class/state?code=${code}`, {
    headers,
  });
}

describe("GET /api/class/state ETag and 304 handling", () => {
  it("returns 200 with ETag and Cache-Control, then 304 with 0 bytes on matching If-None-Match", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) throw new Error(hosted.error);

    const res1 = await GET(
      makeReq(hosted.code, { "x-host-token": hosted.token }),
    );
    expect(res1.status).toBe(200);
    const etag1 = res1.headers.get("etag");
    expect(etag1).toMatch(/^"[0-9a-f]{32}"$/);
    expect(res1.headers.get("cache-control")).toBe("no-cache");
    const state1 = (await res1.json()) as ClassState;
    expect(state1.code).toBe(hosted.code);
    expect(state1.students).toHaveLength(0);

    // Unchanged poll with matching ETag returns 304 with 0 body bytes.
    const res2 = await GET(
      makeReq(hosted.code, {
        "x-host-token": hosted.token,
        "if-none-match": etag1!,
      }),
    );
    expect(res2.status).toBe(304);
    expect(res2.headers.get("etag")).toBe(etag1);
    expect(res2.headers.get("cache-control")).toBe("no-cache");
    expect((await res2.arrayBuffer()).byteLength).toBe(0);
  });

  it("returns 200 with a new ETag after joinSession, recordProgress, and closeSession", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) throw new Error(hosted.error);

    const res0 = await GET(
      makeReq(hosted.code, { "x-host-token": hosted.token }),
    );
    const etag0 = res0.headers.get("etag")!;

    // 1. joinSession invalidates ETag.
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      true,
    );
    const res1 = await GET(
      makeReq(hosted.code, {
        "x-host-token": hosted.token,
        "if-none-match": etag0,
      }),
    );
    expect(res1.status).toBe(200);
    const etag1 = res1.headers.get("etag")!;
    expect(etag1).not.toBe(etag0);
    expect(((await res1.json()) as ClassState).students).toHaveLength(1);

    // 2. recordProgress invalidates ETag.
    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          lessonId: minimalLesson.id,
          stepIdx: 1,
          done: true,
          score: 1,
          updatedAt: Date.now(),
          hintsUsed: 2,
        })
      ).ok,
    ).toBe(true);
    const res2 = await GET(
      makeReq(hosted.code, {
        "x-host-token": hosted.token,
        "if-none-match": etag1,
      }),
    );
    expect(res2.status).toBe(200);
    const etag2 = res2.headers.get("etag")!;
    expect(etag2).not.toBe(etag1);
    const state2 = (await res2.json()) as ClassState;
    expect(state2.students[0]!.progress[minimalLesson.id]?.stepIdx).toBe(1);

    // 3. closeSession invalidates ETag.
    expect((await closeSession(hosted.code, hosted.token)).ok).toBe(true);
    const res3 = await GET(
      makeReq(hosted.code, {
        "x-host-token": hosted.token,
        "if-none-match": etag2,
      }),
    );
    expect(res3.status).toBe(200);
    const etag3 = res3.headers.get("etag")!;
    expect(etag3).not.toBe(etag2);
    expect(((await res3.json()) as ClassState).closed).toBe(true);
  });

  it("validates x-host-token before evaluating If-None-Match so unauthenticated callers cannot probe ETags", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) throw new Error(hosted.error);

    const validRes = await GET(
      makeReq(hosted.code, { "x-host-token": hosted.token }),
    );
    const realEtag = validRes.headers.get("etag")!;

    // Wrong token + real ETag must return 404, never 304, and omit ETag.
    const badTokenRes = await GET(
      makeReq(hosted.code, {
        "x-host-token": "wrong-token",
        "if-none-match": realEtag,
      }),
    );
    expect(badTokenRes.status).toBe(404);
    expect(badTokenRes.headers.get("etag")).toBeNull();

    // Missing token + wildcard If-None-Match must return 400, never 304.
    const noTokenRes = await GET(
      makeReq(hosted.code, { "if-none-match": "*" }),
    );
    expect(noTokenRes.status).toBe(400);
    expect(noTokenRes.headers.get("etag")).toBeNull();
  });

  it("cuts 60-student x 50-lesson payload from O(N*P) to O(N) and returns 0 bytes on unchanged polls", async () => {
    const hosted = await hostSession(minimalLesson);
    if ("error" in hosted) throw new Error(hosted.error);
    const session = (await loadSession(hosted.code))!;
    const now = 1700000000000;
    for (let i = 0; i < MAX_STUDENTS; i++) {
      const id = `student${String(i).padStart(4, "0")}xxxx`;
      const progress: ClassStudent["progress"] = {};
      for (let j = 0; j < MAX_PROGRESS_ENTRIES; j++) {
        const lid = `lesson-${j}`;
        progress[lid] = {
          lessonId: lid,
          stepIdx: j % 5,
          done: j % 2 === 0,
          score: 0.85,
          updatedAt: now + j * 1000,
          hintsUsed: j % 3,
        };
      }
      session.students[id] = {
        id,
        name: `Student ${String(i).padStart(2, "0")}`,
        joinedAt: now,
        updatedAt: now + 50000,
        progress,
      };
    }
    writeFileSync(join(dir, `${hosted.code}.json`), JSON.stringify(session));

    const unfilteredBytes = Buffer.byteLength(
      JSON.stringify({
        code: session.code,
        closed: session.closed,
        createdAt: session.createdAt,
        lesson: { id: minimalLesson.id, title: minimalLesson.title },
        students: Object.values(session.students),
      }),
      "utf8",
    );

    const res1 = await GET(
      makeReq(hosted.code, { "x-host-token": hosted.token }),
    );
    expect(res1.status).toBe(200);
    const body1 = await res1.text();
    const projectedBytes = Buffer.byteLength(body1, "utf8");
    const parsed = JSON.parse(body1) as ClassState;
    expect(parsed.students).toHaveLength(MAX_STUDENTS);
    for (const st of parsed.students) {
      expect(Object.keys(st.progress)).toEqual([minimalLesson.id]);
    }
    // Projected payload should be >90% smaller than unfiltered 60 x 50 payload.
    expect(projectedBytes).toBeLessThan(unfilteredBytes / 10);

    const etag = res1.headers.get("etag")!;
    const res2 = await GET(
      makeReq(hosted.code, {
        "x-host-token": hosted.token,
        "if-none-match": etag,
      }),
    );
    expect(res2.status).toBe(304);
    expect((await res2.arrayBuffer()).byteLength).toBe(0);
  });
});
