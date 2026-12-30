import path from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const isProd = env.NODE_ENV === 'production';
const isTest = env.NODE_ENV === 'test';
const port = Number(env.PORT ?? 4000);
// Hosting platforms often provide the public address themselves (Render: RENDER_EXTERNAL_URL, Fly: FLY_APP_NAME).
const platformUrl = env.RENDER_EXTERNAL_URL ?? (env.FLY_APP_NAME ? `https://${env.FLY_APP_NAME}.fly.dev` : undefined);
const publicUrl = (env.PUBLIC_URL || platformUrl || `http://localhost:${port}`).replace(/\/$/, '');

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function resolveSecret(): string {
  if (env.APP_SECRET && env.APP_SECRET.length >= 32) return env.APP_SECRET;
  if (isProd) {
    throw new Error('APP_SECRET must be set to a random string of at least 32 characters in production');
  }
  return 'dev-insecure-secret-do-not-use-in-production-0000';
}

export const config = {
  env: env.NODE_ENV ?? 'development',
  isProd,
  isTest,
  root,
  port,
  publicUrl,
  appUrl: (env.APP_URL ?? (isProd ? publicUrl : 'http://localhost:5173')).replace(/\/$/, ''),
  dbPath: env.DATABASE_PATH
    ? path.resolve(root, env.DATABASE_PATH)
    : path.join(root, 'data', 'nexus.db'),
  secret: resolveSecret(),
  db: {
    /** postgres://user:pass@host:5432/db enables the Postgres driver; empty uses SQLite at dbPath. */
    url: env.DATABASE_URL ?? '',
    poolSize: Number(env.DATABASE_POOL_SIZE ?? 20),
    statementTimeoutMs: Number(env.DATABASE_STATEMENT_TIMEOUT_MS ?? 15_000),
    ssl: bool(env.DATABASE_SSL, false),
    sslRejectUnauthorized: bool(env.DATABASE_SSL_REJECT_UNAUTHORIZED, true),
  },
  /** redis://host:6379 enables distributed rate limiting, cache invalidation and instant worker wake-ups. */
  redisUrl: env.REDIS_URL ?? '',
  /** all = HTTP + background workers (default); web = HTTP only; worker = background workers only. */
  role: (['web', 'worker', 'all'].includes(env.ROLE ?? '') ? env.ROLE : 'all') as 'web' | 'worker' | 'all',
  /** Optional bearer token required to scrape /metrics. */
  metricsToken: env.METRICS_TOKEN ?? '',
  /** TTL for hot-path caches (API keys, services, routes, flows). Mutations invalidate immediately. */
  cacheTtlMs: Number(env.CACHE_TTL_MS ?? 30_000),
  /** Flush interval for buffered request logs and usage counters. */
  flushIntervalMs: Number(env.FLUSH_INTERVAL_MS ?? 1000),
  trustProxy: env.TRUST_PROXY && /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : bool(env.TRUST_PROXY, false),
  allowPrivateNetwork: bool(env.ALLOW_PRIVATE_NETWORK, !isProd),
  enableMocks: bool(env.ENABLE_MOCKS, !isProd),
  workersEnabled: !bool(env.DISABLE_WORKERS, false),
  webhookRetrySchedule: (env.WEBHOOK_RETRY_SCHEDULE ?? '5,30,120,600,1800,3600,7200,14400')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0),
  billingMode: (env.BILLING_MODE ?? (isProd ? 'stripe' : 'manual')) as 'manual' | 'stripe',
  stripe: {
    secretKey: env.STRIPE_SECRET_KEY ?? '',
    webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? '',
    prices: {
      growth: env.STRIPE_PRICE_GROWTH ?? '',
      scale: env.STRIPE_PRICE_SCALE ?? '',
    } as Record<string, string>,
  },
  email: {
    resendApiKey: env.RESEND_API_KEY ?? '',
    from: env.EMAIL_FROM ?? 'NexusAPI <no-reply@example.com>',
  },
  limits: {
    gatewayBodyBytes: 10 * 1024 * 1024,
    storedResponseBytes: 4 * 1024,
  },
};

export type Config = typeof config;
