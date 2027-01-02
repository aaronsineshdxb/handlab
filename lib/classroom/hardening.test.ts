import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as hostPost } from "../../app/api/class/host/route";
import { POST as joinPost } from "../../app/api/class/join/route";
import { POST as lessonPost } from "../../app/api/class/lesson/route";
import * as lessonValidation from "../lessons/validation";
import {
  closeSession,
  hostSession,
  joinSession,
  loadSession,
  recordProgress,
} from "./store";
import { MAX_HINTS, MAX_PROGRESS_STEP, MAX_STUDENTS } from "./types";
import {
  MAX_LESSON_BODY_BYTES,
  MAX_SMALL_BODY_BYTES,
  readSmallBody,
} from "./http";
import { createSlidingWindowRateLimiter, getClientIp } from "./rateLimit";

const unreachable = (): never => {
  throw new Error("unreachable");
};

const originalEnv = process.env.HANDLAB_CLASSROOM_DIR;
const originalHostSecret = process.env.HANDLAB_HOST_SECRET;
const originalJoinRateLimitMax = process.env.HANDLAB_JOIN_RATE_LIMIT_MAX;
const originalTrustProxy = process.env.HANDLAB_TRUST_PROXY;

beforeEach(() => {
  process.env.HANDLAB_CLASSROOM_DIR = mkdtempSync(
    join(tmpdir(), "handlab-harden-"),
  );
  process.env.HANDLAB_HOST_SECRET = "test-teacher-secret";
  delete process.env.HANDLAB_JOIN_RATE_LIMIT_MAX;
  delete process.env.HANDLAB_TRUST_PROXY;
});

afterEach(() => {
  if (originalEnv === undefined) delete process.env.HANDLAB_CLASSROOM_DIR;
  else process.env.HANDLAB_CLASSROOM_DIR = originalEnv;
  if (originalHostSecret === undefined) delete process.env.HANDLAB_HOST_SECRET;
  else process.env.HANDLAB_HOST_SECRET = originalHostSecret;
  if (originalJoinRateLimitMax === undefined)
    delete process.env.HANDLAB_JOIN_RATE_LIMIT_MAX;
  else process.env.HANDLAB_JOIN_RATE_LIMIT_MAX = originalJoinRateLimitMax;
  if (originalTrustProxy === undefined) delete process.env.HANDLAB_TRUST_PROXY;
  else process.env.HANDLAB_TRUST_PROXY = originalTrustProxy;
});

