import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as hostPost } from "@/app/api/class/host/route";
import { POST as joinPost } from "@/app/api/class/join/route";
import { joinSession, hostSession, loadSession, recordProgress } from "./store";
import { MAX_HINTS, MAX_PROGRESS_STEP } from "./types";
import { MAX_SMALL_BODY_BYTES, readSmallBody } from "./http";

const unreachable = (): never => {
  throw new Error("unreachable");
};

const originalEnv = process.env.HANDLAB_CLASSROOM_DIR;

beforeEach(() => {
  process.env.HANDLAB_CLASSROOM_DIR = mkdtempSync(join(tmpdir(), "handlab-harden-"));
});

afterEach(() => {
  if (originalEnv === undefined) delete process.env.HANDLAB_CLASSROOM_DIR;
  else process.env.HANDLAB_CLASSROOM_DIR = originalEnv;
});

describe("progress uploads are stored bounded", () => {
  it("drops unknown fields and clamps the counts", () => {
    const hosted = hostSession(null);
    if ("error" in hosted) return unreachable();
    expect(joinSession(hosted.code, "abcd1234abcd", "Ada").ok).toBe(true);
    const posted = recordProgress(hosted.code, "abcd1234abcd", {
      lessonId: "class-lesson",
      stepIdx: 1e9,
      done: true,
      score: 1e308,
      updatedAt: 1,
      hintsUsed: -5,
      // Any extra key used to be spread straight into the session file.
      junk: "x".repeat(1000),
    });
    expect(posted.ok).toBe(true);
    const session = loadSession(hosted.code);
    if (!session) return unreachable();
    const entry = session.students["abcd1234abcd"]!.progress["class-lesson"]!;
    expect(entry).toEqual({
      lessonId: "class-lesson",
      stepIdx: MAX_PROGRESS_STEP,
      done: true,
      score: 1,
      updatedAt: expect.any(Number),
      hintsUsed: 0,
    });
    expect("junk" in entry).toBe(false);

    // …and a huge hint count lands on the ceiling, not on the roster.
    expect(recordProgress(hosted.code, "abcd1234abcd", {
      lessonId: "class-lesson",
      stepIdx: 0,
      done: false,
      score: 0,
      updatedAt: 1,
      hintsUsed: 1e9,
    }).ok).toBe(true);
    const after = loadSession(hosted.code);
    if (!after) return unreachable();
    expect(after.students["abcd1234abcd"]!.progress["class-lesson"]!.hintsUsed).toBe(MAX_HINTS);
  });
});

describe("small classroom bodies are capped before parsing", () => {
  const url = "http://localhost/api/class/join";

  it("reads an ordinary body", async () => {
    const req = new Request(url, { method: "POST", body: '{"code":"AB2CD"}' });
    const parsed = await readSmallBody(req);
    expect(parsed).toEqual({ value: { code: "AB2CD" } });
  });

  it("refuses a chunked body over the cap (no content-length to check)", async () => {
    const payload = new TextEncoder().encode("x".repeat(MAX_SMALL_BODY_BYTES + 1));
    // A stream body has no content-length up front, like a chunked request.
    const req = new Request(url, {
      method: "POST",
      // Node requires this for a stream body; it is not in lib.dom's type.
      duplex: "half",
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(payload);
          controller.close();
        },
      }),
    } as RequestInit);
    expect(req.headers.get("content-length")).toBeNull();
    expect(await readSmallBody(req)).toEqual({
      error: "request too large",
      status: 413,
    });
  });

  it("refuses a declared oversize body and a non-JSON one", async () => {
    const oversize = new Request(url, {
      method: "POST",
      headers: { "content-length": String(MAX_SMALL_BODY_BYTES + 1) },
      body: "{}",
    });
    expect(await readSmallBody(oversize)).toMatchObject({ status: 413 });
    const notJson = new Request(url, { method: "POST", body: "not json" });
    expect(await readSmallBody(notJson)).toEqual({
      error: "body must be JSON",
      status: 400,
    });
  });
});

describe("hosted lessons strip unknown fields before persistence and join", () => {
  it("strips extra keys from hosted lesson files and join responses while preserving optional fields", async () => {
    const dir = process.env.HANDLAB_CLASSROOM_DIR!;
    const hostReq = new Request("http://127.0.0.1:3000/api/class/host", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({
        lesson: {
          id: "inert-verify",
          title: "Inert {{n}}",
          level: "intro",
          domain: "geometry",
          topic: "shapes",
          extraMarker: "inert-test",
          vars: { n: { min: 1, max: 3, step: 1, decimals: 0, varMarker: "inert-test" } },
          objectives: ["Check {{n}}"],
          steps: [
            {
              id: "s1",
              title: "S1",
              prompt: "Place {{n}} cube.",
              level: "intro",
              hint: "Use a cube.",
              stepMarker: "inert-test",
              solution: {
                version: 1,
                sceneMarker: "inert-test",
                objects: [
                  {
                    s: "cube",
                    c: "#0D9488",
                    p: [0, 0, 0],
                    r: [0, 0, 0],
                    k: [1, 1, 1],
                    objMarker: "inert-test",
                  },
                ],
                chains: [],
              },
              checks: [
                {
                  kind: "place-count",
                  shape: "cube",
                  count: "{{n}}",
                  checkMarker: "inert-test",
                },
              ],
            },
          ],
        },
      }),
    });

    const hostRes = await hostPost(hostReq);
    expect(hostRes.status).toBe(201);
    const hosted = (await hostRes.json()) as { code: string; token: string };

    const sessionRaw = readFileSync(join(dir, `${hosted.code}.json`), "utf8");
    const lessonRaw = readFileSync(join(dir, `${hosted.code}.lesson.json`), "utf8");
    for (const marker of ["extraMarker", "varMarker", "stepMarker", "sceneMarker", "objMarker", "checkMarker"]) {
      expect(sessionRaw).not.toContain(marker);
      expect(lessonRaw).not.toContain(marker);
    }

    const joinReq = new Request("http://127.0.0.1:3000/api/class/join", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: hosted.code,
        studentId: "abcd1234abcd",
        name: "Ada",
      }),
    });
    const joinRes = await joinPost(joinReq);
    expect(joinRes.status).toBe(200);
    const joined = (await joinRes.json()) as { lesson: Record<string, unknown> };
    const joinedRaw = JSON.stringify(joined.lesson);
    for (const marker of ["extraMarker", "varMarker", "stepMarker", "sceneMarker", "objMarker", "checkMarker"]) {
      expect(joinedRaw).not.toContain(marker);
    }
    expect(joined.lesson).toEqual({
      id: "inert-verify",
      title: "Inert {{n}}",
      level: "intro",
      domain: "geometry",
      topic: "shapes",
      vars: { n: { min: 1, max: 3, step: 1, decimals: 0 } },
      objectives: ["Check {{n}}"],
      steps: [
        {
          id: "s1",
          title: "S1",
          prompt: "Place {{n}} cube.",
          level: "intro",
          hint: "Use a cube.",
          solution: {
            version: 1,
            objects: [{ s: "cube", c: "#0D9488", p: [0, 0, 0], r: [0, 0, 0], k: [1, 1, 1] }],
            chains: [],
          },
          checks: [{ kind: "place-count", shape: "cube", count: "{{n}}" }],
        },
      ],
    });
  });
});
