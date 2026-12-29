import { Router } from 'express';
import { z } from 'zod';
import { all, insert, json, one, run } from '../db.ts';
import { audit } from '../lib/audit.ts';
import { decrypt, encrypt } from '../lib/crypto.ts';
import { conflict, notFound } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { page, pageQuery } from '../lib/paginate.ts';
import { isHttpUrl } from '../lib/ssrf.ts';
import { orgId, requireAuth } from '../middleware/auth.ts';
import { generateSecret, publishEvent, retryDelivery } from '../services/webhooks.ts';

export const router = Router();

const eventName = z.string().trim().regex(/^[a-zA-Z0-9_.-]{1,100}$/, 'Event types may contain letters, numbers, ".", "_" and "-"');
const filterName = z.string().trim().regex(/^(\*|[a-zA-Z0-9_.-]+(\.\*)?)$/, 'Invalid event type filter');

// ---------- Serializers ----------

export const publicEndpoint = (e: any, extra: Record<string, unknown> = {}) => ({
  id: e.id,
  url: e.url,
  description: e.description,
  eventTypes: json.parse<string[]>(e.event_types, ['*']),
  headers: json.parse<Record<string, string>>(e.headers, {}),
  enabled: !!e.enabled,
  disabledReason: e.disabled_reason,
  consecutiveFailures: e.consecutive_failures,
  createdAt: e.created_at,
  updatedAt: e.updated_at,
  ...extra,
});

const publicMessage = (m: any) => ({
  id: m.id,
  eventType: m.event_type,
  payload: json.parse(m.payload, {}),
  idempotencyKey: m.idempotency_key,
  sourceId: m.source_id,
  createdAt: m.created_at,
});

const publicDelivery = (d: any) => ({
  id: d.id,
  messageId: d.message_id,
  endpointId: d.endpoint_id,
  endpointUrl: d.url ?? undefined,
  eventType: d.event_type ?? undefined,
  status: d.status,
  attempts: d.attempts,
  nextAttemptAt: d.status === 'retrying' || d.status === 'pending' ? d.next_attempt_at : null,
  lastStatusCode: d.last_status_code,
  lastError: d.last_error,
  createdAt: d.created_at,
  completedAt: d.completed_at,
});

const publicEventType = (t: any) => ({ id: t.id, name: t.name, description: t.description, example: json.parse(t.example, null), archived: !!t.archived, createdAt: t.created_at });

// ---------- Endpoints ----------

const endpointSchema = z.object({
  url: z.string().trim().refine(isHttpUrl, 'Must be an http(s) URL'),
  description: z.string().max(500).default(''),
  eventTypes: z.array(filterName).min(1).default(['*']),
  headers: z.record(z.string().max(1000)).default({}),
  enabled: z.boolean().default(true),
});

