import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchClassState,
  fetchStudentState,
  hostClass,
  postProgress,
  updateClassLesson,
} from "./client";
import type { ClassState, StudentClassState } from "./types";

const sampleState: ClassState = {
  code: "ABCDE",
  closed: false,
  createdAt: 1700000000000,
  lesson: { id: "lesson-1", title: "Lesson 1" },
  students: [],
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("fetchClassState", () => {
  it("sends x-host-token without If-None-Match when no etag is provided and returns modified state", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(sampleState), {
        status: 200,
        headers: { "content-type": "application/json", etag: '"etag-1"' },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchClassState("ABCDE", "tok-123");
    expect(res).toEqual({
      modified: true,
      state: sampleState,
      etag: '"etag-1"',
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/class/state?code=ABCDE");
    expect(init.headers).toEqual({ "x-host-token": "tok-123" });
    expect(init.cache).toBe("no-store");
  });

  it("sends If-None-Match when etag is provided and handles HTTP 304 without parsing JSON", async () => {
    const jsonSpy = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      status: 304,
      ok: false,
      headers: new Headers({ etag: '"etag-1"' }),
      json: jsonSpy,
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchClassState("ABCDE", "tok-123", '"etag-1"');
    expect(res).toEqual({ modified: false, etag: '"etag-1"' });
    expect(jsonSpy).not.toHaveBeenCalled();

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toEqual({
      "x-host-token": "tok-123",
      "if-none-match": '"etag-1"',
    });
  });

  it("forwards AbortSignal to fetch when provided", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(sampleState), {
        status: 200,
        headers: { "content-type": "application/json", etag: '"etag-1"' },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const res = await fetchClassState(
      "ABCDE",
      "tok-123",
      '"etag-0"',
      controller.signal,
    );
    expect(res).toEqual({
      modified: true,
      state: sampleState,
      etag: '"etag-1"',
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.signal).toBe(controller.signal);
    expect(init.headers).toEqual({
      "x-host-token": "tok-123",
      "if-none-match": '"etag-0"',
    });
  });

  it("throws with status on error responses", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "class not found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchClassState("ABCDE", "bad-tok")).rejects.toMatchObject({
      message: "class not found",
      status: 404,
    });
  });
});

describe("hostClass", () => {
  it("sends x-host-secret header with POST /api/class/host", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: "AB2CD", token: "tok-1" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await hostClass(null, "  my-secret  ");
    expect(res).toEqual({ code: "AB2CD", token: "tok-1" });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/class/host");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      "x-host-secret": "my-secret",
    });
  });
});

describe("postProgress", () => {
  const entry = {
    lessonId: "lesson-1",
    stepIdx: 2,
    done: true,
    score: 1,
    updatedAt: 1,
  };
  const reply = (status: number) => new Response("{}", { status });

  it("retries after a dropped connection and a server error, then stops", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(reply(500))
      .mockResolvedValue(reply(200));
    vi.stubGlobal("fetch", fetchMock);

    postProgress("ABCDE", "student-1", entry);
    await vi.runAllTimersAsync();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).entry).toEqual(entry);
  });

  it("retries past the one-minute limit when the server says too many uploads", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    const fetchMock = vi.fn(async () =>
      reply(Date.now() - start < 60_000 ? 429 : 200),
    );
    vi.stubGlobal("fetch", fetchMock);

    postProgress("ABCDE", "student-1", entry);
    await vi.runAllTimersAsync();

    expect((await fetchMock.mock.results.at(-1)?.value)?.status).toBe(200);
  });

  it("does not retry when the server refuses the upload", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(reply(410));
    vi.stubGlobal("fetch", fetchMock);

    postProgress("ABCDE", "student-1", entry);
    await vi.runAllTimersAsync();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up quietly when the class stays unreachable", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetchMock);

    postProgress("ABCDE", "student-1", entry);
    await vi.runAllTimersAsync();

    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("invokes onClassEnded on 404, 410, or closed: true without retrying", async () => {
    vi.useFakeTimers();
    const onClassEnded = vi.fn();

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(410)));
    postProgress("ABCDE", "student-1", entry, { onClassEnded });
    await vi.runAllTimersAsync();
    expect(onClassEnded).toHaveBeenLastCalledWith(410);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(404)));
    postProgress("ABCDE", "student-1", entry, { onClassEnded });
    await vi.runAllTimersAsync();
    expect(onClassEnded).toHaveBeenLastCalledWith(404);

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ ok: true, lessonId: "lesson-1", closed: true }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        ),
    );
    postProgress("ABCDE", "student-1", entry, { onClassEnded });
    await vi.runAllTimersAsync();
    expect(onClassEnded).toHaveBeenCalledTimes(3);
  });

  it("invokes onLessonMismatch when server lessonId differs from uploaded entry", async () => {
    vi.useFakeTimers();
    const onLessonMismatch = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ ok: true, lessonId: "lesson-2", closed: false }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        ),
    );

    postProgress("ABCDE", "student-1", entry, { onLessonMismatch });
    await vi.runAllTimersAsync();

    expect(onLessonMismatch).toHaveBeenCalledWith("lesson-2");
  });
});

