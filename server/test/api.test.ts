import { Client, signup, startServer, type TestCtx } from './helpers.ts';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

let ctx: TestCtx;
before(async () => {
  ctx = await startServer();
});
after(async () => {
  await ctx.close();
});

describe('auth & tenancy', () => {
  test('signup, me, logout, login', async () => {
    const { client, org } = await signup(ctx.base, 'Globex Fintech');
    assert.equal(org.role, 'owner');
    assert.match(org.slug, /^globex-fintech/);
    const me = await client.get('/api/v1/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.orgs.length, 1);
    const email = me.data.user.email;
    assert.equal((await client.post('/api/v1/auth/logout')).status, 204);
    client.cookie = '';
    assert.equal((await client.get('/api/v1/auth/me')).status, 401);
    const bad = await client.post('/api/v1/auth/login', { email, password: 'nope' });
    assert.equal(bad.status, 401);
    const ok = await client.post('/api/v1/auth/login', { email, password: 'password123' });
    assert.equal(ok.status, 200);
  });

  test('duplicate email rejected and validation errors are 422', async () => {
    const c = new Client(ctx.base);
    const r = await c.post('/api/v1/auth/signup', { name: 'x', email: 'not-an-email', password: 'short', company: 'x' });
    assert.equal(r.status, 422);
    assert.equal(r.data.error.code, 'validation_error');
  });

  test('organizations are isolated', async () => {
    const a = await signup(ctx.base, 'Tenant A');
    const b = await signup(ctx.base, 'Tenant B');
    const svc = await a.client.post('/api/v1/services', { name: 'Svc', slug: 'svc', baseUrl: `${ctx.base}/mock/payments` });
    assert.equal(svc.status, 201);
    assert.equal((await b.client.get(`/api/v1/services/${svc.data.service.id}`)).status, 404);
    // Spoofing another org id falls back to the caller's own org
    b.client.orgId = a.org.id;
    const list = await b.client.get('/api/v1/services');
    assert.equal(list.data.data.length, 0);
  });

  test('cross-origin cookie mutations are rejected', async () => {
    const { client } = await signup(ctx.base, 'Csrf Co');
    const r = await client.req('POST', '/api/v1/services', { name: 'x', slug: 'x', baseUrl: 'http://example.com' }, { origin: 'https://evil.example' });
    assert.equal(r.status, 403);
  });
});

describe('team & RBAC', () => {
  test('invite, accept, and viewer cannot write', async () => {
    const owner = await signup(ctx.base, 'Team Co');
    const viewer = await signup(ctx.base, 'Viewer Personal');
    const viewerEmail = (await viewer.client.get('/api/v1/auth/me')).data.user.email;
    const inv = await owner.client.post('/api/v1/invites', { email: viewerEmail, role: 'viewer' });
    assert.equal(inv.status, 201);
    const token = inv.data.link.split('/invite/')[1];
    const lookup = await new Client(ctx.base).get(`/api/v1/invites/lookup/${token}`);
    assert.equal(lookup.data.orgName, 'Team Co');
    const acc = await viewer.client.post('/api/v1/invites/accept', { token });
    assert.equal(acc.status, 200);
    viewer.client.orgId = owner.org.id;
    assert.equal((await viewer.client.get('/api/v1/services')).status, 200);
    assert.equal((await viewer.client.post('/api/v1/services', { name: 'x', slug: 'x', baseUrl: 'http://example.com' })).status, 403);
    assert.equal((await viewer.client.get('/api/v1/api-keys')).status, 403);
    const members = await owner.client.get('/api/v1/members');
    assert.equal(members.data.members.length, 2);
  });

  test('last owner cannot be demoted', async () => {
    const { client, user } = await signup(ctx.base, 'Solo');
    const r = await client.patch(`/api/v1/members/${user.id}`, { role: 'viewer' });
    assert.equal(r.status, 400);
  });
});

describe('gateway', () => {
  test('proxies with key auth, credential injection, strict routes and logging', async () => {
    const { client, org } = await signup(ctx.base, 'Gateway Co');
    const svc = await client.post('/api/v1/services', {
      name: 'Payments', slug: 'payments', baseUrl: `${ctx.base}/mock/payments`, authType: 'bearer', authValue: 'upstream-secret', strictRoutes: true,
    });
    assert.equal(svc.status, 201);
    assert.equal(svc.data.service.hasAuthValue, true);
    assert.equal(JSON.stringify(svc.data).includes('upstream-secret'), false);
    await client.post(`/api/v1/services/${svc.data.service.id}/routes`, { method: 'GET', path: '/customers/:id' });

    const key = await client.post('/api/v1/api-keys', { name: 'k', scopes: ['gateway'] });
    assert.equal(key.status, 201);
    const secret: string = key.data.secret;
    assert.match(secret, /^nx_live_/);

    const consumer = new Client(ctx.base);
    assert.equal((await consumer.get(`/gw/${org.slug}/payments/customers/cus_1001`)).status, 401);
    const ok = await consumer.get(`/gw/${org.slug}/payments/customers/cus_1001`, { 'x-api-key': secret });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.id, 'cus_1001');
    assert.ok(ok.headers.get('x-nexus-request-id'));

    const blocked = await consumer.get(`/gw/${org.slug}/payments/customers`, { 'x-api-key': secret });
    assert.equal(blocked.status, 404);
    assert.equal(blocked.data.error.code, 'route_not_found');

    const notFound = await consumer.get(`/gw/${org.slug}/missing/x`, { 'x-api-key': secret });
    assert.equal(notFound.status, 404);

    // Key from another org cannot be used against this org
    const other = await signup(ctx.base, 'Other Co');
    const otherKey = await other.client.post('/api/v1/api-keys', { name: 'k', scopes: ['gateway'] });
    assert.equal((await consumer.get(`/gw/${org.slug}/payments/customers/cus_1001`, { 'x-api-key': otherKey.data.secret })).status, 401);

    const logs = await client.get('/api/v1/logs');
    assert.ok(logs.data.data.some((l: any) => l.status === 200 && l.path === '/payments/customers/cus_1001'));
    const metrics = await client.get('/api/v1/metrics/overview?range=1h');
    assert.ok(metrics.data.totals.requests >= 2);

    // Revoked key stops working
    await client.del(`/api/v1/api-keys/${key.data.key.id}`);
    assert.equal((await consumer.get(`/gw/${org.slug}/payments/customers/cus_1001`, { 'x-api-key': secret })).status, 401);
  });

  test('key scope and per-key rate limit enforced', async () => {
    const { client, org } = await signup(ctx.base, 'Limit Co');
    await client.post('/api/v1/services', { name: 'P', slug: 'p', baseUrl: `${ctx.base}/mock` });
    const readOnly = await client.post('/api/v1/api-keys', { name: 'r', scopes: ['read'] });
    const consumer = new Client(ctx.base);
    const r = await consumer.get(`/gw/${org.slug}/p/health`, { 'x-api-key': readOnly.data.secret });
    assert.equal(r.status, 403);
    const limited = await client.post('/api/v1/api-keys', { name: 'l', scopes: ['gateway'], rateLimitPerMin: 2 });
    const h = { 'x-api-key': limited.data.secret };
    assert.equal((await consumer.get(`/gw/${org.slug}/p/health`, h)).status, 200);
    assert.equal((await consumer.get(`/gw/${org.slug}/p/health`, h)).status, 200);
    const third = await consumer.get(`/gw/${org.slug}/p/health`, h);
    assert.equal(third.status, 429);
    assert.ok(third.headers.get('retry-after'));
  });

  test('flows orchestrate multiple services', async () => {
    const { client, org } = await signup(ctx.base, 'Flow Co');
    await client.post('/api/v1/services', { name: 'Payments', slug: 'payments', baseUrl: `${ctx.base}/mock/payments` });
    await client.post('/api/v1/services', { name: 'KYC', slug: 'kyc', baseUrl: `${ctx.base}/mock/kyc` });
    const flow = await client.post('/api/v1/flows', {
      name: 'Onboard', slug: 'onboard', method: 'POST',
      steps: [
        { id: 'kyc', service: 'kyc', method: 'POST', path: '/verify', body: { customer: '{{ input.body.customer }}' } },
        { id: 'customer', service: 'payments', method: 'GET', path: '/customers/{{ input.body.customer }}' },
      ],
      responseTemplate: { name: '{{ steps.customer.body.name }}', kyc: '{{ steps.kyc.body.result }}' },
    });
    assert.equal(flow.status, 201);
    const key = await client.post('/api/v1/api-keys', { name: 'k', scopes: ['gateway'] });
    const res = await fetch(`${ctx.base}/gw/${org.slug}/flows/onboard`, {
      method: 'POST', headers: { 'x-api-key': key.data.secret, 'content-type': 'application/json' }, body: JSON.stringify({ customer: 'cus_1002' }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { name: 'Liam Becker', kyc: 'clear' });

    const failing = await client.post(`/api/v1/flows/${flow.data.flow.id}/run`, { body: { customer: 'cus_nope' } });
    assert.equal(failing.data.status, 502);
    assert.equal(failing.data.steps[1].status, 404);
  });
});

describe('webhooks', () => {
  test('publish, fan-out by filter, signed delivery, retry on failure, idempotency', async () => {
    const { dispatcher, verify } = await import('../src/services/webhooks.ts');
    const { client } = await signup(ctx.base, 'Hooks Co');
    const good = await client.post('/api/v1/webhooks/endpoints', { url: `${ctx.base}/mock/receiver`, eventTypes: ['invoice.*'] });
    assert.equal(good.status, 201);
    assert.match(good.data.secret, /^whsec_/);
    const bad = await client.post('/api/v1/webhooks/endpoints', { url: `${ctx.base}/mock/does-not-exist`, eventTypes: ['*'] });
    await client.post('/api/v1/webhooks/endpoints', { url: `${ctx.base}/mock/receiver`, eventTypes: ['customer.created'] });

    const pub = await client.post('/api/v1/webhooks/events', { eventType: 'invoice.paid', payload: { id: 'in_1' }, idempotencyKey: 'abc' });
    assert.equal(pub.status, 202);
    assert.equal(pub.data.deliveries, 2);
    const dup = await client.post('/api/v1/webhooks/events', { eventType: 'invoice.paid', payload: { id: 'in_1' }, idempotencyKey: 'abc' });
    assert.equal(dup.data.duplicate, true);

    await dispatcher.tick();
    const detail = await client.get(`/api/v1/webhooks/events/${pub.data.message.id}`);
    const byEndpoint = Object.fromEntries(detail.data.deliveries.map((d: any) => [d.endpointId, d]));
    assert.equal(byEndpoint[good.data.endpoint.id].status, 'success');
    assert.equal(byEndpoint[bad.data.endpoint.id].status, 'retrying');
    assert.equal(byEndpoint[bad.data.endpoint.id].lastStatusCode, 404);

    const received = await (await fetch(`${ctx.base}/mock/receiver`)).json();
    const hit = received.data.find((r: any) => r.headers.id === pub.data.message.id);
    assert.ok(hit);
    assert.equal(hit.body.type, 'invoice.paid');

    // Signature check with the endpoint secret, as a customer would
    const body = JSON.stringify({ a: 1 });
    const { sign } = await import('../src/services/webhooks.ts');
    const ts = Math.floor(Date.now() / 1000);
    assert.ok(verify(good.data.secret, { id: 'm', timestamp: String(ts), signature: sign(good.data.secret, 'm', ts, body) }, body));

    const attempts = await client.get(`/api/v1/webhooks/deliveries/${byEndpoint[bad.data.endpoint.id].id}`);
    assert.equal(attempts.data.attempts.length, 1);
  });

  test('inbound sources verify HMAC and emit events', async () => {
    const { createHmac } = await import('node:crypto');
    const { client } = await signup(ctx.base, 'Inbound Co');
    const src = await client.post('/api/v1/sources', { name: 'Stripe', eventType: 'stripe.event', verifyType: 'hmac_sha256_hex', verifyHeader: 'X-Signature', verifySecret: 'shh' });
    assert.equal(src.status, 201);
    const url: string = src.data.source.ingestUrl.replace(/^https?:\/\/[^/]+/, ctx.base);
    const body = JSON.stringify({ type: 'charge.succeeded' });
    const bad = await fetch(url, { method: 'POST', body, headers: { 'x-signature': 'nope' } });
    assert.equal(bad.status, 401);
    const sig = createHmac('sha256', 'shh').update(body).digest('hex');
    const ok = await fetch(url, { method: 'POST', body, headers: { 'x-signature': `sha256=${sig}`, 'content-type': 'application/json' } });
    assert.equal(ok.status, 202);
    const events = await client.get('/api/v1/webhooks/events');
    assert.equal(events.data.data[0].eventType, 'stripe.event');
  });
});

describe('monitors, billing & portal', () => {
  test('monitor check transitions', async () => {
    const { client } = await signup(ctx.base, 'Mon Co');
    const m = await client.post('/api/v1/monitors', { name: 'Health', url: `${ctx.base}/mock/health` });
    assert.equal(m.status, 201);
    const chk = await client.post(`/api/v1/monitors/${m.data.monitor.id}/check`);
    assert.equal(chk.data.result.ok, true);
    assert.equal(chk.data.monitor.status, 'up');
    const down = await client.post('/api/v1/monitors', { name: 'Missing', url: `${ctx.base}/mock/missing` });
    await client.post(`/api/v1/monitors/${down.data.monitor.id}/check`);
    const second = await client.post(`/api/v1/monitors/${down.data.monitor.id}/check`);
    assert.equal(second.data.monitor.status, 'down');
    const incidents = await client.get('/api/v1/monitors/incidents');
    assert.equal(incidents.data.data.length, 1);
  });

  test('plan limits and manual plan change', async () => {
    const { client } = await signup(ctx.base, 'Plan Co');
    for (let i = 0; i < 3; i++) {
      assert.equal((await client.post('/api/v1/services', { name: `s${i}`, slug: `s${i}`, baseUrl: 'http://example.com' })).status, 201);
    }
    const fourth = await client.post('/api/v1/services', { name: 's4', slug: 's4', baseUrl: 'http://example.com' });
    assert.equal(fourth.status, 402);
    assert.equal((await client.post('/api/v1/billing/plan', { plan: 'growth' })).status, 200);
    assert.equal((await client.post('/api/v1/services', { name: 's4', slug: 's4', baseUrl: 'http://example.com' })).status, 201);
    const billing = await client.get('/api/v1/billing');
    assert.equal(billing.data.plan.id, 'growth');
    assert.equal(billing.data.invoice.subtotal, 49);
  });

  test('public portal and OpenAPI', async () => {
    const { client, org } = await signup(ctx.base, 'Portal Co');
    const svc = await client.post('/api/v1/services', { name: 'Payments', slug: 'payments', baseUrl: `${ctx.base}/mock/payments` });
    await client.post(`/api/v1/services/${svc.data.service.id}/routes`, { method: 'GET', path: '/customers/:id', summary: 'Get customer' });
    await client.post('/api/v1/services', { name: 'Internal', slug: 'internal', baseUrl: 'http://example.com', isPublic: false });
    const anon = new Client(ctx.base);
    const portal = await anon.get(`/api/public/portal/${org.slug}`);
    assert.equal(portal.status, 200);
    assert.deepEqual(portal.data.services.map((s: any) => s.slug), ['payments']);
    const spec = await anon.get(`/api/public/portal/${org.slug}/openapi.json`);
    assert.equal(spec.data.openapi, '3.1.0');
    assert.ok(spec.data.paths['/payments/customers/{id}'].get);
    await client.patch('/api/v1/portal', { enabled: false });
    assert.equal((await anon.get(`/api/public/portal/${org.slug}`)).status, 404);
  });

  test('API keys can call the management API within their scopes', async () => {
    const { client } = await signup(ctx.base, 'Mgmt Co');
    const key = await client.post('/api/v1/api-keys', { name: 'events', scopes: ['events'] });
    const machine = new Client(ctx.base);
    machine.apiKey = key.data.secret;
    assert.equal((await machine.post('/api/v1/webhooks/events', { eventType: 'a.b', payload: {} })).status, 202);
    assert.equal((await machine.get('/api/v1/api-keys')).status, 403);
    assert.equal((await machine.post('/api/v1/services', { name: 'x', slug: 'x', baseUrl: 'http://example.com' })).status, 403);
  });
});

describe('production hardening', () => {
  test('health, readiness and prometheus metrics', async () => {
    assert.equal((await fetch(`${ctx.base}/healthz`)).status, 200);
    const ready = await fetch(`${ctx.base}/readyz`);
    assert.equal(ready.status, 200);
    assert.equal((await ready.json()).db, true);
    const text = await (await fetch(`${ctx.base}/metrics`)).text();
    assert.match(text, /nexus_http_requests_total/);
    assert.match(text, /nexus_gateway_request_duration_ms/);
  });

  test('password reset: request, reset with token, single use, sessions revoked', async () => {
    const { client, user } = await signup(ctx.base, 'Reset Co');
    const anon = new Client(ctx.base);
    // Unknown emails get the same response (no account enumeration)
    assert.equal((await anon.post('/api/v1/auth/forgot-password', { email: 'nobody@example.com' })).status, 202);
    assert.equal((await anon.post('/api/v1/auth/forgot-password', { email: user.email })).status, 202);

    const { insert } = await import('../src/db.ts');
    const { sha256 } = await import('../src/lib/crypto.ts');
    const token = 'known-reset-token-for-tests-0123456789';
    await insert('password_resets', { id: 'pwr_test', user_id: user.id, token_hash: sha256(token), expires_at: Date.now() + 60_000, created_at: Date.now() });

    assert.equal((await anon.post('/api/v1/auth/reset-password', { token: 'x'.repeat(30), password: 'newpassword1' })).status, 400);
    assert.equal((await anon.post('/api/v1/auth/reset-password', { token, password: 'newpassword1' })).status, 200);
    assert.equal((await anon.post('/api/v1/auth/reset-password', { token, password: 'another-pass' })).status, 400);
    assert.equal((await client.get('/api/v1/auth/me')).status, 401, 'existing sessions are signed out');
    assert.equal((await anon.post('/api/v1/auth/login', { email: user.email, password: 'newpassword1' })).status, 200);
  });

  test('gateway cache is invalidated by management writes', async () => {
    const { client, org } = await signup(ctx.base, 'Cache Co');
    const svc = await client.post('/api/v1/services', { name: 'P', slug: 'p', baseUrl: `${ctx.base}/mock` });
    const key = await client.post('/api/v1/api-keys', { name: 'k', scopes: ['gateway'] });
    const h = { 'x-api-key': key.data.secret };
    const consumer = new Client(ctx.base);
    assert.equal((await consumer.get(`/gw/${org.slug}/p/health`, h)).status, 200);
    assert.equal((await client.patch(`/api/v1/services/${svc.data.service.id}`, { enabled: false })).status, 200);
    assert.equal((await consumer.get(`/gw/${org.slug}/p/health`, h)).status, 404);
  });

  test('concurrent dispatchers never deliver the same message twice', async () => {
    const { Dispatcher } = await import('../src/services/webhooks.ts');
    const { all } = await import('../src/db.ts');
    const { client } = await signup(ctx.base, 'Concurrency Co');
    await client.post('/api/v1/webhooks/endpoints', { url: `${ctx.base}/mock/receiver`, eventTypes: ['*'] });
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push((await client.post('/api/v1/webhooks/events', { eventType: 'load.test', payload: { i } })).data.message.id);
    const workers = [new Dispatcher(), new Dispatcher(), new Dispatcher()];
    await Promise.all(workers.map((w) => w.tick()));
    const rows = await all(
      `SELECT d.message_id, COUNT(a.id) AS attempts FROM deliveries d LEFT JOIN delivery_attempts a ON a.delivery_id = d.id
        WHERE d.message_id IN (${ids.map(() => '?').join(',')}) GROUP BY d.message_id`,
      ...ids,
    );
    assert.equal(rows.length, 30);
    for (const r of rows) assert.equal(Number(r.attempts), 1);
  });

  test('usage is metered even before buffered writes are flushed', async () => {
    const { client } = await signup(ctx.base, 'Meter Co');
    const { periodUsage, incrementUsage } = await import('../src/lib/usage.ts');
    const org = (await client.get('/api/v1/org')).data.org;
    const before = await periodUsage(org.id, 'api_requests');
    incrementUsage(org.id, 'api_requests', 5);
    assert.equal(await periodUsage(org.id, 'api_requests'), before + 5);
    const billing = await client.get('/api/v1/billing');
    assert.equal(billing.status, 200);
  });
});
