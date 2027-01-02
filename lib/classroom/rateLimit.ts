/**
 * Bounded in-memory sliding-window rate limiter for classroom API routes.
 *
 * Keeps a Map of key -> request timestamps within `windowMs`, pruning expired
 * entries and evicting the oldest key whenever `maxKeys` is reached so memory
 * stays strictly bounded under randomized-key floods.
 */

export type RateLimitDecision =
  { allowed: true } | { allowed: false; retryAfterSec: number };

export interface SlidingWindowOptions {
  windowMs: number;
  maxRequests: number;
  maxKeys: number;
}

export class SlidingWindowRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxKeys: number;
  private readonly hits = new Map<string, number[]>();

  constructor(options: SlidingWindowOptions) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    this.maxKeys = options.maxKeys;
  }

  /** Check whether `key` is already at or above its limit without recording a hit. */
  peek(key: string, now: number = Date.now()): RateLimitDecision {
    const cutoff = now - this.windowMs;
    const existing = this.hits.get(key);
    if (!existing) return { allowed: true };
    const recent = existing.filter((t) => t > cutoff);
    if (recent.length === 0) {
      this.hits.delete(key);
      return { allowed: true };
    }
    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - now) / 1000),
      );
      return { allowed: false, retryAfterSec };
    }
    return { allowed: true };
  }

  /** Check and record a request for `key`. */
  check(key: string, now: number = Date.now()): RateLimitDecision {
    const cutoff = now - this.windowMs;

    if (this.hits.size >= this.maxKeys && !this.hits.has(key)) {
      for (const [existingKey, timestamps] of this.hits) {
        const recent = timestamps.filter((t) => t > cutoff);
        if (recent.length === 0) this.hits.delete(existingKey);
        else this.hits.set(existingKey, recent);
      }
      // If still full after pruning expired entries, evict oldest key.
      if (this.hits.size >= this.maxKeys) {
        const oldestKey = this.hits.keys().next().value;
        if (oldestKey !== undefined) this.hits.delete(oldestKey);
      }
    }

    const recent = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - now) / 1000),
      );
      this.hits.set(key, recent);
      return { allowed: false, retryAfterSec };
    }

    recent.push(now);
    this.hits.set(key, recent);
    return { allowed: true };
  }

  get size(): number {
    return this.hits.size;
  }

  clear(): void {
    this.hits.clear();
  }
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
