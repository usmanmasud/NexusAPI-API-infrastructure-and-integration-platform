import './helpers.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../src/lib/template.ts';
import { RateLimiter } from '../src/lib/ratelimit.ts';
import { decrypt, encrypt, hashPassword, verifyPassword } from '../src/lib/crypto.ts';
import { isPrivateIp } from '../src/lib/ssrf.ts';
import { compileRoute, matchRoute } from '../src/services/gateway.ts';
import { matchesEvent, sign, verify, generateSecret } from '../src/services/webhooks.ts';
import { overageCost } from '../src/lib/plans.ts';

test('template: full expressions keep raw values, partials interpolate', () => {
  const ctx = { input: { query: { id: 'cus_1' } }, steps: { a: { body: { items: [1, 2] } } } };
  assert.deepEqual(render('{{ steps.a.body.items }}', ctx), [1, 2]);
  assert.equal(render('/customers/{{ input.query.id }}/charges', ctx), '/customers/cus_1/charges');
  assert.equal(render('{{ input.query.limit ?? 10 }}', ctx), 10);
  assert.deepEqual(render({ x: ['{{input.query.id}}'] }, ctx), { x: ['cus_1'] });
  assert.equal(render('{{ constructor.prototype }}', ctx), undefined);
});

test('rate limiter blocks after limit within window', () => {
  const rl = new RateLimiter(60_000);
  const t = 1_000_000_000;
  for (let i = 0; i < 5; i++) assert.equal(rl.hit('k', 5, t + i).allowed, true);
  const blocked = rl.hit('k', 5, t + 10);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(rl.hit('other', 5, t).allowed, true);
});

test('password hashing and secret encryption round-trip', () => {
  const h = hashPassword('s3cret-password');
  assert.ok(verifyPassword('s3cret-password', h));
  assert.ok(!verifyPassword('wrong', h));
  const enc = encrypt('upstream-token');
  assert.notEqual(enc, 'upstream-token');
  assert.equal(decrypt(enc), 'upstream-token');
});

test('ssrf: private ranges detected', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '::1', '::ffff:10.0.0.1', 'fd00::1']) {
    assert.ok(isPrivateIp(ip), ip);
  }
  for (const ip of ['8.8.8.8', '203.0.113.10', '2606:4700::1111']) assert.ok(!isPrivateIp(ip), ip);
});

test('route matching supports params and wildcards', () => {
  assert.ok(compileRoute('/customers/:id').test('/customers/cus_1'));
  assert.ok(!compileRoute('/customers/:id').test('/customers/cus_1/charges'));
  assert.ok(compileRoute('/files/*').test('/files/a/b/c'));
  assert.ok(compileRoute('/items/{id}').test('/items/42/'));
  const routes = [{ id: '1', method: 'GET', path: '/a/:x' }, { id: '2', method: 'ANY', path: '/b' }];
  assert.equal(matchRoute(routes, 'GET', '/a/1')?.id, '1');
  assert.equal(matchRoute(routes, 'POST', '/a/1'), undefined);
  assert.equal(matchRoute(routes, 'DELETE', '/b')?.id, '2');
});

test('webhook signatures (Standard Webhooks) verify and reject tampering', () => {
  const secret = generateSecret();
  const ts = Math.floor(Date.now() / 1000);
  const body = '{"hello":"world"}';
  const signature = sign(secret, 'msg_1', ts, body);
  assert.ok(verify(secret, { id: 'msg_1', timestamp: String(ts), signature }, body));
  assert.ok(!verify(secret, { id: 'msg_1', timestamp: String(ts), signature }, body + ' '));
  assert.ok(!verify(secret, { id: 'msg_1', timestamp: String(ts - 3600), signature: sign(secret, 'msg_1', ts - 3600, body) }, body));
});

test('event filters', () => {
  assert.ok(matchesEvent(['*'], 'a.b'));
  assert.ok(matchesEvent(['payment.*'], 'payment.failed'));
  assert.ok(!matchesEvent(['payment.*'], 'invoice.paid'));
  assert.ok(matchesEvent(['invoice.paid'], 'invoice.paid'));
});

test('overage pricing rounds up per block', () => {
  assert.equal(overageCost(900, 1000, { per: 100, price: 1 }), 0);
  assert.equal(overageCost(1001, 1000, { per: 100, price: 1 }), 1);
  assert.equal(overageCost(1250, 1000, { per: 100, price: 0.5 }), 1.5);
  assert.equal(overageCost(5000, 1000, null), 0);
});
