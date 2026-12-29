import { Router } from 'express';
import { z } from 'zod';
import { all, insert, json, one, run } from '../db.ts';
import { audit } from '../lib/audit.ts';
import { notFound, paymentRequired } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { getPlan } from '../lib/plans.ts';
import { isHttpUrl } from '../lib/ssrf.ts';
import { orgId, requireAuth } from '../middleware/auth.ts';
import { runCheck, uptime, type MonitorRow } from '../services/monitors.ts';

export const router = Router();
const DAY = 86_400_000;

const publicMonitor = (m: any, extra: Record<string, unknown> = {}) => ({
  id: m.id,
  name: m.name,
  url: m.url,
  method: m.method,
  headers: json.parse(m.headers, {}),
  intervalSec: m.interval_sec,
  timeoutMs: m.timeout_ms,
  expectedStatus: m.expected_status,
  status: m.paused ? 'paused' : m.status,
  paused: !!m.paused,
  lastCheckedAt: m.last_checked_at,
  lastLatencyMs: m.last_latency_ms,
  createdAt: m.created_at,
  ...extra,
});

const schema = z.object({
  name: z.string().trim().min(1).max(80),
  url: z.string().trim().refine(isHttpUrl, 'Must be an http(s) URL'),
  method: z.enum(['GET', 'HEAD', 'POST']).default('GET'),
  headers: z.record(z.string()).default({}),
  intervalSec: z.number().int().min(30).max(86_400).default(60),
  timeoutMs: z.number().int().min(500).max(60_000).default(10_000),
  expectedStatus: z.number().int().min(100).max(599).default(200),
});

async function getMonitor(req: any): Promise<MonitorRow> {
  const m = await one<MonitorRow>('SELECT * FROM monitors WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  if (!m) throw notFound('Monitor');
  return m;
}

/** Last N checks bucketed for an uptime bar (one bucket per hour over 24h by default). */
async function uptimeBars(monitorId: string, buckets = 24, bucketMs = 3_600_000) {
  const end = Date.now();
  const start = end - buckets * bucketMs;
  const rows = await all<{ b: number; total: number; ok: number }>(
    'SELECT CAST((created_at - ?) / ? AS INTEGER) AS b, COUNT(*) AS total, SUM(ok) AS ok FROM monitor_checks WHERE monitor_id = ? AND created_at >= ? GROUP BY b',
    start, bucketMs, monitorId, start,
  );
  const map = new Map(rows.map((r) => [Math.floor(r.b), r]));
  return Array.from({ length: buckets }, (_, i) => {
    const r = map.get(i);
    return { start: start + i * bucketMs, total: r?.total ?? 0, ok: r?.ok ?? 0 };
  });
}

router.get('/', requireAuth('read'), async (req, res) => {
  const rows = await all('SELECT * FROM monitors WHERE org_id = ? ORDER BY created_at', orgId(req));
  const data = await Promise.all(
    rows.map(async (m) => publicMonitor(m, { uptime24h: (await uptime(m.id, Date.now() - DAY)).uptime, bars: await uptimeBars(m.id) })),
  );
  res.json({ data });
});

router.post('/', requireAuth('write'), async (req, res) => {
  const body = schema.parse(req.body);
  const limit = getPlan(req.auth!.org.plan).limits.monitors;
  const count = (await one<{ n: number }>('SELECT COUNT(*) AS n FROM monitors WHERE org_id = ?', orgId(req)))!.n;
  if (limit !== null && count >= limit) throw paymentRequired(`Your plan allows up to ${limit} monitors. Upgrade to add more.`);
  const row = {
    id: newId('mon'),
    org_id: orgId(req),
    name: body.name,
    url: body.url,
    method: body.method,
    headers: json.str(body.headers),
    interval_sec: body.intervalSec,
    timeout_ms: body.timeoutMs,
    expected_status: body.expectedStatus,
    created_at: Date.now(),
  };
  await insert('monitors', row);
  await audit(req, 'monitor.created', row.id, { name: row.name, url: row.url });
  res.status(201).json({ monitor: publicMonitor({ ...row, status: 'pending', paused: 0 }) });
});

router.get('/incidents', requireAuth('read'), async (req, res) => {
  const rows = await all(
    'SELECT i.*, m.name AS monitor_name FROM incidents i JOIN monitors m ON m.id = i.monitor_id WHERE i.org_id = ? ORDER BY i.started_at DESC LIMIT 100',
    orgId(req),
  );
  res.json({ data: rows.map((i) => ({ id: i.id, monitorId: i.monitor_id, monitorName: i.monitor_name, cause: i.cause, startedAt: i.started_at, resolvedAt: i.resolved_at })) });
});

router.get('/:id', requireAuth('read'), async (req, res) => {
  const m = await getMonitor(req);
  const checks = (await all('SELECT * FROM monitor_checks WHERE monitor_id = ? ORDER BY created_at DESC LIMIT 100', m.id)).map((c) => ({
    id: c.id, ok: !!c.ok, statusCode: c.status_code, latencyMs: c.latency_ms, error: c.error, createdAt: c.created_at,
  }));
  const incidents = (await all('SELECT * FROM incidents WHERE monitor_id = ? ORDER BY started_at DESC LIMIT 20', m.id)).map((i) => ({
    id: i.id, cause: i.cause, startedAt: i.started_at, resolvedAt: i.resolved_at,
  }));
  res.json({
    monitor: publicMonitor(m),
    uptime: { h24: await uptime(m.id, Date.now() - DAY), d7: await uptime(m.id, Date.now() - 7 * DAY), d30: await uptime(m.id, Date.now() - 30 * DAY) },
    bars: await uptimeBars(m.id, 48, 30 * 60_000),
    checks,
    incidents,
  });
});

router.patch('/:id', requireAuth('write'), async (req, res) => {
  const m = await getMonitor(req);
  const body = schema.partial().extend({ paused: z.boolean().optional() }).parse(req.body);
  await run(
    'UPDATE monitors SET name = ?, url = ?, method = ?, headers = ?, interval_sec = ?, timeout_ms = ?, expected_status = ?, paused = ? WHERE id = ?',
    body.name ?? m.name,
    body.url ?? m.url,
    body.method ?? m.method,
    body.headers ? JSON.stringify(body.headers) : m.headers,
    body.intervalSec ?? m.interval_sec,
    body.timeoutMs ?? m.timeout_ms,
    body.expectedStatus ?? m.expected_status,
    body.paused ?? !!m.paused,
    m.id,
  );
  await audit(req, 'monitor.updated', m.id, body);
  res.json({ monitor: publicMonitor(await one('SELECT * FROM monitors WHERE id = ?', m.id)) });
});

router.delete('/:id', requireAuth('write'), async (req, res) => {
  const m = await getMonitor(req);
  await run('DELETE FROM monitors WHERE id = ?', m.id);
  await audit(req, 'monitor.deleted', m.id, { name: m.name });
  res.status(204).end();
});

router.post('/:id/check', requireAuth('write'), async (req, res) => {
  const m = await getMonitor(req);
  const result = await runCheck(m);
  res.json({ result, monitor: publicMonitor(await one('SELECT * FROM monitors WHERE id = ?', m.id)) });
});
