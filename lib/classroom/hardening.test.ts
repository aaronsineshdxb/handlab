import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { joinSession, hostSession, recordProgress, teacherState } from "./store";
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
  it("drops unknown fields and clamps the counts", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(true);
    const posted = await recordProgress(hosted.code, "abcd1234abcd", {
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
    const state = await teacherState(hosted.code, hosted.token);
    if (!state.ok) return unreachable();
    const entry = state.state.students[0]!.progress["class-lesson"]!;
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
    expect(
      (
        await recordProgress(hosted.code, "abcd1234abcd", {
          lessonId: "class-lesson",
          stepIdx: 0,
          done: false,
          score: 0,
          updatedAt: 1,
          hintsUsed: 1e9,
        })
      ).ok,
    ).toBe(true);
    const after = await teacherState(hosted.code, hosted.token);
    if (!after.ok) return unreachable();
    expect(after.state.students[0]!.progress["class-lesson"]!.hintsUsed).toBe(MAX_HINTS);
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
