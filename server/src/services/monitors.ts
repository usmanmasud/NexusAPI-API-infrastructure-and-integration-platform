import { all, insert, json, one, run, skipLocked, tx } from '../db.ts';
import { metrics } from '../lib/metrics.ts';
import { send } from '../lib/http.ts';
import { newId } from '../lib/ids.ts';
import { logger } from '../lib/logger.ts';
import { emitSystemEvent } from './webhooks.ts';

/** A monitor is marked down after this many consecutive failed checks. */
export const DOWN_THRESHOLD = 2;

export interface MonitorRow {
  id: string;
  org_id: string;
  name: string;
  url: string;
  method: string;
  headers: string | null;
  interval_sec: number;
  timeout_ms: number;
  expected_status: number;
  status: 'pending' | 'up' | 'down';
  paused: number;
  consecutive_failures: number;
  last_checked_at: number | null;
}

export async function runCheck(m: MonitorRow) {
  let ok = false;
  let statusCode: number | null = null;
  let latency: number | null = null;
  let error: string | null = null;
  try {
    const res = await send({
      url: m.url,
      method: m.method,
      headers: { 'user-agent': 'NexusAPI-Monitor/1.0', ...json.parse<Record<string, string>>(m.headers, {}) },
      timeoutMs: m.timeout_ms,
    });
    statusCode = res.status;
    latency = res.latencyMs;
    ok = res.status === m.expected_status;
    if (!ok) error = `Expected HTTP ${m.expected_status}, got ${res.status}`;
  } catch (err) {
    error = (err as Error).message;
  }

  metrics.monitorChecks.inc({ result: ok ? 'up' : 'down' });
  const now = Date.now();
  const failures = ok ? 0 : m.consecutive_failures + 1;
  let next: MonitorRow['status'] = m.status;
  if (ok) next = 'up';
  else if (failures >= DOWN_THRESHOLD) next = 'down';
  else if (m.status === 'pending') next = 'pending';

  await tx(async () => {
    await insert('monitor_checks', {
      id: newId('chk'),
      monitor_id: m.id,
      org_id: m.org_id,
      ok: ok ? 1 : 0,
      status_code: statusCode,
      latency_ms: latency,
      error,
      created_at: now,
    });
    await run(
      'UPDATE monitors SET status = ?, consecutive_failures = ?, last_checked_at = ?, last_latency_ms = ? WHERE id = ?',
      next, failures, now, latency, m.id,
    );
    if (next === 'down' && m.status !== 'down') {
      await insert('incidents', { id: newId('inc'), org_id: m.org_id, monitor_id: m.id, cause: error, started_at: now, resolved_at: null });
    }
    if (next === 'up' && m.status === 'down') {
      await run('UPDATE incidents SET resolved_at = ? WHERE monitor_id = ? AND resolved_at IS NULL', now, m.id);
    }
  });

  if (next === 'down' && m.status !== 'down') {
    await emitSystemEvent(m.org_id, 'nexus.monitor.down', { monitor_id: m.id, name: m.name, url: m.url, error, status_code: statusCode });
  } else if (next === 'up' && m.status === 'down') {
    await emitSystemEvent(m.org_id, 'nexus.monitor.recovered', { monitor_id: m.id, name: m.name, url: m.url, latency_ms: latency });
  }
  return { ok, statusCode, latency, error };
}

let monitorTimer: NodeJS.Timeout | null = null;
let checking = false;

/** Lease due monitors (marks them checked now) so concurrent workers never run the same check twice. */
export async function claimDueMonitors(now = Date.now(), limit = 50): Promise<MonitorRow[]> {
  return all<MonitorRow>(
    `UPDATE monitors SET last_checked_at = ?
      WHERE id IN (SELECT id FROM monitors
                    WHERE paused = 0 AND (last_checked_at IS NULL OR last_checked_at + interval_sec * 1000 <= ?)
                    ORDER BY COALESCE(last_checked_at, 0) LIMIT ${limit} ${skipLocked})
     RETURNING *`,
    now, now,
  );
}

export function startMonitorWorker(intervalMs = 5000) {
  if (monitorTimer) return;
  monitorTimer = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      const due = await claimDueMonitors();
      await Promise.all(due.map((m) => runCheck(m).catch((err) => logger.error('monitor check failed', { id: m.id, err: String(err) }))));
    } catch (err) {
      logger.error('monitor worker failed', { err: String(err) });
    } finally {
      checking = false;
    }
  }, intervalMs);
  monitorTimer.unref();
}

export function stopMonitorWorker() {
  if (monitorTimer) clearInterval(monitorTimer);
  monitorTimer = null;
}

/** Uptime percentage and check counts over a window. */
export async function uptime(monitorId: string, sinceMs: number) {
  const row = (await one<{ total: number; ok: number; avg: number | null }>(
    'SELECT COUNT(*) AS total, SUM(ok) AS ok, AVG(latency_ms) AS avg FROM monitor_checks WHERE monitor_id = ? AND created_at >= ?',
    monitorId, sinceMs,
  ))!;
  return {
    checks: row.total,
    uptime: row.total ? Math.round(((row.ok ?? 0) / row.total) * 10000) / 100 : null,
    avgLatencyMs: row.avg === null ? null : Math.round(row.avg),
  };
}
