import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.ts';
import { all, json, one, run } from '../db.ts';
import { audit } from '../lib/audit.ts';
import { notFound } from '../lib/errors.ts';
import { PLANS } from '../lib/plans.ts';
import { orgId, requireAuth } from '../middleware/auth.ts';

/** Developer portal settings (authenticated). */
export const router = Router();

const settings = (o: any) => ({
  enabled: !!o.portal_enabled,
  title: o.portal_title ?? `${o.name} Developers`,
  description: o.portal_description ?? '',
  accent: o.portal_accent,
  supportUrl: o.portal_support_url,
  url: `${config.appUrl}/portal/${o.slug}`,
});

router.get('/', requireAuth('read'), async (req, res) => {
  res.json({ portal: settings(await one('SELECT * FROM orgs WHERE id = ?', orgId(req))) });
});

router.patch('/', requireAuth('admin'), async (req, res) => {
  const body = z
    .object({
      enabled: z.boolean().optional(),
      title: z.string().trim().min(1).max(100).optional(),
      description: z.string().max(2000).optional(),
      accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      supportUrl: z.string().url().nullable().optional(),
    })
    .parse(req.body);
  const o = (await one('SELECT * FROM orgs WHERE id = ?', orgId(req)))!;
  await run(
    'UPDATE orgs SET portal_enabled = ?, portal_title = ?, portal_description = ?, portal_accent = ?, portal_support_url = ? WHERE id = ?',
    body.enabled ?? !!o.portal_enabled,
    body.title ?? o.portal_title,
    body.description ?? o.portal_description,
    body.accent ?? o.portal_accent,
    body.supportUrl !== undefined ? body.supportUrl : o.portal_support_url,
    o.id,
  );
  await audit(req, 'portal.updated', o.id, body);
  res.json({ portal: settings(await one('SELECT * FROM orgs WHERE id = ?', o.id)) });
});

/** Public, unauthenticated endpoints: developer portal content, OpenAPI and plans. */
export const publicRouter = Router();

publicRouter.get('/plans', async (_req, res) => {
  res.json({ data: Object.values(PLANS) });
});

async function portalData(slug: string) {
  const org = await one('SELECT * FROM orgs WHERE slug = ?', slug);
  if (!org || !org.portal_enabled) throw notFound('Developer portal');
  const services = await all('SELECT * FROM services WHERE org_id = ? AND is_public = 1 AND enabled = 1 ORDER BY name', org.id);
  const routes = await all('SELECT * FROM routes WHERE org_id = ? ORDER BY path, method', org.id);
  const gatewayBase = `${config.publicUrl}/gw/${org.slug}`;
  return {
    org,
    gatewayBase,
    services: services.map((s) => ({
      name: s.name,
      slug: s.slug,
      description: s.description,
      baseUrl: `${gatewayBase}/${s.slug}`,
      rateLimitPerMin: s.rate_limit_per_min,
      routes: routes
        .filter((r) => r.service_id === s.id)
        .map((r) => ({ method: r.method, path: r.path, summary: r.summary, description: r.description, requestExample: r.request_example, responseExample: r.response_example })),
    })),
    flows: (await all('SELECT * FROM flows WHERE org_id = ? AND enabled = 1 ORDER BY name', org.id)).map((f) => ({
      name: f.name,
      slug: f.slug,
      description: f.description,
      method: f.method,
      url: `${gatewayBase}/flows/${f.slug}`,
    })),
    eventTypes: (await all('SELECT * FROM event_types WHERE org_id = ? AND archived = 0 ORDER BY name', org.id)).map((t) => ({
      name: t.name,
      description: t.description,
      example: json.parse(t.example, null),
    })),
  };
}

publicRouter.get('/portal/:slug', async (req, res) => {
  const { org, ...data } = await portalData(req.params.slug);
  res.json({
    portal: { name: org.name, ...settings(org) },
    ...data,
  });
});

publicRouter.get('/portal/:slug/openapi.json', async (req, res) => {
  const { org, services, flows, gatewayBase } = await portalData(req.params.slug);
  const paths: Record<string, any> = {};
  for (const s of services) {
    for (const r of s.routes) {
      const p = `/${s.slug}${r.path.replace(/:(\w+)/g, '{$1}')}`;
      const params = [...p.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
      const methods = r.method === 'ANY' ? ['get', 'post', 'put', 'patch', 'delete'] : [r.method.toLowerCase()];
      for (const method of methods) {
        paths[p] ??= {};
        paths[p][method] = {
          tags: [s.name],
          summary: r.summary || `${r.method} ${r.path}`,
          description: r.description || undefined,
          parameters: params.length ? params : undefined,
          requestBody: r.requestExample ? { content: { 'application/json': { example: json.parse(r.requestExample, r.requestExample) } } } : undefined,
          responses: {
            '200': { description: 'Successful response', content: r.responseExample ? { 'application/json': { example: json.parse(r.responseExample, r.responseExample) } } : undefined },
            '401': { description: 'Missing or invalid API key' },
            '429': { description: 'Rate limit or quota exceeded' },
          },
        };
      }
    }
  }
  for (const f of flows) {
    paths[`/flows/${f.slug}`] = {
      [f.method.toLowerCase()]: { tags: ['Flows'], summary: f.name, description: f.description, responses: { '200': { description: 'Flow result' }, '502': { description: 'A flow step failed' } } },
    };
  }
  res.json({
    openapi: '3.1.0',
    info: { title: org.portal_title ?? `${org.name} API`, version: '1.0.0', description: org.portal_description ?? undefined },
    servers: [{ url: gatewayBase }],
    security: [{ ApiKeyHeader: [] }, { BearerAuth: [] }],
    components: {
      securitySchemes: {
        ApiKeyHeader: { type: 'apiKey', in: 'header', name: 'x-api-key' },
        BearerAuth: { type: 'http', scheme: 'bearer' },
      },
    },
    paths,
  });
});
