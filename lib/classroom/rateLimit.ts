/** Bounded in-memory sliding-window rate limiter shared by classroom API routes. */

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  maxKeys: number;
}

export type RateLimitResult =
  { allowed: true } | { allowed: false; retryAfterSec: number };

export interface SlidingWindowRateLimiter {
  check(
    key: string,
    now?: number,
    maxRequestsOverride?: number,
  ): RateLimitResult;
  reset(): void;
}

function shouldTrustProxyHeaders(): boolean {
  const raw = process.env.HANDLAB_TRUST_PROXY?.trim().toLowerCase();
  return raw !== "0" && raw !== "false" && raw !== "no";
}

/** Extract the best-effort client IP from forwarded headers, or "local" when
 *  connecting directly (or when HANDLAB_TRUST_PROXY is disabled). */
export function getClientIp(req: Request): string {
  if (shouldTrustProxyHeaders()) {
    const forwarded = req.headers.get("x-forwarded-for");
    if (forwarded) {
      const first = forwarded.split(",")[0]?.trim();
      if (first) return first;
    }
    const realIp = req.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }
  return "local";
}

/** Parse a positive integer environment variable, falling back when unset or invalid. */
export function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : fallback;
}

export function createSlidingWindowRateLimiter(
  config: RateLimitConfig,
): SlidingWindowRateLimiter {
  const hits = new Map<string, number[]>();

  return {
    check(
      key: string,
      now: number = Date.now(),
      maxRequestsOverride?: number,
    ): RateLimitResult {
      const limit = maxRequestsOverride ?? config.maxRequests;
      const cutoff = now - config.windowMs;

      if (hits.size >= config.maxKeys && !hits.has(key)) {
        for (const [entryKey, timestamps] of hits) {
          const recent = timestamps.filter((t) => t > cutoff);
          if (recent.length === 0) hits.delete(entryKey);
          else hits.set(entryKey, recent);
        }
        // If still full after pruning expired entries, evict oldest key.
        if (hits.size >= config.maxKeys) {
          const oldestKey = hits.keys().next().value;
          if (oldestKey !== undefined) hits.delete(oldestKey);
        }
      }

      const recent = (hits.get(key) ?? []).filter((t) => t > cutoff);
      if (recent.length >= limit) {
        const oldest = recent[0] ?? now;
        const retryAfterSec = Math.max(
          1,
          Math.ceil((oldest + config.windowMs - now) / 1000),
        );
        hits.set(key, recent);
        return { allowed: false, retryAfterSec };
      }

      recent.push(now);
      hits.set(key, recent);
      return { allowed: true };
    },

    reset(): void {
      hits.clear();
    },
  };
}