describe("fetchStudentState", () => {
  const sampleStudentState: StudentClassState = {
    closed: false,
    lessonMeta: { id: "lesson-1", title: "Lesson 1" },
    lesson: null,
  };

  it("fetches /api/class/student-state with If-None-Match and handles 200 and 304", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(sampleStudentState), {
          status: 200,
          headers: { "content-type": "application/json", etag: '"stu-1"' },
        }),
      )
      .mockResolvedValueOnce({
        status: 304,
        ok: false,
        headers: new Headers({ etag: '"stu-1"' }),
        json: vi.fn(),
      });
    vi.stubGlobal("fetch", fetchMock);

    const first = await fetchStudentState("ABCDE");
    expect(first).toEqual({
      modified: true,
      state: sampleStudentState,
      etag: '"stu-1"',
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/class/student-state?code=ABCDE",
    );

    const controller = new AbortController();
    const second = await fetchStudentState(
      "ABCDE",
      '"stu-1"',
      controller.signal,
    );
    expect(second).toEqual({ modified: false, etag: '"stu-1"' });
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      headers: { "if-none-match": '"stu-1"' },
      cache: "no-store",
      signal: controller.signal,
    });
  });

  it("throws with status on 404/410 responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ error: "no class with that code is live" }),
          {
            status: 404,
            headers: { "content-type": "application/json" },
          },
        ),
      ),
    );
    await expect(fetchStudentState("ABCDE")).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("updateClassLesson", () => {
  it("sends code in query, token in x-host-token header, and lesson in body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          lesson: { id: "lesson-2", title: "Lesson 2" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const lesson = {
      id: "lesson-2",
      title: "Lesson 2",
      level: "intro" as const,
      objectives: ["Objective"],
      steps: [
        {
          id: "s1",
          title: "Step 1",
          prompt: "Prompt",
          level: "intro" as const,
          checks: [],
        },
      ],
    };

    const res = await updateClassLesson("K7M4P", "tok-1", lesson);
    expect(res).toEqual({
      ok: true,
      lesson: { id: "lesson-2", title: "Lesson 2" },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/class/lesson?code=K7M4P");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      "x-host-token": "tok-1",
    });
    expect(JSON.parse(String(init.body))).toEqual({ lesson });
  });

  it("supports clearing the assigned lesson with lesson: null", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, lesson: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await updateClassLesson("K7M4P", "tok-1", null);
    expect(res).toEqual({ ok: true, lesson: null });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/class/lesson?code=K7M4P");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      "x-host-token": "tok-1",
    });
    expect(JSON.parse(String(init.body))).toEqual({ lesson: null });
  });
});
