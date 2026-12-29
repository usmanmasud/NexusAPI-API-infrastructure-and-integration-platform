import { config } from '../config.ts';
import { insertMany, run, tx, type Param } from '../db.ts';
import { logger } from './logger.ts';
import { metrics } from './metrics.ts';

/**
 * Write-behind buffer for high-volume, latency-insensitive writes on the gateway hot path:
 * request logs, usage counters and API-key "last used" timestamps. Flushed every
 * FLUSH_INTERVAL_MS (default 1s) in batched statements, and on shutdown.
 */
const MAX_QUEUED_LOGS = 100_000;
let logs: Record<string, Param>[] = [];
let usage = new Map<string, number>(); // "orgId|metric|day" -> count
let keyUse = new Map<string, number>(); // keyId -> last used ts
let flushing: Promise<void> | null = null;
let timer: NodeJS.Timeout | null = null;
const flushListeners: ((flushed: Map<string, number>) => void)[] = [];

export const day = (ts = Date.now()) => new Date(ts).toISOString().slice(0, 10);

export function bufferLog(row: Record<string, Param>) {
  if (logs.length >= MAX_QUEUED_LOGS) {
    metrics.droppedLogs.inc();
    return;
  }
  logs.push(row);
  if (logs.length >= 1000) void flushWrites();
}

export function bufferUsage(orgId: string, metric: string, n = 1, ts = Date.now()) {
  const k = `${orgId}|${metric}|${day(ts)}`;
  usage.set(k, (usage.get(k) ?? 0) + n);
}

export function touchKey(keyId: string) {
  keyUse.set(keyId, Date.now());
}

/** Unflushed usage for an org/metric between two days (inclusive start, exclusive end). */
export function pendingUsage(orgId: string, metric: string, fromDay: string, toDay: string): number {
  let total = 0;
  for (const [k, n] of usage) {
    const [o, m, d] = k.split('|');
    if (o === orgId && m === metric && d >= fromDay && d < toDay) total += n;
  }
  return total;
}

export function onUsageFlushed(fn: (flushed: Map<string, number>) => void) {
  flushListeners.push(fn);
}

export function bufferStats() {
  return { logs: logs.length, usageKeys: usage.size, keys: keyUse.size };
}

async function doFlush() {
  const batchLogs = logs;
  const batchUsage = usage;
  const batchKeys = keyUse;
  logs = [];
  usage = new Map();
  keyUse = new Map();

  if (batchLogs.length) {
    try {
      await insertMany('request_logs', batchLogs);
      metrics.flushedLogs.inc({}, batchLogs.length);
    } catch (err) {
      logger.error('failed to flush request logs', { count: batchLogs.length, err: String(err) });
      if (logs.length + batchLogs.length <= MAX_QUEUED_LOGS) logs.unshift(...batchLogs);
    }
  }

  if (batchUsage.size) {
    try {
      await tx(async () => {
        for (const [k, n] of batchUsage) {
          const [orgId, metric, d] = k.split('|');
          await run(
            `INSERT INTO usage_daily (org_id, metric, day, count) VALUES (?, ?, ?, ?)
             ON CONFLICT (org_id, metric, day) DO UPDATE SET count = usage_daily.count + excluded.count`,
            orgId, metric, d, n,
          );
        }
      });
      flushListeners.forEach((fn) => fn(batchUsage));
    } catch (err) {
      // Usage drives billing: never drop it, merge back for the next attempt.
      logger.error('failed to flush usage', { err: String(err) });
      for (const [k, n] of batchUsage) usage.set(k, (usage.get(k) ?? 0) + n);
    }
  }

  if (batchKeys.size) {
    try {
      for (const [id, ts] of batchKeys) await run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', ts, id);
    } catch (err) {
      logger.warn('failed to flush key usage', { err: String(err) });
    }
  }
}

/** Flush now. Concurrent callers share the in-progress flush, then run one more to catch late writes. */
export async function flushWrites(): Promise<void> {
  while (flushing) await flushing;
  if (!logs.length && !usage.size && !keyUse.size) return;
  flushing = doFlush().finally(() => (flushing = null));
  await flushing;
}

export function startWriteBuffer() {
  if (timer) return;
  timer = setInterval(() => void flushWrites().catch(() => undefined), config.flushIntervalMs);
  timer.unref();
}

export async function stopWriteBuffer() {
  if (timer) clearInterval(timer);
  timer = null;
  await flushWrites();
}
