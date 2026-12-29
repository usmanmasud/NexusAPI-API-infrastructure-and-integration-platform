import { logger } from './logger.ts';
import { redis } from './redis.ts';

export interface RateResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetMs: number;
}

interface Window {
  start: number;
  count: number;
  prev: number;
}

/** In-memory sliding-window limiter (weighted previous window). Used when Redis is not configured. */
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
    if (!w || w.start < winStart - this.windowMs) w = { start: winStart, count: 0, prev: 0 };
    else if (w.start < winStart) w = { start: winStart, count: 0, prev: w.count };
    this.windows.set(key, w);
    const elapsed = (now - winStart) / this.windowMs;
    const estimated = w.prev * (1 - elapsed) + w.count;
    const resetMs = winStart + this.windowMs - now;
    if (estimated >= limit) return { allowed: false, limit, remaining: 0, resetMs };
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

// Same algorithm, executed atomically in Redis so limits hold across every instance.
const SCRIPT = `
local c = tonumber(redis.call('GET', KEYS[1]) or '0')
local p = tonumber(redis.call('GET', KEYS[2]) or '0')
local est = p * (1 - tonumber(ARGV[2])) + c
if est >= tonumber(ARGV[1]) then return {0, math.floor(est)} end
c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[3]) end
return {1, math.floor(est + 1)}`;

const WINDOW_MS = 60_000;
const memory = new RateLimiter(WINDOW_MS);

export const limiter = {
  async hit(key: string, limit: number): Promise<RateResult> {
    const client = redis();
    if (!client) return memory.hit(key, limit);
    const now = Date.now();
    const start = now - (now % WINDOW_MS);
    const resetMs = start + WINDOW_MS - now;
    try {
      const [allowed, used] = (await client.eval(SCRIPT, {
        keys: [`rl:${key}:${start}`, `rl:${key}:${start - WINDOW_MS}`],
        arguments: [String(limit), String((now - start) / WINDOW_MS), String(WINDOW_MS * 2)],
      })) as [number, number];
      return { allowed: allowed === 1, limit, remaining: Math.max(0, limit - used), resetMs };
    } catch (err) {
      logger.warn('redis rate limit failed, using local limiter', { err: String(err) });
      return memory.hit(key, limit);
    }
  },
  reset: () => memory.reset(),
};
