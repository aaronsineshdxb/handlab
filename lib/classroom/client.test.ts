import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchClassState } from "./client";
import type { ClassState } from "./types";

const sampleState: ClassState = {
  code: "ABCDE",
  closed: false,
  createdAt: 1700000000000,
  lesson: { id: "lesson-1", title: "Lesson 1" },
  students: [],
};

afterEach(() => {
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
