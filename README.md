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
| `npm test` | Server test suite (unit + HTTP integration). Uses in-memory SQLite, or Postgres when `DATABASE_URL` is set |
| `npm run typecheck` | Type-check server and web |
| `npm run loadtest -- --url http://localhost:4000` | Gateway load test (autocannon). Provisions a throwaway workspace unless `--key`/`--org` are given |

---

## Production deployment

NexusAPI ships with two deployment shapes. Both use the same image and code.

### Deploy free on Render + Supabase (no card)

This runs the whole app on a free Render web service, using [render.yaml](render.yaml), with a free Supabase Postgres database.

1. **Database.** Create a free project at supabase.com in the region nearest your users, for example Frankfurt. Open **Connect** and copy the **Session pooler** connection string, which uses IPv4 on port 5432. Put your database password in it.
2. **App.** At render.com, choose **New → Blueprint** and select this GitHub repository. Render reads `render.yaml`, generates `APP_SECRET`, and asks for `DATABASE_URL`. Paste the Supabase string there. The public URL is detected automatically from Render.
3. **Keep it awake.** Free Render services sleep after 15 minutes without traffic. While asleep, webhooks and uptime monitors pause, and the first request takes about a minute. Point a free uptime pinger, such as UptimeRobot or cron-job.org, at `https://<your-app>.onrender.com/healthz` every 5 minutes. One always-on service fits within Render's 750 free hours per month.

Free-tier limits:

- **Supabase:** a 500 MB database. Retention cleanup keeps logs within plan limits. Projects pause after a week with no activity, which won't happen while the app is running.
- **Render:** 512 MB RAM and a shared CPU.

When you can pay, upgrade either service in place. No code changes are needed.

### Deploy free on Fly.io

[fly.toml](fly.toml) runs one always-on machine (shared-cpu-1x, 512MB) with SQLite on a 1GB volume. That costs about $3.84/month, inside Fly.io's $5 monthly free allowance. The allowance requires a card on the account. Without a card, Fly gives a one-time $1 credit for 7 days and stops machines after 5 minutes. If usage passes $5 in a month, that whole month is billed at normal rates, so keep exactly one machine.

```bash
# Windows PowerShell: iwr https://fly.io/install.ps1 -useb | iex
# macOS/Linux:        curl -L https://fly.io/install.sh | sh
fly auth signup                                   # then add a card in the dashboard for the $5/month allowance
fly launch --copy-config --no-deploy              # choose an app name and the region nearest your users
fly volumes create nexus_data --size 1            # same region as the app
fly secrets set APP_SECRET=$(openssl rand -hex 32) \
  PUBLIC_URL=https://<app-name>.fly.dev APP_URL=https://<app-name>.fly.dev
fly deploy
fly scale count 1                                 # make sure only one machine exists
```

Back up the database with `fly ssh sftp get /data/nexus.db`. When you outgrow one machine, set `DATABASE_URL` to a Postgres database and add replicas.

### Single server (SQLite)

Good for early customers, staging and internal installs. One container holds everything, and the data lives on a volume.

```bash
export APP_SECRET=$(openssl rand -hex 32)
export PUBLIC_URL=https://api.yourdomain.com
docker compose up -d --build
```

Put it behind a TLS-terminating proxy and set `TRUST_PROXY=1`.

### Scaled stack (Postgres + Redis, horizontally scalable)

[docker-compose.prod.yml](docker-compose.prod.yml) runs:

- **Caddy**: automatic HTTPS and load balancing. It health-checks each replica on `/readyz`.
- **`api` replicas**: stateless, `ROLE=web`.
- **`worker` replicas**: webhook delivery, uptime checks and retention, `ROLE=worker`.
- **PostgreSQL 17** and **Redis 7**.

```bash
cp .env.example .env
# set SITE_ADDRESS=api.yourdomain.com, PUBLIC_URL=https://api.yourdomain.com,
#     APP_SECRET=$(openssl rand -hex 32), POSTGRES_PASSWORD=..., plus Stripe/Resend keys
docker compose -f docker-compose.prod.yml up -d --build

# scale either tier at any time
docker compose -f docker-compose.prod.yml up -d --scale api=4 --scale worker=2
```

Point your domain's DNS at the host before the first start so Caddy can obtain a certificate. The same image also runs on Kubernetes, ECS, Fly.io or Render. Run two deployments of it, one with `ROLE=web` and one with `ROLE=worker`, against managed Postgres and Redis.

### Key settings

All settings are documented in [.env.example](.env.example).