async function getEndpoint(req: any) {
  const e = await one('SELECT * FROM webhook_endpoints WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  if (!e) throw notFound('Endpoint');
  return e;
}

router.get('/endpoints', requireAuth('read'), async (req, res) => {
  const since = Date.now() - 86_400_000;
  const stats = new Map(
    (await all(
      `SELECT endpoint_id, COUNT(*) AS total, SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
         FROM deliveries WHERE org_id = ? AND created_at >= ? GROUP BY endpoint_id`,
      orgId(req), since,
    )).map((r) => [r.endpoint_id, r]),
  );
  const rows = await all('SELECT * FROM webhook_endpoints WHERE org_id = ? ORDER BY created_at', orgId(req));
  res.json({
    data: rows.map((e) => {
      const s = stats.get(e.id);
      const done = (s?.success ?? 0) + (s?.failed ?? 0);
      return publicEndpoint(e, { stats24h: { total: s?.total ?? 0, success: s?.success ?? 0, failed: s?.failed ?? 0, successRate: done ? Math.round(((s?.success ?? 0) / done) * 1000) / 10 : null } });
    }),
  });
});

router.post('/endpoints', requireAuth('write'), async (req, res) => {
  const body = endpointSchema.parse(req.body);
  const now = Date.now();
  const secret = generateSecret();
  const row = {
    id: newId('ep'),
    org_id: orgId(req),
    url: body.url,
    description: body.description,
    secret_enc: encrypt(secret),
    event_types: JSON.stringify(body.eventTypes),
    headers: json.str(body.headers),
    enabled: body.enabled,
    created_at: now,
    updated_at: now,
  };
  await insert('webhook_endpoints', row);
  await audit(req, 'webhook_endpoint.created', row.id, { url: row.url });
  res.status(201).json({ endpoint: publicEndpoint({ ...row, consecutive_failures: 0 }), secret });
});

router.get('/endpoints/:id', requireAuth('read'), async (req, res) => {
  const e = await getEndpoint(req);
  const stats = await one(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed, SUM(CASE WHEN status IN ('pending','retrying') THEN 1 ELSE 0 END) AS pending
       FROM deliveries WHERE endpoint_id = ? AND created_at >= ?`,
    e.id, Date.now() - 7 * 86_400_000,
  );
  res.json({ endpoint: publicEndpoint(e), stats7d: { total: stats?.total ?? 0, success: stats?.success ?? 0, failed: stats?.failed ?? 0, pending: stats?.pending ?? 0 } });
});

router.get('/endpoints/:id/secret', requireAuth('write'), async (req, res) => {
  const e = await getEndpoint(req);
  res.json({ secret: decrypt(e.secret_enc) });
});

router.post('/endpoints/:id/rotate-secret', requireAuth('write'), async (req, res) => {
  const e = await getEndpoint(req);
  const secret = generateSecret();
  await run('UPDATE webhook_endpoints SET secret_enc = ?, updated_at = ? WHERE id = ?', encrypt(secret), Date.now(), e.id);
  await audit(req, 'webhook_endpoint.secret_rotated', e.id);
  res.json({ secret });
});

router.patch('/endpoints/:id', requireAuth('write'), async (req, res) => {
  const e = await getEndpoint(req);
  const body = endpointSchema.partial().parse(req.body);
  const reenabling = body.enabled === true && !e.enabled;
  await run(
    `UPDATE webhook_endpoints SET url = ?, description = ?, event_types = ?, headers = ?, enabled = ?,
       disabled_reason = ?, consecutive_failures = ?, updated_at = ? WHERE id = ?`,
    body.url ?? e.url,
    body.description ?? e.description,
    body.eventTypes ? JSON.stringify(body.eventTypes) : e.event_types,
    body.headers ? JSON.stringify(body.headers) : e.headers,
    body.enabled ?? !!e.enabled,
    body.enabled === false ? 'Disabled manually' : reenabling ? null : e.disabled_reason,
    reenabling ? 0 : e.consecutive_failures,
    Date.now(),
    e.id,
  );
  await audit(req, 'webhook_endpoint.updated', e.id, body);
  res.json({ endpoint: publicEndpoint(await one('SELECT * FROM webhook_endpoints WHERE id = ?', e.id)) });
});

router.delete('/endpoints/:id', requireAuth('write'), async (req, res) => {
  const e = await getEndpoint(req);
  await run('DELETE FROM webhook_endpoints WHERE id = ?', e.id);
  await audit(req, 'webhook_endpoint.deleted', e.id, { url: e.url });
  res.status(204).end();
});

router.post('/endpoints/:id/test', requireAuth('write'), async (req, res) => {
  const e = await getEndpoint(req);
  const body = z.object({ eventType: eventName.default('nexus.test'), payload: z.unknown().optional() }).parse(req.body ?? {});
  const result = await publishEvent(orgId(req), {
    eventType: body.eventType,
    payload: body.payload ?? { message: 'This is a test event from NexusAPI', sent_at: new Date().toISOString() },
    endpointId: e.id,
    system: true,
  });
  res.status(202).json({ message: publicMessage(result.message) });
});

router.post('/endpoints/:id/recover', requireAuth('write'), async (req, res) => {
  const e = await getEndpoint(req);
  const body = z.object({ since: z.number().int().optional() }).parse(req.body ?? {});
  const since = body.since ?? Date.now() - 7 * 86_400_000;
  const r = await run(
    `UPDATE deliveries SET status = 'pending', next_attempt_at = ?, updated_at = ?, completed_at = NULL
      WHERE endpoint_id = ? AND status = 'failed' AND created_at >= ?`,
    Date.now(), Date.now(), e.id, since,
  );
  if (!e.enabled) await run('UPDATE webhook_endpoints SET enabled = 1, disabled_reason = NULL, consecutive_failures = 0 WHERE id = ?', e.id);
  await audit(req, 'webhook_endpoint.recovered', e.id, { requeued: Number(r.changes) });
  res.json({ requeued: Number(r.changes) });
});

// ---------- Event types ----------

router.get('/event-types', requireAuth('read'), async (req, res) => {
  res.json({ data: (await all('SELECT * FROM event_types WHERE org_id = ? ORDER BY name', orgId(req))).map(publicEventType) });
});

router.post('/event-types', requireAuth('write'), async (req, res) => {
  const body = z.object({ name: eventName, description: z.string().max(1000).default(''), example: z.unknown().optional() }).parse(req.body);
  if (await one('SELECT 1 FROM event_types WHERE org_id = ? AND name = ?', orgId(req), body.name)) throw conflict('Event type already exists');
  const row = { id: newId('evt'), org_id: orgId(req), name: body.name, description: body.description, example: json.str(body.example ?? null), created_at: Date.now() };
  await insert('event_types', row);
  await audit(req, 'event_type.created', row.id, { name: row.name });
  res.status(201).json({ eventType: publicEventType(row) });
});

router.patch('/event-types/:id', requireAuth('write'), async (req, res) => {
  const t = await one('SELECT * FROM event_types WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  if (!t) throw notFound('Event type');
  const body = z.object({ description: z.string().max(1000).optional(), example: z.unknown().optional(), archived: z.boolean().optional() }).parse(req.body);
  await run(
    'UPDATE event_types SET description = ?, example = ?, archived = ? WHERE id = ?',
    body.description ?? t.description,
    body.example !== undefined ? json.str(body.example) : t.example,
    body.archived ?? !!t.archived,
    t.id,
  );
  res.json({ eventType: publicEventType(await one('SELECT * FROM event_types WHERE id = ?', t.id)) });
});

router.delete('/event-types/:id', requireAuth('write'), async (req, res) => {
  await run('DELETE FROM event_types WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  res.status(204).end();
});

// ---------- Events (messages) ----------

router.post('/events', requireAuth('events'), async (req, res) => {
  const body = z
    .object({ eventType: eventName, payload: z.unknown(), idempotencyKey: z.string().max(200).optional() })
    .parse(req.body);
  const idem = body.idempotencyKey ?? (typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined);
  const result = await publishEvent(orgId(req), { eventType: body.eventType, payload: body.payload, idempotencyKey: idem });
  res.status(result.duplicate ? 200 : 202).json({ message: publicMessage(result.message), deliveries: result.deliveries, duplicate: result.duplicate });
});

router.get('/events', requireAuth('read'), async (req, res) => {
  const q = pageQuery.extend({ eventType: z.string().optional() }).parse(req.query);
  const rows = await all(
    `SELECT m.*, (SELECT COUNT(*) FROM deliveries d WHERE d.message_id = m.id) AS delivery_count,
            (SELECT COUNT(*) FROM deliveries d WHERE d.message_id = m.id AND d.status = 'failed') AS failed_count
       FROM messages m WHERE m.org_id = ? AND m.created_at < ? ${q.eventType ? 'AND m.event_type = ?' : ''}
      ORDER BY m.created_at DESC LIMIT ?`,
    ...[orgId(req), q.before ?? Number.MAX_SAFE_INTEGER, ...(q.eventType ? [q.eventType] : []), q.limit + 1],
  );
  const p = page(rows, q.limit);
  res.json({ data: p.data.map((m) => ({ ...publicMessage(m), deliveryCount: m.delivery_count, failedCount: m.failed_count })), nextCursor: p.nextCursor });
});

router.get('/events/:id', requireAuth('read'), async (req, res) => {
  const m = await one('SELECT * FROM messages WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  if (!m) throw notFound('Event');
  const deliveries = await all(
    'SELECT d.*, e.url FROM deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE d.message_id = ? ORDER BY d.created_at',
    m.id,
  );
  res.json({ message: publicMessage(m), deliveries: deliveries.map(publicDelivery) });
});

// ---------- Deliveries ----------

router.get('/deliveries', requireAuth('read'), async (req, res) => {
  const q = pageQuery.extend({ endpointId: z.string().optional(), status: z.enum(['pending', 'retrying', 'success', 'failed']).optional() }).parse(req.query);
  const rows = await all(
    `SELECT d.*, e.url, m.event_type FROM deliveries d
       JOIN webhook_endpoints e ON e.id = d.endpoint_id JOIN messages m ON m.id = d.message_id
      WHERE d.org_id = ? AND d.created_at < ? ${q.endpointId ? 'AND d.endpoint_id = ?' : ''} ${q.status ? 'AND d.status = ?' : ''}
      ORDER BY d.created_at DESC LIMIT ?`,
    ...[orgId(req), q.before ?? Number.MAX_SAFE_INTEGER, ...(q.endpointId ? [q.endpointId] : []), ...(q.status ? [q.status] : []), q.limit + 1],
  );
  const p = page(rows, q.limit);
  res.json({ data: p.data.map(publicDelivery), nextCursor: p.nextCursor });
});

router.get('/deliveries/:id', requireAuth('read'), async (req, res) => {
  const d = await one(
    `SELECT d.*, e.url, m.event_type, m.payload, m.created_at AS message_created_at FROM deliveries d
       JOIN webhook_endpoints e ON e.id = d.endpoint_id JOIN messages m ON m.id = d.message_id
      WHERE d.id = ? AND d.org_id = ?`,
    req.params.id, orgId(req),
  );
  if (!d) throw notFound('Delivery');
  const attempts = (await all('SELECT * FROM delivery_attempts WHERE delivery_id = ? ORDER BY attempt_no', d.id)).map((a) => ({
    id: a.id,
    attemptNo: a.attempt_no,
    statusCode: a.status_code,
    responseBody: a.response_body,
    error: a.error,
    latencyMs: a.latency_ms,
    createdAt: a.created_at,
  }));
  res.json({ delivery: { ...publicDelivery(d), payload: json.parse(d.payload, {}) }, attempts });
});

router.post('/deliveries/:id/retry', requireAuth('write'), async (req, res) => {
  if (!await retryDelivery(orgId(req), String(req.params.id))) throw notFound('Completed delivery');
  await audit(req, 'delivery.retried', req.params.id);
  res.status(202).json({ ok: true });
});
