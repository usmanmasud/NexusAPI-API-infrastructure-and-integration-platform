import { Router } from 'express';
import { z } from 'zod';
import { all, insert, one, run } from '../db.ts';
import { audit } from '../lib/audit.ts';
import { encrypt } from '../lib/crypto.ts';
import { badRequest, conflict, notFound, paymentRequired } from '../lib/errors.ts';
import { OutboundError } from '../lib/http.ts';
import { newId } from '../lib/ids.ts';
import { getPlan } from '../lib/plans.ts';
import { isHttpUrl } from '../lib/ssrf.ts';
import { orgId, requireAuth } from '../middleware/auth.ts';
import { callService, logRequest, type ServiceRow } from '../services/gateway.ts';
import { config } from '../config.ts';

export const router = Router();

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'ANY'] as const;
const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,47}$/, 'Use lowercase letters, numbers and dashes');

export const publicService = (s: any, extra: Record<string, unknown> = {}) => ({
  id: s.id,
  name: s.name,
  slug: s.slug,
  description: s.description,
  baseUrl: s.base_url,
  authType: s.auth_type,
  authName: s.auth_name,
  hasAuthValue: !!s.auth_value_enc,
  timeoutMs: s.timeout_ms,
  retries: s.retries,
  rateLimitPerMin: s.rate_limit_per_min,
  strictRoutes: !!s.strict_routes,
  isPublic: !!s.is_public,
  enabled: !!s.enabled,
  createdAt: s.created_at,
  updatedAt: s.updated_at,
  ...extra,
});

export const publicRoute = (r: any) => ({
  id: r.id,
  method: r.method,
  path: r.path,
  summary: r.summary,
  description: r.description,
  requestExample: r.request_example,
  responseExample: r.response_example,
});

const serviceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug,
  description: z.string().max(2000).default(''),
  baseUrl: z.string().trim().refine(isHttpUrl, 'Must be an http(s) URL'),
  authType: z.enum(['none', 'header', 'bearer', 'basic', 'query']).default('none'),
  authName: z.string().trim().max(100).nullable().optional(),
  authValue: z.string().max(4000).nullable().optional(),
  timeoutMs: z.number().int().min(100).max(120_000).default(15_000),
  retries: z.number().int().min(0).max(5).default(1),
  rateLimitPerMin: z.number().int().min(1).max(1_000_000).nullable().optional(),
  strictRoutes: z.boolean().default(false),
  isPublic: z.boolean().default(true),
  enabled: z.boolean().default(true),
});