- `APP_SECRET` is **required** in production. It signs sessions and derives the AES-256-GCM key for secrets at rest. Changing it makes stored upstream credentials and webhook secrets unreadable.
- `DATABASE_URL=postgres://...` switches from SQLite to Postgres. Migrations run automatically at startup, serialized across replicas with an advisory lock. Set `DATABASE_SSL=true` for managed databases.
- `REDIS_URL` enables cluster-wide rate limits, instant cache invalidation across replicas and immediate webhook dispatch. Without it, each instance limits and caches locally. That is correct for a single instance.
- `ROLE=all|web|worker` chooses whether a process serves HTTP, runs background workers, or both. `all` is the default.
- `ALLOW_PRIVATE_NETWORK` defaults to `false` in production. Outbound calls (gateway, webhooks, monitors) to private and metadata IP ranges are then blocked (SSRF protection).
- `BILLING_MODE=manual` applies plan changes directly. With `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_PRICE_GROWTH`/`STRIPE_PRICE_SCALE` set, upgrades go through Stripe Checkout. Point a Stripe webhook at `POST /api/stripe/webhook`.
- `RESEND_API_KEY` sends invitation and password-reset emails. Without it, emails are written to the log.

### Operations

| Endpoint | Purpose |
|---|---|
| `GET /healthz` | Liveness. The process is up |
| `GET /readyz` | Readiness. Returns 200 when the DB and Redis are reachable, and 503 while the instance is draining |
| `GET /metrics` | Prometheus metrics. Covers HTTP and gateway counters, a gateway latency histogram, webhook attempts by result, monitor checks, log-buffer health and process memory. Protect it with `METRICS_TOKEN`; Caddy also blocks it publicly |

On `SIGTERM` an instance drains:

1. `/readyz` flips to 503, so the load balancer stops routing to it.
2. It closes keep-alive connections and finishes in-flight requests and webhook attempts.
3. It flushes buffered logs and usage, then exits.

Rolling deploys therefore drop no requests.

### How it scales

- **Stateless API tier.** Sessions and keys live in the database, and every replica can serve every request.
- **Hot-path caching.** The gateway resolves API keys, services, routes and flows from an in-process cache, tagged by organization. Any successful write through the management API invalidates that organization's entries on every replica, via Redis pub/sub. A proxied request usually makes no database round trip before calling the upstream.
- **Write-behind logging and metering.**
  - Request logs, usage counters and key "last used" stamps are buffered.
  - They are written in batched multi-row statements every second, and again on shutdown.
  - If a flush fails, usage is merged back into the buffer, so billing data is never lost.
  - Quota checks add unflushed counts to persisted totals.
- **Distributed rate limiting.** A sliding-window limiter runs as one atomic Lua script in Redis, so limits hold across replicas. It falls back to the in-memory limiter if Redis is unavailable.
- **Safe parallel workers.**
  - Webhook deliveries and monitor checks are leased in batches with `FOR UPDATE SKIP LOCKED`, so any number of workers can run without sending a delivery twice.
  - A lease expires after 5 minutes, so work held by a crashed worker is picked up again.
  - Maintenance runs under a cluster-wide advisory lock.

### Verified results

These numbers were measured on one Windows laptop with Docker Desktop, with every tier on the same machine. Treat them as a floor, not a ceiling.

| Scenario | Result |
|---|---|
| Test suite (28 tests) | Passes on SQLite, and on Postgres 17 + Redis 7 |
| Single process, SQLite, 50 connections | ~1,430 proxied req/s, p99 92 ms, 0 errors. Every one of 21,500 requests was logged and metered |
| Scaled stack (Caddy + 2 API replicas), 100 connections | ~1,700 proxied req/s, p99 110 ms, 0 errors. Load split evenly across the replicas (17,104 / 17,030) |
| 500 events fanned out to 1,000 deliveries, 2 competing workers | 1,000 of 1,000 delivered, each attempted exactly once. Work split 486 / 514 |
| Rolling restart of both API replicas under load | 36,440 requests, 0 errors |

---

## Architecture

```
            consumers ──► /gw/{org}/{service}/*  ──► upstream APIs
                              │  key auth · scopes · rate limits · quotas
                              │  credential injection · retries · logging
                              ▼
 third parties ──► /in/{token} ──► events ──► dispatcher ──► customer endpoints
                                              (signed, retried, logged)
 dashboard (React) ──► /api/v1/* (session cookie or API key) ──► Postgres / SQLite
                                        Redis: rate limits · cache invalidation · worker wake-ups
 public ──► /portal/{org} · /api/public/portal/{org}/openapi.json
```

```
server/
  src/
    app.ts              Express app: data plane (/gw, /in), control plane (/api), SPA
    db.ts               async data layer: SQLite or Postgres driver, transactions, cluster locks
    migrations.ts       portable schema migrations
    middleware/auth.ts  Sessions, API keys, RBAC & scope checks, CSRF origin check
    routes/             auth, orgs/team/invites, api-keys, services, flows, gateway,
                        webhooks, sources, monitors, analytics/logs, portal, billing
    services/           gateway proxy + flow engine, webhook dispatcher, monitors, maintenance
    lib/                crypto, plans, usage metering, rate limiter (memory/Redis), cache,
                        write buffer, Prometheus metrics, SSRF guard, templates
    seed.ts, mock.ts    demo data and demo upstream APIs
  test/                 node:test unit + integration suites
web/
  src/
    pages/marketing     landing, pricing, docs, terms, privacy
    pages/auth          login, signup, password reset, invite acceptance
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
