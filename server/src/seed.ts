/**
 * Seeds a demo workspace ("Acme Pay") with services, flows, webhooks, monitors and 7 days of
 * synthetic traffic so the dashboard is populated. Safe to re-run: skips if the demo user exists.
 *   npm run seed            -> create demo data
 *   npm run seed -- --reset -> delete the demo org/user first
 */
import { config } from './config.ts';
import { all, closeDb, initDb, insert, insertMany, one, run, tx } from './db.ts';
import { encrypt, hashPassword } from './lib/crypto.ts';
import { newId } from './lib/ids.ts';
import { incrementUsage } from './lib/usage.ts';
import { flushWrites } from './lib/writeBuffer.ts';
import { generateKey } from './routes/apiKeys.ts';
import { createOrg } from './routes/auth.ts';
import { generateSecret } from './services/webhooks.ts';

const DEMO_EMAIL = 'demo@nexusapi.dev';
const DEMO_PASSWORD = 'demo12345';
const base = config.publicUrl;

await initDb();

if (process.argv.includes('--reset')) {
  const user = await one('SELECT id FROM users WHERE email = ?', DEMO_EMAIL);
  if (user) {
    for (const m of await all("SELECT org_id FROM memberships WHERE user_id = ? AND role = 'owner'", user.id)) {
      await run('DELETE FROM request_logs WHERE org_id = ?', m.org_id);
      await run('DELETE FROM usage_daily WHERE org_id = ?', m.org_id);
      await run('DELETE FROM orgs WHERE id = ?', m.org_id);
    }
    await run('DELETE FROM users WHERE id = ?', user.id);
    console.log('Removed existing demo data');
  }
}

if (await one('SELECT 1 FROM users WHERE email = ?', DEMO_EMAIL)) {
  console.log(`Demo user already exists. Log in with ${DEMO_EMAIL} / ${DEMO_PASSWORD} (use --reset to recreate).`);
  await closeDb();
  process.exit(0);
}

const now = Date.now();
const H = 3_600_000;
const D = 24 * H;
const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

