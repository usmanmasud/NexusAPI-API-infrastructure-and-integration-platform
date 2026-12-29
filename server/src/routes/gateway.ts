import express, { Router, type Request, type Response } from 'express';
import { config } from '../config.ts';
import { all, json, one } from '../db.ts';
import { cache } from '../lib/cache.ts';
import { newId } from '../lib/ids.ts';
import { HOP_BY_HOP, OutboundError } from '../lib/http.ts';
import { getPlan } from '../lib/plans.ts';
import { limiter } from '../lib/ratelimit.ts';
import { incrementUsage, periodUsage } from '../lib/usage.ts';
import { extractApiKey, findApiKey, type KeyRow, type OrgRow } from '../middleware/auth.ts';
import { callService, forwardableHeaders, logRequest, matchRoute, runFlow, type FlowStep, type RouteRow, type ServiceRow } from '../services/gateway.ts';

/**
 * Public API gateway.
 *   /gw/:org/:service/*path   -> proxied to the service's upstream
 *   /gw/:org/flows/:flow      -> executes an orchestration flow
 * Authenticated with an API key holding the `gateway` scope.
 */
export const router = Router();
router.use(express.raw({ type: () => true, limit: config.limits.gatewayBodyBytes }));

function gwError(res: Response, status: number, code: string, message: string, headers: Record<string, string> = {}) {
  res.status(status).set(headers).json({ error: { code, message, requestId: res.getHeader('x-nexus-request-id') } });
}

interface GatewayCaller {
  key: KeyRow;
  org: OrgRow;
}

/** Shared pre-flight: key auth, org match, quota. Returns null when a response was already sent. */
async function preflight(req: Request, res: Response): Promise<GatewayCaller | null> {
  const requestId = newId('req');
  req.requestId = requestId;
  res.setHeader('x-nexus-request-id', requestId);

  const secret = extractApiKey(req);
  if (!secret) {
    gwError(res, 401, 'missing_api_key', 'Provide an API key via the "x-api-key" header or "Authorization: Bearer <key>"');
    return null;
  }
  const found = await findApiKey(secret);
  if (!found || found.org.slug !== req.params.org) {
    gwError(res, 401, 'invalid_api_key', 'Invalid, expired or revoked API key for this organization');
    return null;
  }
  const { org, ...key } = found;
  const scopes = json.parse<string[]>(key.scopes, []);
  if (!scopes.includes('gateway')) {
    gwError(res, 403, 'insufficient_scope', 'This API key does not have the "gateway" scope');
    return null;
  }
  const plan = getPlan(org.plan);
  if (!plan.overage.apiRequests && await periodUsage(org.id, 'api_requests') >= plan.included.apiRequests) {
    gwError(res, 429, 'quota_exceeded', `Monthly request quota of ${plan.included.apiRequests.toLocaleString()} reached. Upgrade your plan to continue.`);
    return null;
  }
  return { key, org };
}

// Hot-path lookups, cached per instance and invalidated on any write to the org (see cache.ts).
const tags = (orgIdValue: string) => () => [`org:${orgIdValue}`];
const cachedService = (orgIdValue: string, slug: string) =>
  cache.wrap(`svc:${orgIdValue}:${slug}`, tags(orgIdValue), () =>
    one<ServiceRow & { slug: string }>('SELECT * FROM services WHERE org_id = ? AND slug = ?', orgIdValue, slug));
const cachedRoutes = (orgIdValue: string, serviceId: string) =>
  cache.wrap(`routes:${serviceId}`, tags(orgIdValue), () => all<RouteRow>('SELECT id, method, path FROM routes WHERE service_id = ?', serviceId));
const cachedFlow = (orgIdValue: string, slug: string) =>
  cache.wrap(`flow:${orgIdValue}:${slug}`, tags(orgIdValue), () => one('SELECT * FROM flows WHERE org_id = ? AND slug = ?', orgIdValue, slug));

async function applyRateLimit(res: Response, bucket: string, limit: number | null | undefined): Promise<boolean> {
  if (!limit) return true;
  const r = await limiter.hit(bucket, limit);
  res.setHeader('x-ratelimit-limit', String(r.limit));
  res.setHeader('x-ratelimit-remaining', String(r.remaining));
  res.setHeader('x-ratelimit-reset', String(Math.ceil(r.resetMs / 1000)));
  if (!r.allowed) {
    gwError(res, 429, 'rate_limited', `Rate limit of ${limit} requests per minute exceeded`, { 'retry-after': String(Math.ceil(r.resetMs / 1000)) });
    return false;
  }
  return true;
}

const reqBytes = (req: Request) => (Buffer.isBuffer(req.body) ? req.body.length : 0);

// ---------- Flows ----------

