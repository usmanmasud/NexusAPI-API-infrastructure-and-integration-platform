# NexusAPI

**API infrastructure and integration platform.** NexusAPI gives businesses one place to connect fragmented software systems and manage external integrations:

| Capability | What it does |
|---|---|
| **API Gateway** | Proxies `/gw/{org}/{service}/*` to upstream APIs. Injects credentials, applies timeouts and retries, enforces strict route allow-lists and per-key and per-service rate limits, and logs every request. |
| **Flow orchestration** | Declarative multi-step workflows across services (`/gw/{org}/flows/{slug}`). Supports templating, conditional steps and continue-on-error. |
| **Webhooks** | Outbound webhooks as a service: [Standard Webhooks](https://www.standardwebhooks.com/) signatures, event-type fan-out, idempotency keys, retries with exponential backoff, delivery logs, replay and auto-disable/recover. |
| **Inbound sources** | Unique ingest URLs for third-party webhooks, with HMAC or shared-secret verification. Received requests are fanned out as events. |
| **Monitoring** | Request analytics (p50/p95/p99, error rates, top consumers), uptime monitors, incidents, and alerts published as `nexus.monitor.*` webhook events. |
| **Auth & keys** | Scoped API keys (`gateway`, `events`, `read`, `write`, `admin`) with service allow-lists, expiry, rolling and revocation. Keys are stored as SHA-256 hashes. |
| **Developer portal** | Branded public docs per organization, an auto-generated OpenAPI 3.1 spec, code samples and an event catalogue. |
| **SaaS foundation** | Multi-tenant organizations, RBAC (owner/admin/developer/viewer), invites, audit log, usage metering, plan limits and usage-based billing (Stripe-ready). |

---

## Quick start

Requirements: **Node.js 24+**. No database server is needed: data lives in embedded SQLite (`node:sqlite`). The server runs TypeScript natively with no build step.

```bash
npm install
cp .env.example .env        # optional for local dev
npm run seed                # demo workspace + 7 days of sample traffic
npm run dev                 # API on :4000, dashboard on :5173
```

Open http://localhost:5173 and sign in with **demo@nexusapi.dev / demo12345**.

The seed script prints a gateway API key. Try:

```bash
curl -H "x-api-key: <key>" http://localhost:4000/gw/acme-pay/payments/customers
curl -H "x-api-key: <key>" "http://localhost:4000/gw/acme-pay/flows/customer-overview?id=cus_1001"
```

The demo services point at built-in mock upstreams under `/mock/*` (enabled with `ENABLE_MOCKS`, on by default outside production), so everything works offline.

### Scripts

| Command | Description |
|---|---|
| `npm run dev` | API (watch mode) and Vite dev server together |
| `npm run build` | Build the dashboard into `web/dist` |
| `npm start` | Run the server. It serves `web/dist` when that folder exists |
| `npm run seed [-- --reset]` | Create, or recreate, the demo workspace |
| `npm test` | Server test suite (unit + HTTP integration, in-memory DB) |
| `npm run typecheck` | Type-check server and web |

---

## Production deployment

```bash
export APP_SECRET=$(openssl rand -hex 32)
export PUBLIC_URL=https://api.yourdomain.com
docker compose up -d --build
```

The image builds the dashboard, runs as a non-root user, keeps SQLite on the `/data` volume, and exposes `GET /healthz`. Put it behind a TLS-terminating proxy and set `TRUST_PROXY=true`.

Key settings (see [.env.example](.env.example)):

- `APP_SECRET` is **required** in production. It signs sessions and derives the AES-256-GCM key for secrets at rest. Changing it makes stored upstream credentials and webhook secrets unreadable.
- `ALLOW_PRIVATE_NETWORK` defaults to `false` in production. Outbound calls (gateway, webhooks, monitors) to private and metadata IP ranges are then blocked (SSRF protection).
- `BILLING_MODE=manual` applies plan changes directly. With `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_PRICE_GROWTH`/`STRIPE_PRICE_SCALE` set, upgrades go through Stripe Checkout. Point a Stripe webhook at `POST /api/stripe/webhook`.
- `RESEND_API_KEY` sends invitation emails. Without it, emails are written to the log.

### Scaling notes

The process runs the HTTP server plus three workers: the webhook dispatcher, the monitor scheduler and the retention/maintenance job. Webhook deliveries are claimed with an optimistic lock, so several instances can share one database without double-sending. To scale horizontally beyond a single node:

1. Move storage to Postgres. All SQL goes through `server/src/db.ts`.
2. Replace the in-memory rate limiter in `server/src/lib/ratelimit.ts` with a Redis-backed one.
3. Run workers in a dedicated process (`DISABLE_WORKERS=true` on web nodes).

---

## Architecture

```
            consumers ──► /gw/{org}/{service}/*  ──► upstream APIs
                              │  key auth · scopes · rate limits · quotas
                              │  credential injection · retries · logging
                              ▼
 third parties ──► /in/{token} ──► events ──► dispatcher ──► customer endpoints
                                              (signed, retried, logged)
 dashboard (React) ──► /api/v1/* (session cookie or API key) ──► SQLite
 public ──► /portal/{org} · /api/public/portal/{org}/openapi.json
```

```
server/
  src/
    app.ts              Express app: data plane (/gw, /in), control plane (/api), SPA
    db.ts               SQLite connection, migrations, query helpers
    middleware/auth.ts  Sessions, API keys, RBAC & scope checks, CSRF origin check
    routes/             auth, orgs/team/invites, api-keys, services, flows, gateway,
                        webhooks, sources, monitors, analytics/logs, portal, billing
    services/           gateway proxy + flow engine, webhook dispatcher, monitors, maintenance
    lib/                crypto, plans, usage metering, rate limiter, SSRF guard, templates
    seed.ts, mock.ts    demo data and demo upstream APIs
  test/                 node:test unit + integration suites
web/
  src/
    pages/marketing     landing, pricing, docs
    pages/auth          login, signup, invite acceptance
    pages/app           dashboard: overview, services, flows, webhooks, sources, logs,
                        monitors, keys, portal, team, billing, settings
    pages/portal        public developer portal
```

### Security model

- Passwords use scrypt. Sessions are random tokens stored as hashes in httpOnly SameSite=Lax cookies, and cookie-authenticated mutations also get an Origin check.
- API keys are shown once and stored as SHA-256 hashes. Keys are scoped and can be limited to specific services.
- Upstream credentials, webhook signing secrets and source secrets are encrypted with AES-256-GCM.
- Every query is scoped to the caller's organization. Integration tests cover tenant isolation.
- The audit log records every administrative change with actor and IP.

### Webhook signature verification (for your customers)

```js
import crypto from 'node:crypto';
function verify(secret, headers, rawBody) {
  const { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': sig } = headers;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = 'v1,' + crypto.createHmac('sha256', key).update(`${id}.${ts}.${rawBody}`).digest('base64');
  return sig.split(' ').some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}
```

## Pricing model

Pricing is usage-based (defined in `server/src/lib/plans.ts` and served by `GET /api/public/plans`):

| Plan | Price | Included | Overage |
|---|---|---|---|
| Starter | $0 | 50k requests, 10k webhooks | Hard limit (HTTP 429 / 402) |
| Growth | $49/mo | 1M requests, 250k webhooks | $1 / 100k requests, $1 / 10k webhooks |
| Scale | $299/mo | 10M requests, 2M webhooks | $0.60 / 100k, $0.50 / 10k |
| Enterprise | Custom | Custom volume, SSO, SLA, dedicated deployment | Contract |
