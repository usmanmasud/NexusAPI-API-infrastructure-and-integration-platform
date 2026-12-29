import { config } from '../config.ts';
import { publish, subscribe } from './redis.ts';

interface Entry {
  value: unknown;
  expires: number;
  tags: string[];
}

/**
 * Small in-process TTL cache for hot-path lookups (API keys, services, routes, flows, orgs).
 * Entries are tagged (e.g. "org:<id>") and invalidated by tag on writes; with Redis configured,
 * invalidations are broadcast so every instance drops stale entries immediately.
 */
class TaggedCache {
  private map = new Map<string, Entry>();
  private inflight = new Map<string, Promise<unknown>>();
  private max: number;
  hits = 0;
  misses = 0;
  constructor(max = 50_000) {
    this.max = max;
  }

  get<T>(key: string): T | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.expires < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return e.value as T;
  }

  has(key: string) {
    return this.get(key) !== undefined || (this.map.has(key) && this.map.get(key)!.expires >= Date.now());
  }

  set(key: string, value: unknown, tags: string[] = [], ttl = config.cacheTtlMs) {
    if (this.map.size >= this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { value, expires: Date.now() + ttl, tags });
  }

  /** Get-or-load with request coalescing so a cold key triggers a single DB query. */
  async wrap<T>(key: string, tags: (v: T) => string[], load: () => Promise<T>, ttl?: number): Promise<T> {
    const e = this.map.get(key);
    if (e && e.expires >= Date.now()) {
      this.hits++;
      return e.value as T;
    }
    this.misses++;
    let p = this.inflight.get(key) as Promise<T> | undefined;
    if (!p) {
      p = load().then((v) => {
        this.set(key, v, tags(v), v == null ? Math.min(ttl ?? config.cacheTtlMs, 5000) : ttl);
        return v;
      });
      this.inflight.set(key, p);
      p.finally(() => this.inflight.delete(key)).catch(() => undefined);
    }
    return p;
  }

  invalidateTag(tag: string) {
    for (const [k, e] of this.map) if (e.tags.includes(tag)) this.map.delete(k);
  }

  delete(key: string) {
    this.map.delete(key);
  }

  clear() {
    this.map.clear();
  }

  get size() {
    return this.map.size;
  }
}

export const cache = new TaggedCache();

const CHANNEL = 'nexus:invalidate';
void subscribe(CHANNEL, (tag) => cache.invalidateTag(tag));

/** Drop everything cached for an organization, on this instance and (via Redis) all others. */
export function invalidateOrg(orgId: string) {
  const tag = `org:${orgId}`;
  cache.invalidateTag(tag);
  void publish(CHANNEL, tag);
}