router.all('/:org/flows/:flow', async (req, res) => {
  const started = performance.now();
  const caller = await preflight(req, res);
  if (!caller) return;
  const { key, org } = caller;
  const flow = await cachedFlow(org.id, String(req.params.flow));
  const base = { orgId: org.id, kind: 'flow' as const, apiKeyId: key.id, method: req.method, path: req.originalUrl.replace(`/gw/${org.slug}`, ''), ip: req.ip, userAgent: req.headers['user-agent'], requestId: req.requestId, reqBytes: reqBytes(req) };

  if (!flow || !flow.enabled) return gwError(res, 404, 'not_found', `Flow "${req.params.flow}" not found`);
  if (req.method !== flow.method) return gwError(res, 405, 'method_not_allowed', `This flow accepts ${flow.method} requests`);
  if (!(await applyRateLimit(res, `key:${key.id}`, key.rate_limit_per_min))) {
    logRequest({ ...base, targetId: flow.id, targetSlug: `flows/${flow.slug}`, status: 429, latencyMs: Math.round(performance.now() - started), error: 'rate_limited' });
    return;
  }

  let body: unknown = null;
  if (Buffer.isBuffer(req.body) && req.body.length) {
    const text = req.body.toString('utf8');
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && k.startsWith('x-') && k !== 'x-api-key') headers[k] = v;

  const result = await runFlow(
    { steps: json.parse<FlowStep[]>(flow.steps, []), responseTemplate: json.parse(flow.response_template, null) },
    { body, query: req.query as Record<string, unknown>, headers },
    (slug) => cachedService(org.id, slug),
  );
  const payload = JSON.stringify(result.body ?? null);
  res.status(result.status).set('x-nexus-flow-steps', String(result.steps.length)).type('application/json').send(payload);
  incrementUsage(org.id, 'api_requests');
  const failed = result.steps.find((s) => !s.ok);
  logRequest({ ...base, targetId: flow.id, targetSlug: `flows/${flow.slug}`, status: result.status, latencyMs: Math.round(performance.now() - started), resBytes: Buffer.byteLength(payload), error: failed?.error ?? null });
});

// ---------- Service proxy ----------

async function proxy(req: Request, res: Response) {
  const started = performance.now();
  const caller = await preflight(req, res);
  if (!caller) return;
  const { key, org } = caller;
  const service = await cachedService(org.id, String(req.params.service));
  const rawPath = (req.params as any).path as string[] | string | undefined;
  const subPath = '/' + (Array.isArray(rawPath) ? rawPath.join('/') : (rawPath ?? ''));
  const search = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  const base = { orgId: org.id, kind: 'service' as const, apiKeyId: key.id, method: req.method, ip: req.ip, userAgent: req.headers['user-agent'], requestId: req.requestId, reqBytes: reqBytes(req) };
  const elapsed = () => Math.round(performance.now() - started);

  if (!service || !service.enabled) {
    return gwError(res, 404, 'service_not_found', `Service "${req.params.service}" not found or disabled`);
  }
  const logBase = { ...base, targetId: service.id, targetSlug: service.slug, path: `/${service.slug}${subPath}${search}` };

  const allowed = json.parse<string[] | null>(key.allowed_services, null);
  if (allowed && !allowed.includes(service.id) && !allowed.includes(service.slug)) {
    logRequest({ ...logBase, status: 403, latencyMs: elapsed(), error: 'service_not_allowed' });
    return gwError(res, 403, 'service_not_allowed', 'This API key is not allowed to access this service');
  }
  if (service.strict_routes) {
    const routes = await cachedRoutes(org.id, service.id);
    if (!matchRoute(routes, req.method, subPath)) {
      logRequest({ ...logBase, status: 404, latencyMs: elapsed(), error: 'route_not_found' });
      return gwError(res, 404, 'route_not_found', `${req.method} ${subPath} is not an exposed route of this service`);
    }
  }
  if (!(await applyRateLimit(res, `key:${key.id}`, key.rate_limit_per_min)) || !(await applyRateLimit(res, `svc:${service.id}`, service.rate_limit_per_min))) {
    logRequest({ ...logBase, status: 429, latencyMs: elapsed(), error: 'rate_limited' });
    return;
  }

  const headers = forwardableHeaders(req.headers);
  headers['x-forwarded-for'] = [req.headers['x-forwarded-for'], req.ip].filter(Boolean).join(', ');
  headers['x-forwarded-proto'] = req.protocol;
  headers['x-nexus-request-id'] = req.requestId;
  headers['x-nexus-consumer'] = key.id;

  try {
    const upstream = await callService(service, {
      method: req.method,
      path: subPath,
      search,
      headers,
      body: Buffer.isBuffer(req.body) && req.body.length ? req.body : null,
    });
    for (const [k, v] of upstream.headers.entries()) {
      if (!HOP_BY_HOP.has(k) && k !== 'content-encoding' && k !== 'set-cookie') res.setHeader(k, v);
    }
    res.setHeader('x-nexus-upstream-latency', String(upstream.latencyMs));
    res.status(upstream.status).send(upstream.body);
    incrementUsage(org.id, 'api_requests');
    logRequest({ ...logBase, status: upstream.status, latencyMs: elapsed(), upstreamLatencyMs: upstream.latencyMs, resBytes: upstream.body.length, error: upstream.status >= 500 ? `Upstream HTTP ${upstream.status}` : null });
  } catch (err) {
    const timeout = err instanceof OutboundError && err.kind === 'timeout';
    const status = timeout ? 504 : 502;
    gwError(res, status, timeout ? 'upstream_timeout' : 'upstream_unavailable', (err as Error).message);
    incrementUsage(org.id, 'api_requests');
    logRequest({ ...logBase, status, latencyMs: elapsed(), error: (err as Error).message });
  }
}

router.all('/:org/:service', proxy);
router.all('/:org/:service/*path', proxy);
