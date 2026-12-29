import { bufferLog } from '../lib/writeBuffer.ts';
import { metrics } from '../lib/metrics.ts';
import { decrypt } from '../lib/crypto.ts';
import { HOP_BY_HOP, OutboundError, send, type OutboundResponse } from '../lib/http.ts';
import { newId } from '../lib/ids.ts';
import { render } from '../lib/template.ts';

export interface ServiceRow {
  id: string;
  org_id: string;
  name: string;
  slug: string;
  base_url: string;
  auth_type: 'none' | 'header' | 'bearer' | 'basic' | 'query';
  auth_name: string | null;
  auth_value_enc: string | null;
  timeout_ms: number;
  retries: number;
  rate_limit_per_min: number | null;
  strict_routes: number;
  enabled: number;
}

export interface RouteRow {
  id: string;
  method: string;
  path: string;
}

// ---------- Route matching ----------

const routeCache = new Map<string, RegExp>();

export function compileRoute(path: string): RegExp {
  let re = routeCache.get(path);
  if (!re) {
    const pattern = path
      .replace(/\/+$/, '')
      .split('/')
      .map((seg) => {
        if (seg === '*') return '.*';
        if (seg.startsWith(':') || (seg.startsWith('{') && seg.endsWith('}'))) return '[^/]+';
        return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/');
    re = new RegExp(`^${pattern || ''}/?$`);
    routeCache.set(path, re);
  }
  return re;
}

export function matchRoute(routes: RouteRow[], method: string, path: string): RouteRow | undefined {
  return routes.find((r) => (r.method === method || r.method === 'ANY') && compileRoute(r.path).test(path));
}

// ---------- Upstream calls ----------

export interface UpstreamCall {
  method: string;
  path: string; // begins with '/'
  search?: string; // '?a=b' or ''
  headers?: Record<string, string>;
  body?: Buffer | string | null;
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);
const IDEMPOTENT = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);

export function buildUpstreamUrl(service: Pick<ServiceRow, 'base_url' | 'auth_type' | 'auth_name' | 'auth_value_enc'>, path: string, search = ''): string {
  const base = service.base_url.replace(/\/+$/, '');
  const url = new URL(base + (path.startsWith('/') ? path : `/${path}`) + search);
  if (service.auth_type === 'query' && service.auth_name && service.auth_value_enc) {
    url.searchParams.set(service.auth_name, decrypt(service.auth_value_enc));
  }
  return url.toString();
}

export function authHeaders(service: Pick<ServiceRow, 'auth_type' | 'auth_name' | 'auth_value_enc'>): Record<string, string> {
  if (!service.auth_value_enc) return {};
  const value = decrypt(service.auth_value_enc);
  switch (service.auth_type) {
    case 'bearer':
      return { authorization: `Bearer ${value}` };
    case 'basic':
      return { authorization: `Basic ${Buffer.from(value).toString('base64')}` };
    case 'header':
      return service.auth_name ? { [service.auth_name.toLowerCase()]: value } : {};
    default:
      return {};
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Call an upstream service with credential injection, timeout and retries for idempotent requests. */
export async function callService(service: ServiceRow, call: UpstreamCall): Promise<OutboundResponse & { attempts: number }> {
  const url = buildUpstreamUrl(service, call.path, call.search);
  const headers = { ...(call.headers ?? {}), ...authHeaders(service) };
  const maxAttempts = 1 + (IDEMPOTENT.has(call.method) ? Math.max(0, Math.min(service.retries, 5)) : 0);
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    if (i > 0) await sleep(Math.min(100 * 2 ** (i - 1), 2000));
    try {
      const res = await send({ url, method: call.method, headers, body: call.body, timeoutMs: service.timeout_ms });
      if (RETRYABLE_STATUS.has(res.status) && i < maxAttempts - 1) {
        lastErr = res;
        continue;
      }
      return { ...res, attempts: i + 1 };
    } catch (err) {
      lastErr = err;
      if (err instanceof OutboundError && err.kind === 'blocked') break;
    }
  }
  if (lastErr && !(lastErr instanceof Error)) return { ...(lastErr as OutboundResponse), attempts: maxAttempts };
  throw lastErr;
}

/** Copy client headers that are safe to forward upstream. */
export function forwardableHeaders(incoming: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(incoming)) {
    const key = k.toLowerCase();
    if (v === undefined || HOP_BY_HOP.has(key)) continue;
    if (key === 'cookie' || key === 'x-api-key' || key === 'x-org-id' || key === 'accept-encoding') continue;
    if (key === 'authorization' && String(v).startsWith('Bearer nx_')) continue;
    out[key] = Array.isArray(v) ? v.join(', ') : v;
  }
  return out;
}

// ---------- Request logging ----------

export interface LogEntry {
  orgId: string;
  kind: 'service' | 'flow' | 'console';
  targetId: string | null;
  targetSlug: string | null;
  apiKeyId: string | null;
  method: string;
  path: string;
  status: number;
  latencyMs: number;
  upstreamLatencyMs?: number | null;
  reqBytes?: number;
  resBytes?: number;
  ip?: string | null;
  userAgent?: string | null;
  error?: string | null;
  requestId?: string;
}

/** Record a request in the analytics log (buffered; flushed in batches). */
export function logRequest(e: LogEntry) {
  metrics.gatewayRequests.inc({ kind: e.kind, class: `${Math.floor(e.status / 100)}xx` });
  metrics.gatewayDuration.observe({ kind: e.kind }, e.latencyMs);
  bufferLog({
    id: e.requestId ?? newId('req'),
    org_id: e.orgId,
    kind: e.kind,
    target_id: e.targetId,
    target_slug: e.targetSlug,
    api_key_id: e.apiKeyId,
    method: e.method,
    path: e.path.slice(0, 1000),
    status: e.status,
    latency_ms: e.latencyMs,
    upstream_latency_ms: e.upstreamLatencyMs ?? null,
    req_bytes: e.reqBytes ?? 0,
    res_bytes: e.resBytes ?? 0,
    ip: e.ip ?? null,
    user_agent: e.userAgent?.slice(0, 300) ?? null,
    error: e.error?.slice(0, 500) ?? null,
    created_at: Date.now(),
  });
}

// ---------- Flow orchestration ----------

export interface FlowStep {
  id: string;
  service: string; // service slug
  method: string;
  path: string;
  query?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  body?: unknown;
  when?: string; // template expression; step skipped when falsy
  continueOnError?: boolean;
}

export interface FlowInput {
  body: unknown;
  query: Record<string, unknown>;
  headers: Record<string, string>;
}

export interface StepResult {
  id: string;
  status: number | null;
  ok: boolean;
  skipped?: boolean;
  latencyMs: number;
  body?: unknown;
  headers?: Record<string, string>;
  error?: string;
}

export interface FlowResult {
  status: number;
  body: unknown;
  steps: StepResult[];
  latencyMs: number;
}

function parseBody(res: OutboundResponse): unknown {
  const text = res.body.toString('utf8');
  if ((res.headers.get('content-type') ?? '').includes('json')) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

export async function runFlow(
  flow: { steps: FlowStep[]; responseTemplate: unknown | null },
  input: FlowInput,
  resolveService: (slug: string) => Promise<ServiceRow | undefined>,
): Promise<FlowResult> {
  const started = performance.now();
  const steps: Record<string, StepResult> = {};
  const results: StepResult[] = [];
  const ctx = { input, steps };

  for (const step of flow.steps) {
    if (step.when !== undefined && !render(`{{ ${step.when} }}`, ctx)) {
      const skipped: StepResult = { id: step.id, status: null, ok: true, skipped: true, latencyMs: 0 };
      steps[step.id] = skipped;
      results.push(skipped);
      continue;
    }
    const service = await resolveService(step.service);
    const t0 = performance.now();
    let result: StepResult;
    if (!service || !service.enabled) {
      result = { id: step.id, status: null, ok: false, latencyMs: 0, error: `Service "${step.service}" not found or disabled` };
    } else {
      const path = String(render(step.path, ctx));
      const query = (render(step.query ?? {}, ctx) ?? {}) as Record<string, unknown>;
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries((render(step.headers ?? {}, ctx) ?? {}) as Record<string, unknown>)) headers[k.toLowerCase()] = String(v);
      const method = step.method.toUpperCase();
      let body: string | null = null;
      if (step.body !== undefined && method !== 'GET' && method !== 'HEAD') {
        body = JSON.stringify(render(step.body, ctx));
        headers['content-type'] ??= 'application/json';
      }
      try {
        const res = await callService(service, { method, path, search: params.size ? `?${params}` : '', headers, body });
        result = {
          id: step.id,
          status: res.status,
          ok: res.status >= 200 && res.status < 300,
          latencyMs: Math.round(performance.now() - t0),
          body: parseBody(res),
          headers: Object.fromEntries(res.headers.entries()),
        };
        if (!result.ok) result.error = `Upstream responded with HTTP ${res.status}`;
      } catch (err) {
        result = { id: step.id, status: null, ok: false, latencyMs: Math.round(performance.now() - t0), error: (err as Error).message };
      }
    }
    steps[step.id] = result;
    results.push(result);
    if (!result.ok && !step.continueOnError) {
      return {
        status: 502,
        body: { error: { code: 'flow_step_failed', message: `Step "${step.id}" failed: ${result.error}`, step: step.id, status: result.status, response: result.body ?? null } },
        steps: results,
        latencyMs: Math.round(performance.now() - started),
      };
    }
  }

  const body =
    flow.responseTemplate !== null && flow.responseTemplate !== undefined
      ? render(flow.responseTemplate, ctx)
      : Object.fromEntries(results.map((r) => [r.id, r.body ?? null]));
  return { status: 200, body, steps: results, latencyMs: Math.round(performance.now() - started) };
}
