import express, { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.ts';
import { all, insert, one, run } from '../db.ts';
import { audit } from '../lib/audit.ts';
import { decrypt, encrypt, hmacSha256, safeEqual } from '../lib/crypto.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { newId, randomString } from '../lib/ids.ts';
import { orgId, requireAuth } from '../middleware/auth.ts';
import { publishEvent } from '../services/webhooks.ts';

/** Inbound webhook sources: receive third-party webhooks and fan them out as events. */
export const router = Router();

const publicSource = (s: any) => ({
  id: s.id,
  name: s.name,
  eventType: s.event_type,
  verifyType: s.verify_type,
  verifyHeader: s.verify_header,
  hasVerifySecret: !!s.verify_secret_enc,
  enabled: !!s.enabled,
  receivedCount: s.received_count,
  lastReceivedAt: s.last_received_at,
  ingestUrl: `${config.publicUrl}/in/${s.token}`,
  createdAt: s.created_at,
});

const sourceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  eventType: z.string().trim().regex(/^[a-zA-Z0-9_.-]{1,100}$/),
  verifyType: z.enum(['none', 'hmac_sha256_hex', 'hmac_sha256_base64', 'shared_secret']).default('none'),
  verifyHeader: z.string().trim().max(100).nullable().optional(),
  verifySecret: z.string().max(500).nullable().optional(),
  enabled: z.boolean().default(true),
});

router.get('/', requireAuth('read'), async (req, res) => {
  res.json({ data: (await all('SELECT * FROM sources WHERE org_id = ? ORDER BY created_at', orgId(req))).map(publicSource) });
});

router.post('/', requireAuth('write'), async (req, res) => {
  const body = sourceSchema.parse(req.body);
  const row = {
    id: newId('src'),
    org_id: orgId(req),
    name: body.name,
    token: `in_${randomString(32)}`,
    event_type: body.eventType,
    verify_type: body.verifyType,
    verify_header: body.verifyHeader?.toLowerCase() ?? null,
    verify_secret_enc: body.verifySecret ? encrypt(body.verifySecret) : null,
    enabled: body.enabled,
    created_at: Date.now(),
  };
  await insert('sources', row);
  await audit(req, 'source.created', row.id, { name: row.name });
  res.status(201).json({ source: publicSource({ ...row, received_count: 0 }) });
});

router.patch('/:id', requireAuth('write'), async (req, res) => {
  const s = await one('SELECT * FROM sources WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  if (!s) throw notFound('Source');
  const body = sourceSchema.partial().parse(req.body);
  await run(
    'UPDATE sources SET name = ?, event_type = ?, verify_type = ?, verify_header = ?, verify_secret_enc = ?, enabled = ? WHERE id = ?',
    body.name ?? s.name,
    body.eventType ?? s.event_type,
    body.verifyType ?? s.verify_type,
    body.verifyHeader !== undefined ? (body.verifyHeader?.toLowerCase() ?? null) : s.verify_header,
    body.verifySecret ? encrypt(body.verifySecret) : s.verify_secret_enc,
    body.enabled ?? !!s.enabled,
    s.id,
  );
  await audit(req, 'source.updated', s.id);
  res.json({ source: publicSource(await one('SELECT * FROM sources WHERE id = ?', s.id)) });
});

router.delete('/:id', requireAuth('write'), async (req, res) => {
  await run('DELETE FROM sources WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  await audit(req, 'source.deleted', req.params.id);
  res.status(204).end();
});

// ---------- Public ingest endpoint: POST /in/:token ----------

export const ingest = Router();
ingest.use(express.raw({ type: () => true, limit: '2mb' }));

export function verifyInbound(source: any, headers: Record<string, string | string[] | undefined>, raw: Buffer): boolean {
  if (source.verify_type === 'none') return true;
  if (!source.verify_secret_enc || !source.verify_header) return false;
  const provided = headers[source.verify_header];
  if (typeof provided !== 'string') return false;
  const secret = decrypt(source.verify_secret_enc);
  const candidate = provided.replace(/^sha256=/, '');
  switch (source.verify_type) {
    case 'shared_secret':
      return safeEqual(provided, secret);
    case 'hmac_sha256_hex':
      return safeEqual(candidate.toLowerCase(), hmacSha256(secret, raw, 'hex'));
    case 'hmac_sha256_base64':
      return safeEqual(candidate, hmacSha256(secret, raw, 'base64'));
    default:
      return false;
  }
}

ingest.post('/:token', async (req, res) => {
  const source = await one('SELECT * FROM sources WHERE token = ?', req.params.token);
  if (!source || !source.enabled) throw notFound('Source');
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyInbound(source, req.headers, raw)) throw new HttpError(401, 'invalid_signature', 'Signature verification failed');
  const text = raw.toString('utf8');
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  const result = await publishEvent(source.org_id, {
    eventType: source.event_type,
    payload: data,
    sourceId: source.id,
    idempotencyKey: typeof req.headers['idempotency-key'] === 'string' ? `src:${source.id}:${req.headers['idempotency-key']}` : null,
  });
  await run('UPDATE sources SET received_count = received_count + 1, last_received_at = ? WHERE id = ?', Date.now(), source.id);
  res.status(202).json({ received: true, eventId: result.message.id });
});
