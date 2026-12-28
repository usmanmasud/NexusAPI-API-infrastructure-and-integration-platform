import path from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const isProd = env.NODE_ENV === 'production';
const isTest = env.NODE_ENV === 'test';
const port = Number(env.PORT ?? 4000);
const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, '');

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
  trustProxy: bool(env.TRUST_PROXY, false),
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