describe("progress uploads are stored bounded", () => {
  it("drops unknown fields and clamps the counts", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    expect((await joinSession(hosted.code, "abcd1234abcd", "Ada")).ok).toBe(
      true,
    );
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
    const session = await loadSession(hosted.code);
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
    const after = await loadSession(hosted.code);
    if (!after) return unreachable();
    expect(
      after.students["abcd1234abcd"]!.progress["class-lesson"]!.hintsUsed,
    ).toBe(MAX_HINTS);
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
    const payload = new TextEncoder().encode(
      "x".repeat(MAX_SMALL_BODY_BYTES + 1),
    );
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

describe("POST /api/class/host hardening", () => {
  const hostUrl = "http://127.0.0.1:3000/api/class/host";
  let ipCounter = 1;

  function makeHostRequest(
    headers: Record<string, string>,
    body = '{"lesson":null}',
  ): Request {
    const merged: Record<string, string> = {
      "content-type": "application/json",
      "x-forwarded-for": `198.51.100.${ipCounter++}`,
      ...headers,
    };
    return new Request(hostUrl, {
      method: "POST",
      headers: merged,
      body,
    });
  }

  function sessionFileCount(): number {
    const dir = process.env.HANDLAB_CLASSROOM_DIR!;
    return readdirSync(dir).filter((f) => f.endsWith(".json")).length;
  }

  it("rejects requests missing Origin and Sec-Fetch-Site headers", async () => {
    const req = makeHostRequest({
      host: "127.0.0.1:3000",
      "x-host-secret": "test-teacher-secret",
    });
    const res = await hostPost(req);
    expect(res.status).toBe(403);
    expect(sessionFileCount()).toBe(0);
  });

  it("rejects requests missing Host header or with cross-origin headers", async () => {
    const noHost = makeHostRequest({
      "sec-fetch-site": "same-origin",
      "x-host-secret": "test-teacher-secret",
    });
    expect((await hostPost(noHost)).status).toBe(403);

    const crossOrigin = makeHostRequest({
      host: "127.0.0.1:3000",
      origin: "http://evil.example",
      "x-host-secret": "test-teacher-secret",
    });
    expect((await hostPost(crossOrigin)).status).toBe(403);

    const crossSite = makeHostRequest({
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "sec-fetch-site": "cross-site",
      "x-host-secret": "test-teacher-secret",
    });
    expect((await hostPost(crossSite)).status).toBe(403);

    const fetchSiteNone = makeHostRequest({
      host: "127.0.0.1:3000",
      "sec-fetch-site": "none",
      "x-host-secret": "test-teacher-secret",
    });
    expect((await hostPost(fetchSiteNone)).status).toBe(403);
    expect(sessionFileCount()).toBe(0);
  });

  it("rejects same-origin requests missing x-host-secret", async () => {
    const req = makeHostRequest({
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "sec-fetch-site": "same-origin",
    });
    const res = await hostPost(req);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("HANDLAB_HOST_SECRET");
    expect(sessionFileCount()).toBe(0);
  });

  it("rejects same-origin requests with a wrong or mismatched-length x-host-secret", async () => {
    const wrongSameLen = makeHostRequest({
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "x-host-secret": "test-teacher-secreX",
    });
    expect((await hostPost(wrongSameLen)).status).toBe(401);

    const wrongDiffLen = makeHostRequest({
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "x-host-secret": "short",
    });
    const res = await hostPost(wrongDiffLen);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("HANDLAB_HOST_SECRET");
    expect(sessionFileCount()).toBe(0);
  });

  it("accepts valid same-origin requests (including LAN IP and Sec-Fetch-Site) with correct secret", async () => {
    const byOrigin = makeHostRequest({
      host: "192.168.1.42:3000",
      origin: "http://192.168.1.42:3000",
      "x-host-secret": "test-teacher-secret",
    });
    const res1 = await hostPost(byOrigin);
    expect(res1.status).toBe(201);
    const data1 = (await res1.json()) as { code: string; token: string };
    expect(data1.code).toHaveLength(5);
    expect(data1.token.length).toBeGreaterThan(0);

    const byFetchSite = makeHostRequest({
      host: "127.0.0.1:3000",
      "sec-fetch-site": "same-origin",
      "x-host-secret": "test-teacher-secret",
    });
    const res2 = await hostPost(byFetchSite);
    expect(res2.status).toBe(201);
    expect(sessionFileCount()).toBe(2);
  });

  it("rate-limits repeated host requests from the same client IP", async () => {
    const ip = "203.0.113.77";
    for (let i = 0; i < 10; i++) {
      const req = new Request(hostUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "x-forwarded-for": ip,
          "x-host-secret": "wrong",
        },
        body: '{"lesson":null}',
      });
      expect((await hostPost(req)).status).toBe(401);
    }

    const throttled = new Request(hostUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        "x-forwarded-for": ip,
        "x-host-secret": "test-teacher-secret",
      },
      body: '{"lesson":null}',
    });
    const res = await hostPost(throttled);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(sessionFileCount()).toBe(0);
  });

  it("generates and logs a per-process startup secret once when HANDLAB_HOST_SECRET is unset", async () => {
    delete process.env.HANDLAB_HOST_SECRET;
    const g = globalThis as Record<symbol, string | undefined>;
    delete g[Symbol.for("handlab.hostSecret")];
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    try {
      const badReq = makeHostRequest({
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        "x-host-secret": "not-the-generated-secret",
      });
      expect((await hostPost(badReq)).status).toBe(401);
      expect(logSpy).toHaveBeenCalledTimes(1);

      const loggedLine = String(logSpy.mock.calls[0]?.[0] ?? "");
      const generatedSecret = loggedLine.split(": ").pop()?.trim() ?? "";
      expect(generatedSecret.length).toBeGreaterThanOrEqual(16);

      const goodReq = makeHostRequest({
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        "x-host-secret": generatedSecret,
      });
      expect((await hostPost(goodReq)).status).toBe(201);
      // Printed only once across subsequent requests.
      expect(logSpy).toHaveBeenCalledTimes(1);
    } finally {
      logSpy.mockRestore();
    }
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
        "x-host-secret": "test-teacher-secret",
      },
      body: JSON.stringify({
        lesson: {
          id: "inert-verify",
          title: "Inert {{n}}",
          level: "intro",
          domain: "geometry",
          topic: "shapes",
          extraMarker: "inert-test",
          vars: {
            n: {
              min: 1,
              max: 3,
              step: 1,
              decimals: 0,
              varMarker: "inert-test",
            },
          },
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
    const lessonRaw = readFileSync(
      join(dir, `${hosted.code}.lesson.json`),
      "utf8",
    );
    for (const marker of [
      "extraMarker",
      "varMarker",
      "stepMarker",
      "sceneMarker",
      "objMarker",
      "checkMarker",
    ]) {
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
    const joined = (await joinRes.json()) as {
      lesson: Record<string, unknown>;
    };
    const joinedRaw = JSON.stringify(joined.lesson);
    for (const marker of [
      "extraMarker",
      "varMarker",
      "stepMarker",
      "sceneMarker",
      "objMarker",
      "checkMarker",
    ]) {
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
            objects: [
              {
                s: "cube",
                c: "#0D9488",
                p: [0, 0, 0],
                r: [0, 0, 0],
                k: [1, 1, 1],
              },
            ],
            chains: [],
          },
          checks: [{ kind: "place-count", shape: "cube", count: "{{n}}" }],
        },
      ],
    });
  });
});

