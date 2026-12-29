import { Router } from 'express';
import { z } from 'zod';
import { all, insert, json, one, run } from '../db.ts';
import { audit } from '../lib/audit.ts';
import { sha256 } from '../lib/crypto.ts';
import { notFound } from '../lib/errors.ts';
import { newId, randomString } from '../lib/ids.ts';
import { orgId, requireAuth } from '../middleware/auth.ts';

export const router = Router();

const SCOPES = ['read', 'write', 'admin', 'events', 'gateway'] as const;

export const publicKey = (k: any) => ({
  id: k.id,
  name: k.name,
  prefix: k.prefix,
  environment: k.environment,
  scopes: json.parse<string[]>(k.scopes, []),
  allowedServices: json.parse<string[] | null>(k.allowed_services, null),
  rateLimitPerMin: k.rate_limit_per_min,
  lastUsedAt: k.last_used_at,
  expiresAt: k.expires_at,
  revokedAt: k.revoked_at,
  createdAt: k.created_at,
});

export function generateKey(environment: 'live' | 'test') {
  const secret = `nx_${environment}_${randomString(40)}`;
  return { secret, prefix: secret.slice(0, 12), hash: sha256(secret) };
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  environment: z.enum(['live', 'test']).default('live'),
  scopes: z.array(z.enum(SCOPES)).min(1).default(['gateway']),
  allowedServices: z.array(z.string()).nullable().optional(),
  rateLimitPerMin: z.number().int().min(1).max(1_000_000).nullable().optional(),
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
});

router.get('/', requireAuth('admin'), async (req, res) => {
  const rows = await all('SELECT * FROM api_keys WHERE org_id = ? ORDER BY revoked_at IS NOT NULL, created_at DESC', orgId(req));
  res.json({ data: rows.map(publicKey) });
});

router.post('/', requireAuth('admin'), async (req, res) => {
  const body = createSchema.parse(req.body);
  const { secret, prefix, hash } = generateKey(body.environment);
  const row = {
    id: newId('key'),
    org_id: orgId(req),
    name: body.name,
    prefix,
    key_hash: hash,
    environment: body.environment,
    scopes: JSON.stringify(body.scopes),
    allowed_services: json.str(body.allowedServices?.length ? body.allowedServices : null),
    rate_limit_per_min: body.rateLimitPerMin ?? null,
    expires_at: body.expiresInDays ? Date.now() + body.expiresInDays * 86_400_000 : null,
    created_by: req.auth!.type === 'user' ? req.auth!.user.id : req.auth!.key.id,
    created_at: Date.now(),
  };
  await insert('api_keys', row);
  await audit(req, 'api_key.created', row.id, { name: row.name, scopes: body.scopes });
  res.status(201).json({ key: publicKey(row), secret });
});

router.patch('/:id', requireAuth('admin'), async (req, res) => {
  const body = createSchema.pick({ name: true, scopes: true, allowedServices: true, rateLimitPerMin: true }).partial().parse(req.body);
  const key = await one('SELECT * FROM api_keys WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  if (!key) throw notFound('API key');
  await run(
    'UPDATE api_keys SET name = ?, scopes = ?, allowed_services = ?, rate_limit_per_min = ? WHERE id = ?',
    body.name ?? key.name,
    body.scopes ? JSON.stringify(body.scopes) : key.scopes,
    body.allowedServices !== undefined ? json.str(body.allowedServices?.length ? body.allowedServices : null) : key.allowed_services,
    body.rateLimitPerMin !== undefined ? body.rateLimitPerMin : key.rate_limit_per_min,
    key.id,
  );
  await audit(req, 'api_key.updated', key.id, body);
  res.json({ key: publicKey(await one('SELECT * FROM api_keys WHERE id = ?', key.id)) });
});

router.post('/:id/roll', requireAuth('admin'), async (req, res) => {
  const key = await one('SELECT * FROM api_keys WHERE id = ? AND org_id = ? AND revoked_at IS NULL', req.params.id, orgId(req));
  if (!key) throw notFound('API key');
  const { secret, prefix, hash } = generateKey(key.environment);
  await run('UPDATE api_keys SET key_hash = ?, prefix = ? WHERE id = ?', hash, prefix, key.id);
  await audit(req, 'api_key.rolled', key.id);
  res.json({ key: publicKey({ ...key, prefix }), secret });
});

router.delete('/:id', requireAuth('admin'), async (req, res) => {
  const r = await run('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND org_id = ? AND revoked_at IS NULL', Date.now(), req.params.id, orgId(req));
  if (!Number(r.changes)) throw notFound('API key');
  await audit(req, 'api_key.revoked', req.params.id);
  res.status(204).end();
});
