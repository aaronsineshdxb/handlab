import { describe, expect, it } from "vitest";
import { getClientIp, SlidingWindowRateLimiter } from "./rateLimit";

describe("SlidingWindowRateLimiter", () => {
  it("allows up to maxRequests within the window and returns retryAfterSec when exceeded", () => {
    const limiter = new SlidingWindowRateLimiter({
      windowMs: 60_000,
      maxRequests: 3,
      maxKeys: 10,
    });

    expect(limiter.check("k1", 1_000)).toEqual({ allowed: true });
    expect(limiter.check("k1", 2_000)).toEqual({ allowed: true });
    expect(limiter.check("k1", 3_000)).toEqual({ allowed: true });

    const rejected = limiter.check("k1", 4_000);
    expect(rejected).toEqual({ allowed: false, retryAfterSec: 57 });

    // Peek reports the same rejection without mutating state.
    expect(limiter.peek("k1", 4_000)).toEqual({
      allowed: false,
      retryAfterSec: 57,
    });

    // Once the oldest hit expires (1_000 + 60_000 = 61_000), a new request succeeds.
    expect(limiter.peek("k1", 61_000)).toEqual({ allowed: true });
    expect(limiter.check("k1", 61_000)).toEqual({ allowed: true });
  });

  it("prunes expired keys and evicts the oldest key to stay bounded at maxKeys", () => {
    const limiter = new SlidingWindowRateLimiter({
      windowMs: 10_000,
      maxRequests: 2,
      maxKeys: 3,
    });

    expect(limiter.check("a", 1_000)).toEqual({ allowed: true });
    expect(limiter.check("b", 2_000)).toEqual({ allowed: true });
    expect(limiter.check("c", 3_000)).toEqual({ allowed: true });
    expect(limiter.size).toBe(3);

    // Adding a 4th key within the window evicts the oldest key ("a").
    expect(limiter.check("d", 4_000)).toEqual({ allowed: true });
    expect(limiter.size).toBe(3);

    // After the window elapses, expired keys are pruned before insertion.
    expect(limiter.check("e", 20_000)).toEqual({ allowed: true });
    expect(limiter.size).toBe(1);
  });
});

describe("getClientIp", () => {
  it("extracts the first x-forwarded-for entry, falls back to x-real-ip, then local", () => {
    expect(
      getClientIp(
        new Request("http://localhost/api/class/progress", {
          headers: { "x-forwarded-for": "203.0.113.10, 10.0.0.1" },
        }),
      ),
    ).toBe("203.0.113.10");

    expect(
      getClientIp(
        new Request("http://localhost/api/class/progress", {
          headers: { "x-real-ip": "198.51.100.42" },
        }),
      ),
    ).toBe("198.51.100.42");

    expect(
      getClientIp(new Request("http://localhost/api/class/progress")),
    ).toBe("local");
  });
});
