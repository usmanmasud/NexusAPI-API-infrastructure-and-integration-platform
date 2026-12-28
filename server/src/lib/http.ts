import { assertSafeUrl } from './ssrf.ts';

export interface OutboundRequest {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: Buffer | string | null;
  timeoutMs: number;
}

export interface OutboundResponse {
  status: number;
  headers: Headers;
  body: Buffer;
  latencyMs: number;
}

export class OutboundError extends Error {
  latencyMs: number;
  kind: 'timeout' | 'network' | 'blocked';
  constructor(kind: 'timeout' | 'network' | 'blocked', message: string, latencyMs: number) {
    super(message);
    this.kind = kind;
    this.latencyMs = latencyMs;
  }
}

/** Perform an outbound HTTP request with SSRF protection, timeout and no redirects. */
export async function send(req: OutboundRequest): Promise<OutboundResponse> {
  const started = performance.now();
  try {
    await assertSafeUrl(req.url);
  } catch (err) {
    throw new OutboundError('blocked', (err as Error).message, 0);
  }
  try {
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : ((req.body ?? undefined) as BodyInit | undefined),
      redirect: 'manual',
      signal: AbortSignal.timeout(req.timeoutMs),
    });
    const body = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, body, latencyMs: Math.round(performance.now() - started) };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const e = err as Error & { cause?: { code?: string; message?: string } };
    if (e.name === 'TimeoutError' || e.name === 'AbortError') {
      throw new OutboundError('timeout', `Upstream timed out after ${req.timeoutMs}ms`, latencyMs);
    }
    const detail = e.cause?.code ?? e.cause?.message ?? e.message;
    throw new OutboundError('network', `Upstream unreachable: ${detail}`, latencyMs);
  }
}

export const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  'transfer-encoding', 'upgrade', 'host', 'content-length',
]);