describe("POST /api/class/join rate limiting", () => {
  const joinUrl = "http://127.0.0.1:3000/api/class/join";

  function makeJoinRequest(
    ip: string,
    code: string,
    studentId: string,
    name: string,
  ): Request {
    return new Request(joinUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify({ code, studentId, name }),
    });
  }

  it("throttles rapid new joins from one client IP before filling MAX_STUDENTS while allowing other IPs and existing student rejoins", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();

    const attackerIp = "198.51.100.10";
    const legitIp = "198.51.100.20";

    const statuses: number[] = [];
    let firstThrottledRetryAfter: string | null = null;
    for (let i = 1; i <= MAX_STUDENTS; i++) {
      const id = `inert_student_${String(i).padStart(3, "0")}`;
      const res = await joinPost(
        makeJoinRequest(attackerIp, hosted.code, id, `Inert ${i}`),
      );
      statuses.push(res.status);
      if (res.status === 429 && firstThrottledRetryAfter === null) {
        firstThrottledRetryAfter = res.headers.get("retry-after");
      }
    }

    const okCount = statuses.filter((s) => s === 200).length;
    const throttledCount = statuses.filter((s) => s === 429).length;
    expect(okCount).toBe(5);
    expect(throttledCount).toBe(MAX_STUDENTS - 5);
    expect(Number(firstThrottledRetryAfter)).toBeGreaterThanOrEqual(1);

    // A second client IP can still join cleanly with HTTP 200.
    const legitRes = await joinPost(
      makeJoinRequest(legitIp, hosted.code, "legit_student_001", "Ada"),
    );
    expect(legitRes.status).toBe(200);

    // An existing student from the throttled IP can still rejoin (reload).
    const rejoinRes = await joinPost(
      makeJoinRequest(
        attackerIp,
        hosted.code,
        "inert_student_001",
        "Inert 1 Reloaded",
      ),
    );
    expect(rejoinRes.status).toBe(200);

    const session = await loadSession(hosted.code);
    if (!session) return unreachable();
    expect(Object.keys(session.students).length).toBe(6);
    expect(session.students["inert_student_001"]?.name).toBe(
      "Inert 1 Reloaded",
    );
    expect(session.students["legit_student_001"]?.name).toBe("Ada");
  });

  it("respects HANDLAB_JOIN_RATE_LIMIT_MAX for school NAT environments", async () => {
    process.env.HANDLAB_JOIN_RATE_LIMIT_MAX = "2";
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();

    const ip = "198.51.100.30";
    expect(
      (await joinPost(makeJoinRequest(ip, hosted.code, "student_nat_001", "A")))
        .status,
    ).toBe(200);
    expect(
      (await joinPost(makeJoinRequest(ip, hosted.code, "student_nat_002", "B")))
        .status,
    ).toBe(200);
    const third = await joinPost(
      makeJoinRequest(ip, hosted.code, "student_nat_003", "C"),
    );
    expect(third.status).toBe(429);
    expect(Number(third.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
  });
});

