/**
 * In-memory sliding-window rate limiter (weighted previous window).
 * For multi-instance deployments, swap this module for a Redis-backed implementation.
 */
interface Window {
  start: number;
  count: number;
  prev: number;
}

export interface RateResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetMs: number;
}

export class RateLimiter {
  private windows = new Map<string, Window>();
  private windowMs: number;
  constructor(windowMs = 60_000) {
    this.windowMs = windowMs;
    setInterval(() => this.sweep(), windowMs * 2).unref();
  }

  hit(key: string, limit: number, now = Date.now()): RateResult {
    const winStart = now - (now % this.windowMs);
    let w = this.windows.get(key);
    if (!w || w.start < winStart - this.windowMs) {
      w = { start: winStart, count: 0, prev: 0 };
    } else if (w.start < winStart) {
      w = { start: winStart, count: 0, prev: w.count };
    }
    this.windows.set(key, w);
    const elapsed = (now - winStart) / this.windowMs;
    const estimated = w.prev * (1 - elapsed) + w.count;
    const resetMs = winStart + this.windowMs - now;
    if (estimated >= limit) {
      return { allowed: false, limit, remaining: 0, resetMs };
    }
    w.count++;
    return { allowed: true, limit, remaining: Math.max(0, Math.floor(limit - estimated - 1)), resetMs };
  }

  reset() {
    this.windows.clear();
  }

  private sweep() {
    const cutoff = Date.now() - this.windowMs * 2;
    for (const [k, w] of this.windows) if (w.start < cutoff) this.windows.delete(k);
  }
}

export const limiter = new RateLimiter(60_000);
