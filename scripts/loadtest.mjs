#!/usr/bin/env node
/**
 * Gateway load test.
 *   node scripts/loadtest.mjs --url http://localhost:4000 --key nx_live_... --org acme-pay \
 *        [--path /payments/customers/cus_1001] [--connections 100] [--duration 20]
 * Without --key, signs up a throwaway account and creates a service pointing at the built-in
 * /mock upstream (requires ENABLE_MOCKS=true and ALLOW_PRIVATE_NETWORK=true on the target).
 */
import autocannon from 'autocannon';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]?.startsWith('--') ? 'true' : all[i + 1]]] : acc), []),
);
const url = (args.url ?? 'http://localhost:4000').replace(/\/$/, '');
const connections = Number(args.connections ?? 100);
const duration = Number(args.duration ?? 20);
let { key, org } = args;
let path = args.path;

async function api(method, p, body, cookie) {
  const res = await fetch(url + p, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(data)}`);
  return { data, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? cookie };
}

if (!key) {
  console.log('No --key given: provisioning a load-test workspace...');
  const email = `loadtest-${Date.now()}@example.com`;
  const s = await api('POST', '/api/v1/auth/signup', { name: 'Load Test', email, password: 'loadtest-password', company: `Load Test ${Date.now()}` });
  const cookie = s.cookie;
  org = s.data.orgs[0].slug;
  // Upgrade so the free-plan quota does not stop the test (manual billing mode only).
  await api('POST', '/api/v1/billing/plan', { plan: 'scale' }, cookie).catch(() => console.warn('  (could not change plan; free quota applies)'));
  // --upstream: base URL of the mock API as seen from the server (defaults to the target itself)
  await api('POST', '/api/v1/services', { name: 'Health', slug: 'health', baseUrl: args.upstream ?? `${url}/mock` }, cookie);
  key = (await api('POST', '/api/v1/api-keys', { name: 'loadtest', scopes: ['gateway'] }, cookie)).data.secret;
  path ??= '/health/health';
}
path ??= '/payments/customers/cus_1001';

const target = `${url}/gw/${org}${path}`;
console.log(`\nLoad testing ${target}\n  ${connections} connections for ${duration}s\n`);

const result = await autocannon({ url: target, connections, duration, headers: { 'x-api-key': key } });
const non2xx = result.non2xx;
console.log(`
Requests:   ${result.requests.total.toLocaleString()} total, ${Math.round(result.requests.average).toLocaleString()} req/s average
Latency:    p50 ${result.latency.p50} ms | p90 ${result.latency.p90} ms | p99 ${result.latency.p99} ms | max ${result.latency.max} ms
Throughput: ${(result.throughput.average / 1024 / 1024).toFixed(2)} MB/s
Errors:     ${result.errors} socket errors, ${result.timeouts} timeouts, ${non2xx} non-2xx responses
`);
process.exit(result.errors || non2xx > result.requests.total * 0.01 ? 1 : 0);
