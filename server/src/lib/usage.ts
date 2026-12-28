import { all, one, run } from '../db.ts';

export type Metric = 'api_requests' | 'webhook_messages' | 'webhook_deliveries';

const day = (ts = Date.now()) => new Date(ts).toISOString().slice(0, 10);

export function periodStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function periodEnd(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

export function incrementUsage(orgId: string, metric: Metric, n = 1, ts = Date.now()) {
  run(
    `INSERT INTO usage_daily (org_id, metric, day, count) VALUES (?, ?, ?, ?)
     ON CONFLICT (org_id, metric, day) DO UPDATE SET count = count + excluded.count`,
    orgId, metric, day(ts), n,
  );
}

export function periodUsage(orgId: string, metric: Metric, now = new Date()): number {
  const row = one<{ total: number | null }>(
    'SELECT SUM(count) AS total FROM usage_daily WHERE org_id = ? AND metric = ? AND day >= ? AND day < ?',
    orgId, metric, day(periodStart(now).getTime()), day(periodEnd(now).getTime()),
  );
  return row?.total ?? 0;
}

export function dailyUsage(orgId: string, since: Date) {
  return all<{ day: string; metric: Metric; count: number }>(
    'SELECT day, metric, count FROM usage_daily WHERE org_id = ? AND day >= ? ORDER BY day',
    orgId, day(since.getTime()),
  );
}
