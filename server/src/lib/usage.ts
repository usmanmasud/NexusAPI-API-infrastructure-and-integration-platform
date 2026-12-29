import { all, one } from '../db.ts';
import { bufferUsage, day, onUsageFlushed, pendingUsage } from './writeBuffer.ts';

export type Metric = 'api_requests' | 'webhook_messages' | 'webhook_deliveries';

export function periodStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function periodEnd(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/** Record usage (buffered; written to the database within FLUSH_INTERVAL_MS). */
export function incrementUsage(orgId: string, metric: Metric, n = 1, ts = Date.now()) {
  bufferUsage(orgId, metric, n, ts);
}

// Short-lived cache of persisted period totals so quota checks don't hit the DB on every request.
const totals = new Map<string, { value: number; expires: number; period: string }>();
onUsageFlushed((flushed) => {
  for (const [k, n] of flushed) {
    const [orgId, metric, d] = k.split('|');
    const cached = totals.get(`${orgId}|${metric}`);
    if (cached && d >= cached.period) cached.value += n;
  }
});

/** Usage for the current billing period: persisted total plus this instance's unflushed counts. */
export async function periodUsage(orgId: string, metric: Metric, now = new Date()): Promise<number> {
  const from = day(periodStart(now).getTime());
  const to = day(periodEnd(now).getTime());
  const cacheKey = `${orgId}|${metric}`;
  let cached = totals.get(cacheKey);
  if (!cached || cached.expires < Date.now() || cached.period !== from) {
    const row = await one<{ total: number | null }>(
      'SELECT SUM(count) AS total FROM usage_daily WHERE org_id = ? AND metric = ? AND day >= ? AND day < ?',
      orgId, metric, from, to,
    );
    cached = { value: Number(row?.total ?? 0), expires: Date.now() + 5000, period: from };
    totals.set(cacheKey, cached);
  }
  return cached.value + pendingUsage(orgId, metric, from, to);
}

export function dailyUsage(orgId: string, since: Date) {
  return all<{ day: string; metric: Metric; count: number }>(
    'SELECT day, metric, count FROM usage_daily WHERE org_id = ? AND day >= ? ORDER BY day',
    orgId, day(since.getTime()),
  );
}
