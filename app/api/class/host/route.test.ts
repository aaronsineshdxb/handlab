import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "./route";

let dir: string;
const originalEnv = process.env.HANDLAB_CLASSROOM_DIR;
const originalHostSecret = process.env.HANDLAB_HOST_SECRET;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "handlab-host-route-"));
  process.env.HANDLAB_CLASSROOM_DIR = dir;
  process.env.HANDLAB_HOST_SECRET = "test-host-secret";
});

afterEach(() => {
  if (originalEnv === undefined) delete process.env.HANDLAB_CLASSROOM_DIR;
  else process.env.HANDLAB_CLASSROOM_DIR = originalEnv;
  if (originalHostSecret === undefined) delete process.env.HANDLAB_HOST_SECRET;
  else process.env.HANDLAB_HOST_SECRET = originalHostSecret;
});

function makeHostReq(lesson: unknown): Request {
  return new Request("http://localhost/api/class/host", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost",
      "sec-fetch-site": "same-origin",
      "x-host-secret": "test-host-secret",
    },
    body: JSON.stringify({ lesson }),
  });
}

const baseLesson = {
  id: "valid-lesson-1",
  title: "Valid Lesson",
  level: "intro" as const,
  objectives: ["Objective"],
  steps: [
    {
      id: "step-1",
      title: "Step 1",
      prompt: "Do it.",
      level: "intro" as const,
      checks: [],
    },
  ],
};

describe("POST /api/class/host lesson ID validation", () => {
  it.each(["a\r=INERT_MARKER", "a\n=1+1", "toString", "__proto__"])(
    "returns 400 when lesson.id is %j",
    async (id) => {
      const res = await POST(makeHostReq({ ...baseLesson, id }));
      expect(res.status).toBe(400);
    },
  );

  it("returns 201 for a valid lesson", async () => {
    const res = await POST(makeHostReq(baseLesson));
    expect(res.status).toBe(201);
  });

  it("returns 400 with structured field-level issues when lesson fields fail validation", async () => {
    const invalidLesson = {
      ...baseLesson,
      steps: [
        baseLesson.steps[0],
        {
          id: "step-2",
          title: "",
          prompt: "Measure an angle.",
          level: "intro" as const,
          checks: [{ kind: "angle-at", min: -5, max: 90 }],
        },
      ],
    };
    const res = await POST(makeHostReq(invalidLesson));
    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      error: string;
      issues: Array<{ path: string; label: string; reason: string }>;
    };
    expect(body.error).toContain("Step 2 title");
    expect(body.error).toContain("Step 2 check 1");
    expect(body.issues).toEqual([
      {
        path: "steps[1].title",
        label: "Step 2 title",
        reason: "Add a short title for this step.",
      },
      {
        path: "steps[1].checks[0].min",
        label: "Step 2 check 1",
        reason: "Angle minimum must be between 0 and 180.",
      },
    ]);
  });
});
