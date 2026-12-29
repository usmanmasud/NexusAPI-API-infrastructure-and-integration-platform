process.env.NODE_ENV = 'test';
process.env.DISABLE_WORKERS = 'true';

import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

export interface TestCtx {
  base: string;
  server: Server;
  close: () => Promise<void>;
}

export async function startServer(): Promise<TestCtx> {
  const { createApp } = await import('../src/app.ts');
  const db = await import('../src/db.ts');
  const { startWriteBuffer, stopWriteBuffer } = await import('../src/lib/writeBuffer.ts');
  const redis = await import('../src/lib/redis.ts');
  await db.initDb();
  await redis.initRedis();
  if (db.dialect === 'postgres') await db.truncateAll();
  startWriteBuffer();
  const app = createApp();
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    server,
    close: async () => {
      await new Promise<void>((r) => server.close(() => r()));
      await stopWriteBuffer();
      await redis.closeRedis();
      await db.closeDb();
    },
  };
}

/** Tiny HTTP client with a cookie jar and optional org header. */
export class Client {
  cookie = '';
  orgId: string | null = null;
  base: string;
  apiKey: string | null = null;
  constructor(base: string) {
    this.base = base;
  }

  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { ...headers };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (this.cookie) h.cookie = this.cookie;
    if (this.orgId) h['x-org-id'] = this.orgId;
    if (this.apiKey) h.authorization = `Bearer ${this.apiKey}`;
    const res = await fetch(this.base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data, headers: res.headers };
  }
  get = (p: string, h?: Record<string, string>) => this.req('GET', p, undefined, h);
  post = (p: string, b?: unknown, h?: Record<string, string>) => this.req('POST', p, b ?? {}, h);
  patch = (p: string, b?: unknown) => this.req('PATCH', p, b ?? {});
  del = (p: string, b?: unknown) => this.req('DELETE', p, b);
}

let counter = 0;
export async function signup(base: string, company = 'Test Co') {
  const c = new Client(base);
  counter++;
  const r = await c.post('/api/v1/auth/signup', { name: 'Tester', email: `user${counter}-${Date.now()}@example.com`, password: 'password123', company });
  if (r.status !== 201) throw new Error(`signup failed: ${JSON.stringify(r.data)}`);
  c.orgId = r.data.currentOrgId;
  return { client: c, org: r.data.orgs[0], user: r.data.user };
}
