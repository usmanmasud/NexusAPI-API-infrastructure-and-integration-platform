import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.ts';
import { all, insert, json, one, run } from '../db.ts';
import { audit } from '../lib/audit.ts';
import { conflict, notFound } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { orgId, requireAuth } from '../middleware/auth.ts';
import { logRequest, runFlow, type FlowStep, type ServiceRow } from '../services/gateway.ts';

export const router = Router();

const stepSchema = z.object({
  id: z.string().trim().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, 'Step ids must be identifiers (letters, numbers, _)'),
  service: z.string().min(1),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().min(1),
  query: z.record(z.unknown()).optional(),
  headers: z.record(z.unknown()).optional(),
  body: z.unknown().optional(),
  when: z.string().optional(),
  continueOnError: z.boolean().optional(),
});

const flowSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,47}$/),
  description: z.string().max(2000).default(''),
  method: z.enum(['GET', 'POST']).default('POST'),
  steps: z
    .array(stepSchema)
    .min(1)
    .max(20)
    .refine((s) => new Set(s.map((x) => x.id)).size === s.length, 'Step ids must be unique'),
  responseTemplate: z.unknown().nullable().optional(),
  enabled: z.boolean().default(true),
});

export const publicFlow = (f: any, orgSlug: string) => ({
  id: f.id,
  name: f.name,
  slug: f.slug,
  description: f.description,
  method: f.method,
  steps: json.parse<FlowStep[]>(f.steps, []),
  responseTemplate: json.parse(f.response_template, null),
  enabled: !!f.enabled,
  url: `${config.publicUrl}/gw/${orgSlug}/flows/${f.slug}`,
  createdAt: f.created_at,
  updatedAt: f.updated_at,
});

export function serviceResolver(org: string) {
  return (slug: string) => one<ServiceRow>('SELECT * FROM services WHERE org_id = ? AND slug = ?', org, slug);
}

async function getFlow(req: any) {
  const f = await one('SELECT * FROM flows WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  if (!f) throw notFound('Flow');
  return f;
}

router.get('/', requireAuth('read'), async (req, res) => {
  const rows = await all('SELECT * FROM flows WHERE org_id = ? ORDER BY created_at', orgId(req));
  res.json({ data: rows.map((f) => publicFlow(f, req.auth!.org.slug)) });
});

router.post('/', requireAuth('write'), async (req, res) => {
  const body = flowSchema.parse(req.body);
  if (await one('SELECT 1 FROM flows WHERE org_id = ? AND slug = ?', orgId(req), body.slug)) throw conflict(`A flow with slug "${body.slug}" already exists`);
  const now = Date.now();
  const row = {
    id: newId('flw'),
    org_id: orgId(req),
    name: body.name,
    slug: body.slug,
    description: body.description,
    method: body.method,
    steps: JSON.stringify(body.steps),
    response_template: json.str(body.responseTemplate ?? null),
    enabled: body.enabled,
    created_at: now,
    updated_at: now,
  };
  await insert('flows', row);
  await audit(req, 'flow.created', row.id, { name: row.name });
  res.status(201).json({ flow: publicFlow(row, req.auth!.org.slug) });
});

router.get('/:id', requireAuth('read'), async (req, res) => {
  res.json({ flow: publicFlow(await getFlow(req), req.auth!.org.slug) });
});

router.patch('/:id', requireAuth('write'), async (req, res) => {
  const f = await getFlow(req);
  const body = flowSchema.partial().parse(req.body);
  if (body.slug && body.slug !== f.slug && await one('SELECT 1 FROM flows WHERE org_id = ? AND slug = ?', orgId(req), body.slug)) {
    throw conflict(`A flow with slug "${body.slug}" already exists`);
  }
  await run(
    'UPDATE flows SET name = ?, slug = ?, description = ?, method = ?, steps = ?, response_template = ?, enabled = ?, updated_at = ? WHERE id = ?',
    body.name ?? f.name,
    body.slug ?? f.slug,
    body.description ?? f.description,
    body.method ?? f.method,
    body.steps ? JSON.stringify(body.steps) : f.steps,
    body.responseTemplate !== undefined ? json.str(body.responseTemplate) : f.response_template,
    body.enabled ?? !!f.enabled,
    Date.now(),
    f.id,
  );
  await audit(req, 'flow.updated', f.id);
  res.json({ flow: publicFlow(await one('SELECT * FROM flows WHERE id = ?', f.id), req.auth!.org.slug) });
});

router.delete('/:id', requireAuth('write'), async (req, res) => {
  const f = await getFlow(req);
  await run('DELETE FROM flows WHERE id = ?', f.id);
  await audit(req, 'flow.deleted', f.id, { name: f.name });
  res.status(204).end();
});

router.post('/:id/run', requireAuth('write'), async (req, res) => {
  const f = await getFlow(req);
  const input = z
    .object({ body: z.unknown().optional(), query: z.record(z.unknown()).default({}), headers: z.record(z.string()).default({}) })
    .parse(req.body ?? {});
  const result = await runFlow(
    { steps: json.parse<FlowStep[]>(f.steps, []), responseTemplate: json.parse(f.response_template, null) },
    { body: input.body ?? null, query: input.query, headers: input.headers },
    serviceResolver(orgId(req)),
  );
  logRequest({ orgId: orgId(req), kind: 'console', targetId: f.id, targetSlug: `flows/${f.slug}`, apiKeyId: null, method: f.method, path: `/flows/${f.slug}`, status: result.status, latencyMs: result.latencyMs });
  res.json(result);
});