const result = await tx(async () => {
  const userId = newId('usr');
  await insert('users', { id: userId, email: DEMO_EMAIL, name: 'Demo Admin', password_hash: hashPassword(DEMO_PASSWORD), created_at: now - 30 * D });
  const org = await createOrg('Acme Pay', userId, 'billing@acmepay.example');
  await run(
    "UPDATE orgs SET plan = 'growth', portal_title = ?, portal_description = ?, portal_accent = ?, created_at = ? WHERE id = ?",
    'Acme Pay Developers',
    'Accept payments, verify customers and sync inventory with the Acme Pay platform. All APIs are served through a single, secure gateway with API-key authentication and signed webhooks.',
    '#6366f1',
    now - 30 * D,
    org.id,
  );

  // ---- Services & routes ----
  const services = [
    {
      name: 'Payments API', slug: 'payments', description: 'Customers, charges and balances.', base_url: `${base}/mock/payments`,
      auth_type: 'bearer', auth_value_enc: encrypt('sk_test_upstream_demo'), rate_limit_per_min: 1200, strict_routes: 0,
      routes: [
        ['GET', '/customers', 'List customers', null, '{\n  "data": [{ "id": "cus_1001", "name": "Ada Okafor" }],\n  "has_more": false\n}'],
        ['GET', '/customers/:id', 'Retrieve a customer', null, '{\n  "id": "cus_1001",\n  "name": "Ada Okafor",\n  "balance": 125000,\n  "currency": "NGN"\n}'],
        ['GET', '/customers/:id/charges', 'List charges for a customer', null, '{ "data": [] }'],
        ['POST', '/charges', 'Create a charge', '{\n  "customer": "cus_1001",\n  "amount": 5000,\n  "currency": "NGN"\n}', '{\n  "id": "ch_l3k2",\n  "status": "succeeded"\n}'],
      ],
    },
    {
      name: 'Inventory API', slug: 'inventory', description: 'Product catalogue and stock levels for commerce partners.', base_url: `${base}/mock/inventory`,
      auth_type: 'header', auth_name: 'X-Inventory-Token', auth_value_enc: encrypt('inv_demo_token'), rate_limit_per_min: 600, strict_routes: 1,
      routes: [
        ['GET', '/products', 'List products', null, '{ "data": [{ "sku": "SKU-TSHIRT", "stock": 142 }] }'],
        ['GET', '/products/:sku', 'Retrieve a product', null, '{ "sku": "SKU-TSHIRT", "name": "Logo T-Shirt", "stock": 142 }'],
      ],
    },
    {
      name: 'KYC API', slug: 'kyc', description: 'Identity verification for onboarding.', base_url: `${base}/mock/kyc`,
      auth_type: 'none', rate_limit_per_min: null, strict_routes: 0,
      routes: [['POST', '/verify', 'Verify a customer identity', '{ "customer": "cus_1001" }', '{ "reference": "kyc_x1", "result": "clear", "score": 0.97 }']],
    },
  ];
  const serviceIds: Record<string, string> = {};
  for (const s of services) {
    const id = newId('svc');
    serviceIds[s.slug] = id;
    await insert('services', {
      id, org_id: org.id, name: s.name, slug: s.slug, description: s.description, base_url: s.base_url,
      auth_type: s.auth_type, auth_name: (s as any).auth_name ?? null, auth_value_enc: (s as any).auth_value_enc ?? null,
      timeout_ms: 10_000, retries: 1, rate_limit_per_min: s.rate_limit_per_min, strict_routes: s.strict_routes,
      is_public: 1, enabled: 1, created_at: now - 28 * D, updated_at: now - 2 * D,
    });
    for (const [method, path, summary, reqEx, resEx] of s.routes) {
      await insert('routes', { id: newId('rte'), service_id: id, org_id: org.id, method, path, summary, description: '', request_example: reqEx, response_example: resEx, created_at: now - 28 * D });
    }
  }

  // ---- Flows ----
  const flows = [
    {
      name: 'Customer overview', slug: 'customer-overview', method: 'GET',
      description: 'Aggregates a customer profile and their recent charges in a single call. Pass ?id=cus_1001',
      steps: [
        { id: 'customer', service: 'payments', method: 'GET', path: '/customers/{{ input.query.id }}' },
        { id: 'charges', service: 'payments', method: 'GET', path: '/customers/{{ input.query.id }}/charges' },
      ],
      response: { customer: '{{ steps.customer.body }}', recent_charges: '{{ steps.charges.body.data }}' },
    },
    {
      name: 'Onboard & charge', slug: 'onboard-and-charge', method: 'POST',
      description: 'Runs KYC verification, then creates the first charge only if the check is clear.',
      steps: [
        { id: 'kyc', service: 'kyc', method: 'POST', path: '/verify', body: { customer: '{{ input.body.customer }}' } },
        { id: 'charge', service: 'payments', method: 'POST', path: '/charges', when: "steps.kyc.body.result", body: { customer: '{{ input.body.customer }}', amount: '{{ input.body.amount }}', currency: '{{ input.body.currency ?? "USD" }}' } },
      ],
      response: { kyc: '{{ steps.kyc.body }}', charge: '{{ steps.charge.body }}' },
    },
  ];
  for (const f of flows) {
    await insert('flows', { id: newId('flw'), org_id: org.id, name: f.name, slug: f.slug, description: f.description, method: f.method, steps: JSON.stringify(f.steps), response_template: JSON.stringify(f.response), enabled: 1, created_at: now - 20 * D, updated_at: now - 3 * D });
  }

  // ---- API keys ----
  const keys = [
    { name: 'Production backend', scopes: ['gateway', 'events', 'read'], rate: null },
    { name: 'Partner: ShopLink app', scopes: ['gateway'], rate: 600 },
    { name: 'Mobile app', scopes: ['gateway'], rate: 300 },
  ];
  const keyIds: string[] = [];
  let primarySecret = '';
  for (const [i, k] of keys.entries()) {
    const g = generateKey('live');
    if (i === 0) primarySecret = g.secret;
    const id = newId('key');
    keyIds.push(id);
    await insert('api_keys', { id, org_id: org.id, name: k.name, prefix: g.prefix, key_hash: g.hash, environment: 'live', scopes: JSON.stringify(k.scopes), rate_limit_per_min: k.rate, last_used_at: now - rand(0, H), created_by: userId, created_at: now - (25 - i * 5) * D });
  }

  // ---- Event types, endpoints, sources ----
  const eventTypes: [string, string, unknown][] = [
    ['payment.succeeded', 'A charge was captured successfully.', { id: 'ch_l3k2', amount: 5000, currency: 'NGN', customer: 'cus_1001' }],
    ['payment.failed', 'A charge was declined or errored.', { id: 'ch_l3k3', amount: 5000, reason: 'insufficient_funds' }],
    ['customer.created', 'A new customer was created.', { id: 'cus_1005', email: 'new@example.com' }],
    ['invoice.paid', 'An invoice was paid in full.', { id: 'in_88', amount_paid: 49900 }],
    ['payout.completed', 'Funds were settled to a bank account.', { id: 'po_12', amount: 1250000, bank: 'GTB' }],
  ];
  for (const [name, description, example] of eventTypes) {
    await insert('event_types', { id: newId('evt'), org_id: org.id, name, description, example: JSON.stringify(example), created_at: now - 25 * D });
  }
  const endpoints = [
    { id: newId('ep'), url: `${base}/mock/receiver`, description: 'Ledger service (all events)', types: ['*'] },
    { id: newId('ep'), url: `${base}/mock/flaky`, description: 'Risk engine (payments only, flaky)', types: ['payment.*'] },
  ];
  for (const e of endpoints) {
    await insert('webhook_endpoints', { id: e.id, org_id: org.id, url: e.url, description: e.description, secret_enc: encrypt(generateSecret()), event_types: JSON.stringify(e.types), headers: '{}', enabled: 1, created_at: now - 24 * D, updated_at: now - 24 * D });
  }
  await insert('sources', { id: newId('src'), org_id: org.id, name: 'Card processor callbacks', token: `in_demo${newId('x').slice(2, 26)}`, event_type: 'processor.callback', verify_type: 'hmac_sha256_hex', verify_header: 'x-signature', verify_secret_enc: encrypt('processor_shared_secret'), enabled: 1, received_count: 0, created_at: now - 10 * D });

  // ---- Monitors ----
  const monitors = [
    { name: 'Payments API health', url: `${base}/mock/health`, failRate: 0 },
    { name: 'Inventory catalogue', url: `${base}/mock/inventory/products`, failRate: 0.03 },
    { name: 'Risk engine', url: `${base}/mock/flaky`, failRate: 0.5, paused: 1 },
  ];
  for (const m of monitors) {
    const id = newId('mon');
    await insert('monitors', { id, org_id: org.id, name: m.name, url: m.url, method: 'GET', headers: '{}', interval_sec: 60, timeout_ms: 10_000, expected_status: 200, status: 'up', paused: m.paused ?? 0, consecutive_failures: 0, last_checked_at: now - 30_000, last_latency_ms: Math.round(rand(20, 120)), created_at: now - 14 * D });
    for (let t = now - 24 * H; t < now; t += 5 * 60_000) {
      const ok = Math.random() >= m.failRate;
      await insert('monitor_checks', { id: newId('chk'), monitor_id: id, org_id: org.id, ok: ok ? 1 : 0, status_code: ok ? 200 : 503, latency_ms: Math.round(rand(15, 140)), error: ok ? null : 'Expected HTTP 200, got 503', created_at: t });
    }
    if (m.failRate > 0 && m.failRate < 0.5) {
      await insert('incidents', { id: newId('inc'), org_id: org.id, monitor_id: id, cause: 'Expected HTTP 200, got 503', started_at: now - 9 * H, resolved_at: now - 9 * H + 7 * 60_000 });
    }
  }

  // ---- Synthetic traffic (7 days) ----
  const routesBySvc: Record<string, string[]> = {
    payments: ['/customers', '/customers/cus_1001', '/customers/cus_1002', '/customers/cus_1003/charges', '/charges'],
    inventory: ['/products', '/products/SKU-TSHIRT', '/products/SKU-HOODIE'],
    kyc: ['/verify'],
  };
  const weights = [['payments', 0.62], ['inventory', 0.28], ['kyc', 0.1]] as const;
  let total = 0;
  const logRows: Record<string, any>[] = [];
  for (let t = now - 7 * D; t < now; t += 10 * 60_000) {
    const hour = new Date(t).getUTCHours();
    const diurnal = 0.35 + 0.65 * Math.sin(((hour - 6) / 24) * Math.PI * 2) ** 2;
    const n = Math.round(rand(6, 14) * diurnal * (1 + (t - (now - 7 * D)) / (7 * D) * 0.4));
    for (let i = 0; i < n; i++) {
      const r = Math.random();
      const svc = r < weights[0][1] ? 'payments' : r < weights[0][1] + weights[1][1] ? 'inventory' : 'kyc';
      const path = pick(routesBySvc[svc]);
      const method = path === '/charges' || path === '/verify' ? 'POST' : 'GET';
      const roll = Math.random();
      const status = roll < 0.012 ? pick([500, 502, 503, 504]) : roll < 0.05 ? pick([400, 401, 404, 422, 429]) : method === 'POST' ? 201 : 200;
      const upstream = Math.round(svc === 'kyc' ? rand(140, 420) : rand(14, 160) * (Math.random() < 0.05 ? 4 : 1));
      const ts = Math.round(t + rand(0, 10 * 60_000));
      logRows.push({
        id: newId('req'), org_id: org.id, kind: 'service', target_id: serviceIds[svc], target_slug: svc,
        api_key_id: pick([keyIds[0], keyIds[0], keyIds[1], keyIds[2]]), method, path: `/${svc}${path}`, status,
        latency_ms: upstream + Math.round(rand(2, 9)), upstream_latency_ms: upstream, req_bytes: method === 'POST' ? 120 : 0,
        res_bytes: Math.round(rand(200, 4000)), ip: `203.0.113.${Math.floor(rand(1, 254))}`, user_agent: pick(['acme-backend/2.3', 'ShopLink/1.8', 'AcmeMobile/5.1 (iOS)']),
        error: status >= 500 ? `Upstream HTTP ${status}` : null, created_at: ts,
      });
      incrementUsage(org.id, 'api_requests', 1, ts);
      total++;
    }
    // A few flow invocations
    if (Math.random() < 0.6) {
      const ts = Math.round(t + rand(0, 10 * 60_000));
      logRows.push({ id: newId('req'), org_id: org.id, kind: 'flow', target_id: null, target_slug: 'flows/customer-overview', api_key_id: keyIds[2], method: 'GET', path: '/flows/customer-overview?id=cus_1001', status: 200, latency_ms: Math.round(rand(60, 220)), upstream_latency_ms: null, req_bytes: 0, res_bytes: 1800, ip: '203.0.113.9', user_agent: 'AcmeMobile/5.1 (iOS)', error: null, created_at: ts });
      incrementUsage(org.id, 'api_requests', 1, ts);
      total++;
    }
  }

  await insertMany('request_logs', logRows);

  // ---- Webhook history ----
  let messages = 0;
  for (let t = now - 3 * D; t < now - 5 * 60_000; t += rand(8, 25) * 60_000) {
    const [type, , example] = pick(eventTypes);
    const msgId = newId('msg');
    await insert('messages', { id: msgId, org_id: org.id, event_type: type, payload: JSON.stringify(example), created_at: Math.round(t) });
    incrementUsage(org.id, 'webhook_messages', 1, Math.round(t));
    messages++;
    for (const e of endpoints) {
      if (e.types[0] !== '*' && !type.startsWith('payment.')) continue;
      const fails = e.types[0] === '*' ? Math.random() < 0.02 : Math.random() < 0.3;
      const dId = newId('dlv');
      const attempts = fails ? (Math.random() < 0.5 ? 3 : 9) : Math.random() < 0.1 ? 2 : 1;
      const finalOk = !fails || attempts === 3;
      await insert('deliveries', { id: dId, org_id: org.id, message_id: msgId, endpoint_id: e.id, status: finalOk ? 'success' : 'failed', attempts, next_attempt_at: null, last_status_code: finalOk ? 200 : 500, last_error: finalOk ? null : 'Endpoint responded with HTTP 500', created_at: Math.round(t), updated_at: Math.round(t + attempts * 60_000), completed_at: Math.round(t + attempts * 60_000) });
      for (let a = 1; a <= attempts; a++) {
        const ok = finalOk && a === attempts;
        await insert('delivery_attempts', { id: newId('att'), delivery_id: dId, org_id: org.id, attempt_no: a, status_code: ok ? 200 : 500, response_body: ok ? '{"ok":true}' : '{"error":"random failure"}', error: ok ? null : 'Endpoint responded with HTTP 500', latency_ms: Math.round(rand(20, 200)), created_at: Math.round(t + (a - 1) * 60_000) });
      }
    }
  }

  // ---- Audit trail ----
  const actions = [
    ['service.created', 'Payments API'], ['service.created', 'Inventory API'], ['api_key.created', 'Production backend'],
    ['webhook_endpoint.created', 'Ledger service'], ['flow.created', 'Customer overview'], ['billing.plan_changed', 'growth'],
  ];
  for (const [i, [action, target]] of actions.entries()) {
    await insert('audit_logs', { id: newId('aud'), org_id: org.id, actor_type: 'user', actor_id: userId, actor_label: DEMO_EMAIL, action, target, metadata: null, ip: '127.0.0.1', created_at: now - (25 - i * 3) * D });
  }

  return { org, primarySecret, total, messages };
});
await flushWrites();
await closeDb();

console.log(`
✔ Demo workspace created: ${result.org.name} (${result.org.slug})
  ${result.total.toLocaleString()} gateway requests and ${result.messages} webhook events of history

  Dashboard login:  ${DEMO_EMAIL} / ${DEMO_PASSWORD}
  Gateway API key:  ${result.primarySecret}

  Try it:
    curl -H "x-api-key: ${result.primarySecret}" ${base}/gw/${result.org.slug}/payments/customers
    curl -H "x-api-key: ${result.primarySecret}" "${base}/gw/${result.org.slug}/flows/customer-overview?id=cus_1001"
`);
