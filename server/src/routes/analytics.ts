import { Router } from 'express';
import { z } from 'zod';
import { all, one } from '../db.ts';
import { notFound } from '../lib/errors.ts';
import { orgId, requireAuth } from '../middleware/auth.ts';

export const router = Router();

const RANGES = {
  '1h': { span: 3_600_000, bucket: 120_000 },
  '24h': { span: 86_400_000, bucket: 3_600_000 },
  '7d': { span: 7 * 86_400_000, bucket: 6 * 3_600_000 },
  '30d': { span: 30 * 86_400_000, bucket: 86_400_000 },
} as const;

const TRAFFIC = "kind IN ('service', 'flow')";

async function percentile(org: string, since: number, p: number, total: number, extra = '', params: unknown[] = []): Promise<number | null> {
  if (!total) return null;
  const offset = Math.min(total - 1, Math.floor(total * p));
  const row = await one<{ latency_ms: number }>(
    `SELECT latency_ms FROM request_logs WHERE org_id = ? AND created_at >= ? AND ${TRAFFIC} ${extra} ORDER BY latency_ms LIMIT 1 OFFSET ?`,
    org, since, ...(params as any[]), offset,
  );
  return row?.latency_ms ?? null;
}

router.get('/metrics/overview', requireAuth('read'), async (req, res) => {
  const q = z.object({ range: z.enum(['1h', '24h', '7d', '30d']).default('24h'), serviceId: z.string().optional() }).parse(req.query);
  const { span, bucket } = RANGES[q.range];
  const org = orgId(req);
  const now = Date.now();
  const start = Math.floor((now - span) / bucket) * bucket + bucket;
  const filter = q.serviceId ? 'AND target_id = ?' : '';
  const fparams = q.serviceId ? [q.serviceId] : [];

  const totals = (await one(
    `SELECT COUNT(*) AS requests, SUM(CASE WHEN status >= 500 THEN 1 ELSE 0 END) AS errors, SUM(CASE WHEN status >= 400 AND status < 500 THEN 1 ELSE 0 END) AS client_errors,
            AVG(latency_ms) AS avg_latency, SUM(res_bytes) AS bytes_out, COUNT(DISTINCT api_key_id) AS consumers
       FROM request_logs WHERE org_id = ? AND created_at >= ? AND ${TRAFFIC} ${filter}`,
    org, start, ...fparams,
  ))!;
  const prev = (await one(
    `SELECT COUNT(*) AS requests, SUM(CASE WHEN status >= 500 THEN 1 ELSE 0 END) AS errors FROM request_logs
      WHERE org_id = ? AND created_at >= ? AND created_at < ? AND ${TRAFFIC} ${filter}`,
    org, start - span, start, ...fparams,
  ))!;

  const series = await all(
    `SELECT CAST((created_at - ?) / ? AS INTEGER) AS b, COUNT(*) AS requests, SUM(CASE WHEN status >= 500 THEN 1 ELSE 0 END) AS errors,
            SUM(CASE WHEN status >= 400 AND status < 500 THEN 1 ELSE 0 END) AS client_errors, AVG(latency_ms) AS avg_latency
       FROM request_logs WHERE org_id = ? AND created_at >= ? AND ${TRAFFIC} ${filter} GROUP BY b`,
    start, bucket, org, start, ...fparams,
  );
  const byBucket = new Map(series.map((r) => [Math.floor(r.b), r]));
  const buckets = Math.round(span / bucket);
  const timeseries = Array.from({ length: buckets }, (_, i) => {
    const r = byBucket.get(i);
    return {
      t: start + i * bucket,
      requests: r?.requests ?? 0,
      errors: r?.errors ?? 0,
      clientErrors: r?.client_errors ?? 0,
      avgLatencyMs: r?.avg_latency ? Math.round(r.avg_latency) : null,
    };
  });

  const byService = (await all(
    `SELECT target_slug AS name, kind, COUNT(*) AS requests, SUM(CASE WHEN status >= 500 THEN 1 ELSE 0 END) AS errors, AVG(latency_ms) AS avg_latency
       FROM request_logs WHERE org_id = ? AND created_at >= ? AND ${TRAFFIC} GROUP BY target_slug, kind ORDER BY requests DESC LIMIT 10`,
    org, start,
  )).map((r) => ({ name: r.name, kind: r.kind, requests: r.requests, errors: r.errors, avgLatencyMs: Math.round(r.avg_latency) }));

  const byStatus = await all(
    `SELECT status, COUNT(*) AS count FROM request_logs WHERE org_id = ? AND created_at >= ? AND ${TRAFFIC} ${filter}
      GROUP BY status ORDER BY count DESC LIMIT 12`,
    org, start, ...fparams,
  );

  const byConsumer = await all(
    `SELECT l.api_key_id AS id, k.name, k.prefix, COUNT(*) AS requests FROM request_logs l LEFT JOIN api_keys k ON k.id = l.api_key_id
      WHERE l.org_id = ? AND l.created_at >= ? AND l.kind IN ('service', 'flow') AND l.api_key_id IS NOT NULL
      GROUP BY l.api_key_id, k.name, k.prefix ORDER BY requests DESC LIMIT 5`,
    org, start,
  );

  const webhooks = (await one(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
            SUM(CASE WHEN status IN ('pending', 'retrying') THEN 1 ELSE 0 END) AS pending
       FROM deliveries WHERE org_id = ? AND created_at >= ?`,
    org, start,
  ))!;
  const events = (await one<{ n: number }>('SELECT COUNT(*) AS n FROM messages WHERE org_id = ? AND created_at >= ?', org, start))!.n;
  const monitors = (await one(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'up' AND paused = 0 THEN 1 ELSE 0 END) AS up, SUM(CASE WHEN status = 'down' AND paused = 0 THEN 1 ELSE 0 END) AS down FROM monitors WHERE org_id = ?`,
    org,
  ))!;

  const total = totals.requests ?? 0;
  const done = (webhooks.success ?? 0) + (webhooks.failed ?? 0);
  res.json({
    range: q.range,
    totals: {
      requests: total,
      errors: totals.errors ?? 0,
      clientErrors: totals.client_errors ?? 0,
      errorRate: total ? Math.round(((totals.errors ?? 0) / total) * 10000) / 100 : 0,
      avgLatencyMs: totals.avg_latency ? Math.round(totals.avg_latency) : null,
      p50LatencyMs: await percentile(org, start, 0.5, total, filter, fparams),
      p95LatencyMs: await percentile(org, start, 0.95, total, filter, fparams),
      p99LatencyMs: await percentile(org, start, 0.99, total, filter, fparams),
      bytesOut: totals.bytes_out ?? 0,
      consumers: totals.consumers ?? 0,
      previousRequests: prev.requests ?? 0,
      previousErrors: prev.errors ?? 0,
    },
    timeseries,
    byService,
    byStatus,
    byConsumer,
    webhooks: {
      events,
      deliveries: webhooks.total ?? 0,
      success: webhooks.success ?? 0,
      failed: webhooks.failed ?? 0,
      pending: webhooks.pending ?? 0,
      successRate: done ? Math.round(((webhooks.success ?? 0) / done) * 1000) / 10 : null,
    },
    monitors: { total: monitors.total ?? 0, up: monitors.up ?? 0, down: monitors.down ?? 0 },
  });
});