const routeSchema = z.object({
  method: z.enum(METHODS),
  path: z.string().trim().regex(/^\//, 'Path must start with /').max(500),
  summary: z.string().max(200).default(''),
  description: z.string().max(5000).default(''),
  requestExample: z.string().max(20_000).nullable().optional(),
  responseExample: z.string().max(20_000).nullable().optional(),
});

async function getService(req: any): Promise<ServiceRow & Record<string, any>> {
  const s = await one<ServiceRow>('SELECT * FROM services WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  if (!s) throw notFound('Service');
  return s;
}

router.get('/', requireAuth('read'), async (req, res) => {
  const since = Date.now() - 86_400_000;
  const stats = new Map(
    (await all(
      `SELECT target_id, COUNT(*) AS requests, SUM(CASE WHEN status >= 500 OR status = 0 THEN 1 ELSE 0 END) AS errors, AVG(latency_ms) AS avg_latency
         FROM request_logs WHERE org_id = ? AND kind = 'service' AND created_at >= ? GROUP BY target_id`,
      orgId(req), since,
    )).map((r) => [r.target_id, r]),
  );
  const routeCounts = new Map((await all('SELECT service_id, COUNT(*) AS n FROM routes WHERE org_id = ? GROUP BY service_id', orgId(req))).map((r) => [r.service_id, r.n]));
  const rows = await all('SELECT * FROM services WHERE org_id = ? ORDER BY created_at', orgId(req));
  res.json({
    data: rows.map((s) => {
      const st = stats.get(s.id);
      return publicService(s, {
        routeCount: routeCounts.get(s.id) ?? 0,
        stats24h: { requests: st?.requests ?? 0, errors: st?.errors ?? 0, avgLatencyMs: st ? Math.round(st.avg_latency) : null },
      });
    }),
    gatewayBase: `${config.publicUrl}/gw/${req.auth!.org.slug}`,
  });
});

router.post('/', requireAuth('write'), async (req, res) => {
  const body = serviceSchema.parse(req.body);
  if (body.slug === 'flows') throw badRequest('"flows" is a reserved slug');
  const limit = getPlan(req.auth!.org.plan).limits.services;
  const count = (await one<{ n: number }>('SELECT COUNT(*) AS n FROM services WHERE org_id = ?', orgId(req)))!.n;
  if (limit !== null && count >= limit) throw paymentRequired(`Your plan allows up to ${limit} services. Upgrade to add more.`);
  if (await one('SELECT 1 FROM services WHERE org_id = ? AND slug = ?', orgId(req), body.slug)) throw conflict(`A service with slug "${body.slug}" already exists`);
  const now = Date.now();
  const row = {
    id: newId('svc'),
    org_id: orgId(req),
    name: body.name,
    slug: body.slug,
    description: body.description,
    base_url: body.baseUrl.replace(/\/+$/, ''),
    auth_type: body.authType,
    auth_name: body.authName ?? null,
    auth_value_enc: body.authValue ? encrypt(body.authValue) : null,
    timeout_ms: body.timeoutMs,
    retries: body.retries,
    rate_limit_per_min: body.rateLimitPerMin ?? null,
    strict_routes: body.strictRoutes,
    is_public: body.isPublic,
    enabled: body.enabled,
    created_at: now,
    updated_at: now,
  };
  await insert('services', row);
  await audit(req, 'service.created', row.id, { name: row.name, baseUrl: row.base_url });
  res.status(201).json({ service: publicService(row) });
});

router.get('/:id', requireAuth('read'), async (req, res) => {
  const s = await getService(req);
  const routes = (await all('SELECT * FROM routes WHERE service_id = ? ORDER BY path, method', s.id)).map(publicRoute);
  res.json({ service: publicService(s), routes, gatewayUrl: `${config.publicUrl}/gw/${req.auth!.org.slug}/${s.slug}` });
});

router.patch('/:id', requireAuth('write'), async (req, res) => {
  const s = await getService(req);
  const body = serviceSchema.partial().parse(req.body);
  if (body.slug && body.slug !== s.slug) {
    if (body.slug === 'flows') throw badRequest('"flows" is a reserved slug');
    if (await one('SELECT 1 FROM services WHERE org_id = ? AND slug = ?', orgId(req), body.slug)) throw conflict(`A service with slug "${body.slug}" already exists`);
  }
  await run(
    `UPDATE services SET name = ?, slug = ?, description = ?, base_url = ?, auth_type = ?, auth_name = ?, auth_value_enc = ?,
       timeout_ms = ?, retries = ?, rate_limit_per_min = ?, strict_routes = ?, is_public = ?, enabled = ?, updated_at = ? WHERE id = ?`,
    body.name ?? s.name,
    body.slug ?? s.slug,
    body.description ?? s.description,
    body.baseUrl ? body.baseUrl.replace(/\/+$/, '') : s.base_url,
    body.authType ?? s.auth_type,
    body.authName !== undefined ? body.authName : s.auth_name,
    body.authType === 'none' ? null : body.authValue ? encrypt(body.authValue) : s.auth_value_enc,
    body.timeoutMs ?? s.timeout_ms,
    body.retries ?? s.retries,
    body.rateLimitPerMin !== undefined ? body.rateLimitPerMin : s.rate_limit_per_min,
    body.strictRoutes ?? !!s.strict_routes,
    body.isPublic ?? !!s.is_public,
    body.enabled ?? !!s.enabled,
    Date.now(),
    s.id,
  );
  const { authValue: _secret, ...logged } = body;
  await audit(req, 'service.updated', s.id, logged);
  res.json({ service: publicService(await one('SELECT * FROM services WHERE id = ?', s.id)) });
});

router.delete('/:id', requireAuth('write'), async (req, res) => {
  const s = await getService(req);
  await run('DELETE FROM services WHERE id = ?', s.id);
  await audit(req, 'service.deleted', s.id, { name: s.name });
  res.status(204).end();
});

// ---------- Routes (endpoints documented / allowed on a service) ----------

router.post('/:id/routes', requireAuth('write'), async (req, res) => {
  const s = await getService(req);
  const body = routeSchema.parse(req.body);
  const row = {
    id: newId('rte'),
    service_id: s.id,
    org_id: s.org_id,
    method: body.method,
    path: body.path,
    summary: body.summary,
    description: body.description,
    request_example: body.requestExample ?? null,
    response_example: body.responseExample ?? null,
    created_at: Date.now(),
  };
  await insert('routes', row);
  await audit(req, 'route.created', row.id, { service: s.slug, method: row.method, path: row.path });
  res.status(201).json({ route: publicRoute(row) });
});

router.patch('/:id/routes/:routeId', requireAuth('write'), async (req, res) => {
  const s = await getService(req);
  const r = await one('SELECT * FROM routes WHERE id = ? AND service_id = ?', req.params.routeId, s.id);
  if (!r) throw notFound('Route');
  const body = routeSchema.partial().parse(req.body);
  await run(
    'UPDATE routes SET method = ?, path = ?, summary = ?, description = ?, request_example = ?, response_example = ? WHERE id = ?',
    body.method ?? r.method,
    body.path ?? r.path,
    body.summary ?? r.summary,
    body.description ?? r.description,
    body.requestExample !== undefined ? body.requestExample : r.request_example,
    body.responseExample !== undefined ? body.responseExample : r.response_example,
    r.id,
  );
  res.json({ route: publicRoute(await one('SELECT * FROM routes WHERE id = ?', r.id)) });
});

router.delete('/:id/routes/:routeId', requireAuth('write'), async (req, res) => {
  const s = await getService(req);
  await run('DELETE FROM routes WHERE id = ? AND service_id = ?', req.params.routeId, s.id);
  await audit(req, 'route.deleted', req.params.routeId, { service: s.slug });
  res.status(204).end();
});

// ---------- API console (send a test request through the service config) ----------

router.post('/:id/test', requireAuth('write'), async (req, res) => {
  const s = await getService(req);
  const body = z
    .object({
      method: z.enum(METHODS).exclude(['ANY']).default('GET'),
      path: z.string().default('/'),
      headers: z.record(z.string()).default({}),
      body: z.string().max(1_000_000).nullable().optional(),
    })
    .parse(req.body);
  const [path, search = ''] = body.path.split('?');
  const started = performance.now();
  try {
    const r = await callService(s, {
      method: body.method,
      path: path.startsWith('/') ? path : `/${path}`,
      search: search ? `?${search}` : '',
      headers: { ...body.headers, 'user-agent': 'NexusAPI-Console/1.0' },
      body: body.body ?? null,
    });
    const latency = Math.round(performance.now() - started);
    logRequest({ orgId: s.org_id, kind: 'console', targetId: s.id, targetSlug: s.slug, apiKeyId: null, method: body.method, path: body.path, status: r.status, latencyMs: latency, upstreamLatencyMs: r.latencyMs, resBytes: r.body.length });
    const text = r.body.subarray(0, 512 * 1024).toString('utf8');
    res.json({
      status: r.status,
      latencyMs: latency,
      attempts: r.attempts,
      headers: Object.fromEntries(r.headers.entries()),
      body: text,
      truncated: r.body.length > 512 * 1024,
    });
  } catch (err) {
    const latency = Math.round(performance.now() - started);
    const message = (err as Error).message;
    logRequest({ orgId: s.org_id, kind: 'console', targetId: s.id, targetSlug: s.slug, apiKeyId: null, method: body.method, path: body.path, status: err instanceof OutboundError && err.kind === 'timeout' ? 504 : 502, latencyMs: latency, error: message });
    res.json({ status: null, latencyMs: latency, error: message, headers: {}, body: '' });
  }
});
