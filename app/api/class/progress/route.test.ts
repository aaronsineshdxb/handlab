import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hostSession, joinSession, loadSession } from "@/lib/classroom/store";
import { POST } from "./route";

const unreachable = (): never => {
  throw new Error("unreachable");
};

const progressUrl = "http://127.0.0.1:3000/api/class/progress";

let dir: string;
let ipOctet = 10;
const originalEnv = process.env.HANDLAB_CLASSROOM_DIR;

function nextTestIp(): string {
  return `198.51.100.${ipOctet++}`;
}

function makeProgressReq(body: unknown, ip: string): Request {
  return new Request(progressUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "handlab-progress-route-"));
  process.env.HANDLAB_CLASSROOM_DIR = dir;
});

afterEach(() => {
  if (originalEnv === undefined) delete process.env.HANDLAB_CLASSROOM_DIR;
  else process.env.HANDLAB_CLASSROOM_DIR = originalEnv;
});

describe("POST /api/class/progress rate limiting and no-op suppression", () => {
  it("allows normal step-by-step uploads and persists each progression", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    const studentId = "student-normal-01";
    expect((await joinSession(hosted.code, studentId, "Ada")).ok).toBe(true);

    const ip = nextTestIp();
    for (let stepIdx = 0; stepIdx < 4; stepIdx++) {
      const res = await POST(
        makeProgressReq(
          {
            code: hosted.code,
            studentId,
            entry: {
              lessonId: "lesson-1",
              stepIdx,
              done: stepIdx === 3,
              score: (stepIdx + 1) / 4,
              updatedAt: 0,
              hintsUsed: stepIdx,
            },
          },
          ip,
        ),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ok: true,
        lessonId: null,
        closed: false,
      });
    }

    const session = await loadSession(hosted.code);
    expect(session?.students[studentId]?.progress["lesson-1"]).toMatchObject({
      lessonId: "lesson-1",
      stepIdx: 3,
      done: true,
      score: 1,
      hintsUsed: 3,
    });
  });

  it("throttles single-student bursts with HTTP 429 and retry-after while sparing classmates on the same NAT IP", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    const noisyStudent = "student-burst-001";
    const peerStudent = "student-peer-0002";
    expect((await joinSession(hosted.code, noisyStudent, "Burst")).ok).toBe(
      true,
    );
    expect((await joinSession(hosted.code, peerStudent, "Peer")).ok).toBe(true);

    const sharedNatIp = nextTestIp();
    const sessionFile = join(dir, `${hosted.code}.json`);
    const initialInode = statSync(sessionFile).ino;

    let okCount = 0;
    let limitedCount = 0;
    let inodeChanges = 0;
    let lastInode = initialInode;

    for (let i = 0; i < 60; i++) {
      const res = await POST(
        makeProgressReq(
          {
            code: hosted.code,
            studentId: noisyStudent,
            entry: {
              lessonId: "inert-lesson",
              stepIdx: 0,
              done: false,
              score: 0,
              updatedAt: 0,
            },
          },
          sharedNatIp,
        ),
      );
      if (res.status === 200) {
        okCount++;
      } else {
        expect(res.status).toBe(429);
        expect(Number(res.headers.get("retry-after"))).toBeGreaterThanOrEqual(
          1,
        );
        limitedCount++;
      }
      const currentInode = statSync(sessionFile).ino;
      if (currentInode !== lastInode) {
        inodeChanges++;
        lastInode = currentInode;
      }
    }

    expect(okCount).toBe(30);
    expect(limitedCount).toBe(30);
    // Only the very first upload of inert-lesson should rewrite <CODE>.json.
    expect(inodeChanges).toBe(1);

    // Another student behind the same school NAT IP is not blocked by the
    // noisy student's per-student limit.
    const peerRes = await POST(
      makeProgressReq(
        {
          code: hosted.code,
          studentId: peerStudent,
          entry: {
            lessonId: "inert-lesson",
            stepIdx: 1,
            done: true,
            score: 1,
            updatedAt: 0,
          },
        },
        sharedNatIp,
      ),
    );
    expect(peerRes.status).toBe(200);
  });

  it("enforces the higher per-IP ceiling across multiple student IDs", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();

    const floodIp = nextTestIp();
    // 120 distinct student IDs pass the per-student limit (1/30 each) and
    // fill the per-IP ceiling (120/60s).
    for (let i = 0; i < 120; i++) {
      const res = await POST(
        makeProgressReq(
          {
            code: hosted.code,
            studentId: `flood-student-${String(i).padStart(4, "0")}`,
            entry: {
              lessonId: "flood-lesson",
              stepIdx: 0,
              done: false,
              score: 0,
              updatedAt: 0,
            },
          },
          floodIp,
        ),
      );
      // Student has not joined, so store returns 404 (not 429).
      expect(res.status).toBe(404);
    }

    const blocked = await POST(
      makeProgressReq(
        {
          code: hosted.code,
          studentId: "flood-student-9999",
          entry: {
            lessonId: "flood-lesson",
            stepIdx: 0,
            done: false,
            score: 0,
            updatedAt: 0,
          },
        },
        floodIp,
      ),
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(
      1,
    );
  });
});