// ---------- Request logs ----------

router.get('/logs', requireAuth('read'), async (req, res) => {
  const q = z
    .object({
      limit: z.coerce.number().int().min(1).max(200).default(50),
      before: z.coerce.number().int().optional(),
      status: z.enum(['2xx', '3xx', '4xx', '5xx']).optional(),
      targetId: z.string().optional(),
      apiKeyId: z.string().optional(),
      method: z.string().optional(),
      kind: z.enum(['service', 'flow', 'console']).optional(),
      search: z.string().max(200).optional(),
    })
    .parse(req.query);
  const where = ['l.org_id = ?', 'l.created_at < ?'];
  const params: any[] = [orgId(req), q.before ?? Number.MAX_SAFE_INTEGER];
  if (q.status) {
    const base = Number(q.status[0]) * 100;
    where.push('l.status >= ? AND l.status < ?');
    params.push(base, base + 100);
  }
  if (q.targetId) (where.push('l.target_id = ?'), params.push(q.targetId));
  if (q.apiKeyId) (where.push('l.api_key_id = ?'), params.push(q.apiKeyId));
  if (q.method) (where.push('l.method = ?'), params.push(q.method.toUpperCase()));
  if (q.kind) (where.push('l.kind = ?'), params.push(q.kind));
  if (q.search) (where.push("(LOWER(l.path) LIKE LOWER(?) ESCAPE '\\' OR l.id = ?)"), params.push(`%${q.search.replace(/[%_]/g, '\\$&')}%`, q.search));
  const rows = await all(
    `SELECT l.*, k.name AS key_name, k.prefix AS key_prefix FROM request_logs l LEFT JOIN api_keys k ON k.id = l.api_key_id
      WHERE ${where.join(' AND ')} ORDER BY l.created_at DESC LIMIT ?`,
    ...params, q.limit + 1,
  );
  const hasMore = rows.length > q.limit;
  const data = (hasMore ? rows.slice(0, q.limit) : rows).map(publicLog);
  res.json({ data, nextCursor: hasMore ? data[data.length - 1].createdAt : null });
});

const publicLog = (l: any) => ({
  id: l.id,
  kind: l.kind,
  targetId: l.target_id,
  targetSlug: l.target_slug,
  apiKey: l.api_key_id ? { id: l.api_key_id, name: l.key_name, prefix: l.key_prefix } : null,
  method: l.method,
  path: l.path,
  status: l.status,
  latencyMs: l.latency_ms,
  upstreamLatencyMs: l.upstream_latency_ms,
  reqBytes: l.req_bytes,
  resBytes: l.res_bytes,
  ip: l.ip,
  userAgent: l.user_agent,
  error: l.error,
  createdAt: l.created_at,
});

router.get('/logs/:id', requireAuth('read'), async (req, res) => {
  const l = await one(
    'SELECT l.*, k.name AS key_name, k.prefix AS key_prefix FROM request_logs l LEFT JOIN api_keys k ON k.id = l.api_key_id WHERE l.id = ? AND l.org_id = ?',
    req.params.id, orgId(req),
  );
  if (!l) throw notFound('Log entry');
  res.json({ log: publicLog(l) });
});