describe("sliding-window rate limiter helper", () => {
  it("expires hits after the window and bounds tracked keys", () => {
    const limiter = createSlidingWindowRateLimiter({
      windowMs: 1000,
      maxRequests: 2,
      maxKeys: 2,
    });

    expect(limiter.check("k1", 100)).toEqual({ allowed: true });
    expect(limiter.check("k1", 200)).toEqual({ allowed: true });
    expect(limiter.check("k1", 300)).toEqual({
      allowed: false,
      retryAfterSec: 1,
    });
    // After the first hit expires at t=1100, a new request is allowed.
    expect(limiter.check("k1", 1101)).toEqual({ allowed: true });

    // Adding more keys than maxKeys evicts the oldest key without throwing.
    expect(limiter.check("k2", 1200)).toEqual({ allowed: true });
    expect(limiter.check("k3", 1200)).toEqual({ allowed: true });
  });

  it("ignores forwarded headers when HANDLAB_TRUST_PROXY is disabled", () => {
    const req = new Request("http://127.0.0.1:3000/api/class/join", {
      headers: { "x-forwarded-for": "198.51.100.99, 10.0.0.1" },
    });
    expect(getClientIp(req)).toBe("198.51.100.99");

    process.env.HANDLAB_TRUST_PROXY = "false";
    expect(getClientIp(req)).toBe("local");
  });
});

