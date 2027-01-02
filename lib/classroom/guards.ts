/** Pre-body request guards shared by teacher-only classroom route handlers. */

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  maxKeys?: number;
}

export type RateLimitResult =
  { allowed: true } | { allowed: false; retryAfterSec: number };

export interface RateLimiter {
  check(key: string, now?: number): RateLimitResult;
}

/**
 * Fail-closed same-origin check: Host must be present, any Sec-Fetch-Site
 * header must be "same-origin", and either Origin must match Host or
 * Sec-Fetch-Site must equal "same-origin". Students never call teacher-only
 * routes, and non-browser / cross-site requests without matching origin
 * headers must be rejected.
 */
export function isSameOrigin(req: Request): boolean {
  const host = req.headers.get("host")?.trim();
  if (!host) return false;

  const site = req.headers.get("sec-fetch-site")?.trim();
  if (site && site !== "same-origin") return false;

  const origin = req.headers.get("origin")?.trim();
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  return site === "same-origin";
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local";
}

/** Require an explicit application/json media type before buffering a body. */
export function isJsonContentType(req: Request): boolean {
  const raw = req.headers.get("content-type");
  if (!raw) return false;
  const mediaType = raw.split(";", 1)[0]?.trim().toLowerCase();
  return mediaType === "application/json";
}

/**
 * In-memory sliding-window rate limiter keyed by client IP with bounded key
 * cardinality so abusive traffic cannot grow the map unboundedly.
 */
export function createRateLimiter({
  windowMs,
  maxRequests,
  maxKeys = 1000,
}: RateLimitOptions): RateLimiter {
  const hits = new Map<string, number[]>();

  return {
    check(key: string, now: number = Date.now()): RateLimitResult {
      const cutoff = now - windowMs;

      if (hits.size >= maxKeys && !hits.has(key)) {
        for (const [entryKey, timestamps] of hits) {
          const recent = timestamps.filter((t) => t > cutoff);
          if (recent.length === 0) hits.delete(entryKey);
          else hits.set(entryKey, recent);
        }
        // If still full after pruning expired entries, evict oldest key.
        if (hits.size >= maxKeys) {
          const oldestKey = hits.keys().next().value;
          if (oldestKey !== undefined) hits.delete(oldestKey);
        }
      }

      const recent = (hits.get(key) ?? []).filter((t) => t > cutoff);
      if (recent.length >= maxRequests) {
        const oldest = recent[0] ?? now;
        const retryAfterSec = Math.max(
          1,
          Math.ceil((oldest + windowMs - now) / 1000),
        );
        hits.set(key, recent);
        return { allowed: false, retryAfterSec };
      }

      recent.push(now);
      hits.set(key, recent);
      return { allowed: true };
    },
  };
}
