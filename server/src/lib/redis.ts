import { createClient, type RedisClientType } from 'redis';
import { config } from '../config.ts';
import { logger } from './logger.ts';

let client: RedisClientType | null = null;
let subscriber: RedisClientType | null = null;
const handlers = new Map<string, ((msg: string) => void)[]>();

/** Connect to Redis if REDIS_URL is set. The platform runs without Redis (single instance) when it is not. */
export async function initRedis() {
  if (!config.redisUrl || client) return;
  client = createClient({ url: config.redisUrl, socket: { reconnectStrategy: (n) => Math.min(n * 200, 5000) } });
  client.on('error', (err) => logger.warn('redis error', { err: err.message }));
  await client.connect();
  subscriber = client.duplicate();
  subscriber.on('error', (err) => logger.warn('redis subscriber error', { err: err.message }));
  await subscriber.connect();
  for (const [channel, list] of handlers) {
    await subscriber.subscribe(channel, (msg) => list.forEach((h) => h(msg)));
  }
  logger.info('connected to redis');
}

export const redis = () => (client?.isReady ? client : null);

export async function publish(channel: string, message: string) {
  const c = redis();
  if (!c) return;
  try {
    await c.publish(channel, message);
  } catch (err) {
    logger.warn('redis publish failed', { channel, err: String(err) });
  }
}

/** Register a pub/sub handler. Safe to call before initRedis(). */
export async function subscribe(channel: string, handler: (msg: string) => void) {
  const list = handlers.get(channel) ?? [];
  list.push(handler);
  handlers.set(channel, list);
  if (subscriber?.isReady && list.length === 1) {
    await subscriber.subscribe(channel, (msg) => (handlers.get(channel) ?? []).forEach((h) => h(msg)));
  }
}

export async function pingRedis(): Promise<boolean | null> {
  if (!config.redisUrl) return null;
  try {
    return (await client?.ping()) === 'PONG';
  } catch {
    return false;
  }
}

export async function closeRedis() {
  await Promise.allSettled([subscriber?.quit(), client?.quit()]);
  client = subscriber = null;
}