describe("POST /api/class/lesson hardening", () => {
  const lessonBaseUrl = "http://127.0.0.1:3000/api/class/lesson";
  let lessonIpCounter = 1;

  const validLesson = {
    id: "switched-lesson",
    title: "Switched Lesson",
    level: "intro" as const,
    objectives: ["Switch live"],
    steps: [
      {
        id: "s1",
        title: "Step 1",
        prompt: "Place a cube.",
        level: "intro" as const,
        checks: [],
      },
    ],
  };

  function makeLessonRequest(
    options: {
      code?: string;
      headers?: Record<string, string>;
      body?: BodyInit;
    } = {},
  ): Request {
    const url = options.code
      ? `${lessonBaseUrl}?code=${encodeURIComponent(options.code)}`
      : lessonBaseUrl;
    const headers: Record<string, string> = {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      "x-forwarded-for": `198.51.101.${lessonIpCounter++}`,
      ...options.headers,
    };
    return new Request(url, {
      method: "POST",
      headers,
      body: options.body ?? JSON.stringify({ lesson: validLesson }),
    });
  }

  it("rejects cross-origin and missing-origin requests with 403 before reading the body", async () => {
    const sanitizeSpy = vi.spyOn(lessonValidation, "sanitizeLesson");
    try {
      const noOrigin = new Request(`${lessonBaseUrl}?code=AB2CD`, {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          "content-type": "text/plain",
          "x-forwarded-for": `198.51.101.${lessonIpCounter++}`,
        },
        body: '{"lesson":{}}',
      });
      const res1 = await lessonPost(noOrigin);
      expect(res1.status).toBe(403);
      expect(noOrigin.bodyUsed).toBe(false);

      const crossOrigin = makeLessonRequest({
        code: "AB2CD",
        headers: {
          origin: "http://evil.example",
          "sec-fetch-site": "cross-site",
        },
        body: '{"lesson":{}}',
      });
      expect((await lessonPost(crossOrigin)).status).toBe(403);
      expect(crossOrigin.bodyUsed).toBe(false);
      expect(sanitizeSpy).not.toHaveBeenCalled();
    } finally {
      sanitizeSpy.mockRestore();
    }
  });

  it("rejects non-JSON Content-Type with 415 before reading or validating the body", async () => {
    const sanitizeSpy = vi.spyOn(lessonValidation, "sanitizeLesson");
    try {
      const req = makeLessonRequest({
        code: "AB2CD",
        headers: {
          "content-type": "text/plain",
          "x-host-token": "not-a-valid-token",
        },
        body: '{"lesson":{}}',
      });
      const res = await lessonPost(req);
      expect(res.status).toBe(415);
      const body = (await res.json()) as { error: string };
      expect(body.error).not.toContain(
        "assigned lesson JSON failed validation",
      );
      expect(req.bodyUsed).toBe(false);
      expect(sanitizeSpy).not.toHaveBeenCalled();
    } finally {
      sanitizeSpy.mockRestore();
    }
  });

  it("rejects unauthenticated requests missing x-host-token with 401 before reading the body", async () => {
    const sanitizeSpy = vi.spyOn(lessonValidation, "sanitizeLesson");
    try {
      const req = makeLessonRequest({
        code: "AB2CD",
        headers: {
          "content-length": String(MAX_LESSON_BODY_BYTES + 1),
        },
        body: '{"lesson":{}}',
      });
      const res = await lessonPost(req);
      expect(res.status).toBe(401);
      expect(req.bodyUsed).toBe(false);
      expect(sanitizeSpy).not.toHaveBeenCalled();
    } finally {
      sanitizeSpy.mockRestore();
    }
  });

  it("returns uniform 404 for unknown codes or wrong tokens and 410 for closed sessions before reading the body", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();

    const sanitizeSpy = vi.spyOn(lessonValidation, "sanitizeLesson");
    try {
      const unknownReq = makeLessonRequest({
        code: "ZZZZZ",
        headers: { "x-host-token": hosted.token },
        body: '{"lesson":{}}',
      });
      const unknownRes = await lessonPost(unknownReq);
      expect(unknownRes.status).toBe(404);
      expect(await unknownRes.json()).toEqual({ error: "class not found" });
      expect(unknownReq.bodyUsed).toBe(false);

      const wrongTokenReq = makeLessonRequest({
        code: hosted.code,
        headers: { "x-host-token": "wrong-token" },
        body: '{"lesson":{}}',
      });
      const wrongTokenRes = await lessonPost(wrongTokenReq);
      expect(wrongTokenRes.status).toBe(404);
      expect(await wrongTokenRes.json()).toEqual({ error: "class not found" });
      expect(wrongTokenReq.bodyUsed).toBe(false);

      expect((await closeSession(hosted.code, hosted.token)).ok).toBe(true);
      const closedReq = makeLessonRequest({
        code: hosted.code,
        headers: { "x-host-token": hosted.token },
        body: '{"lesson":{}}',
      });
      const closedRes = await lessonPost(closedReq);
      expect(closedRes.status).toBe(410);
      expect(await closedRes.json()).toEqual({ error: "this class has ended" });
      expect(closedReq.bodyUsed).toBe(false);
      expect(sanitizeSpy).not.toHaveBeenCalled();
    } finally {
      sanitizeSpy.mockRestore();
    }
  });

  it("rate-limits burst requests from the same client IP with 429 and retry-after", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();
    const ip = "203.0.113.88";

    for (let i = 0; i < 10; i++) {
      const req = makeLessonRequest({
        code: hosted.code,
        headers: { "x-forwarded-for": ip },
        body: '{"lesson":{}}',
      });
      expect((await lessonPost(req)).status).toBe(401);
      expect(req.bodyUsed).toBe(false);
    }

    const throttled = makeLessonRequest({
      code: hosted.code,
      headers: {
        "x-forwarded-for": ip,
        "x-host-token": hosted.token,
      },
      body: '{"lesson":{}}',
    });
    const res = await lessonPost(throttled);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(throttled.bodyUsed).toBe(false);
  });

  it("enforces MAX_LESSON_BODY_BYTES, validates once, accepts x-class-code, and updates or clears atomically", async () => {
    const hosted = await hostSession(null);
    if ("error" in hosted) return unreachable();

    const oversize = makeLessonRequest({
      code: hosted.code,
      headers: {
        "x-host-token": hosted.token,
        "content-length": String(MAX_LESSON_BODY_BYTES + 1),
      },
      body: "{}",
    });
    expect((await lessonPost(oversize)).status).toBe(413);

    const invalidPayload = makeLessonRequest({
      code: hosted.code,
      headers: { "x-host-token": hosted.token },
      body: JSON.stringify({
        lesson: { id: "bad-lesson", steps: [] },
      }),
    });
    expect((await lessonPost(invalidPayload)).status).toBe(400);

    const sanitizeSpy = vi.spyOn(lessonValidation, "sanitizeLesson");
    try {
      const okReq = makeLessonRequest({
        code: hosted.code,
        headers: { "x-host-token": hosted.token },
        body: JSON.stringify({ lesson: validLesson }),
      });
      const okRes = await lessonPost(okReq);
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toEqual({
        ok: true,
        lesson: { id: "switched-lesson", title: "Switched Lesson" },
      });
      expect(sanitizeSpy).toHaveBeenCalledTimes(1);
    } finally {
      sanitizeSpy.mockRestore();
    }

    const clearReq = makeLessonRequest({
      headers: {
        "x-class-code": hosted.code,
        "x-host-token": hosted.token,
      },
      body: JSON.stringify({ lesson: null }),
    });
    const clearRes = await lessonPost(clearReq);
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({ ok: true, lesson: null });
  });
});
