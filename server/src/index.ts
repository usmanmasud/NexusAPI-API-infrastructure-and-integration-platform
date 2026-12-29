import { createApp, lifecycle } from './app.ts';
import { config } from './config.ts';
import { closeDb, dialect, initDb } from './db.ts';
import { logger } from './lib/logger.ts';
import { closeRedis, initRedis } from './lib/redis.ts';
import { startWriteBuffer, stopWriteBuffer } from './lib/writeBuffer.ts';
import { startMaintenanceWorker, stopMaintenanceWorker } from './services/maintenance.ts';
import { startMonitorWorker, stopMonitorWorker } from './services/monitors.ts';
import { dispatcher } from './services/webhooks.ts';

await initDb();
await initRedis();
startWriteBuffer();

const serveHttp = config.role !== 'worker';
const runWorkers = config.role !== 'web' && config.workersEnabled;

const app = createApp();
// In worker-only mode we still listen so /healthz, /readyz and /metrics can be probed.
const server = app.listen(config.port, () => {
  logger.info(`NexusAPI ${serveHttp ? 'listening' : 'worker probes'} on :${config.port}`, {
    env: config.env, role: config.role, db: dialect, redis: Boolean(config.redisUrl), publicUrl: config.publicUrl,
  });
});
// Keep-alive must outlive the load balancer's idle timeout (e.g. 60s on AWS ALB) to avoid 502s.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 120_000;

if (runWorkers) {
  dispatcher.start();
  startMonitorWorker();
  startMaintenanceWorker();
  logger.info('background workers started (webhook dispatcher, monitors, maintenance)');
}

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, draining`);
  lifecycle.draining = true; // /readyz now returns 503 so the load balancer stops routing here
  setTimeout(() => process.exit(1), 25_000).unref();
  dispatcher.stop();
  stopMonitorWorker();
  stopMaintenanceWorker();
  // Give the load balancer a moment to notice, then stop accepting connections.
  await new Promise((r) => setTimeout(r, config.isProd ? 5000 : 0));
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    // Keep-alive sockets from the proxy would hold close() open forever: close each as soon as it's idle
    // (responses during draining also carry "Connection: close"), and cut stragglers after 15s.
    const sweep = setInterval(() => server.closeIdleConnections(), 250);
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), 15_000).unref();
    server.once('close', () => clearInterval(sweep));
  });
  await dispatcher.idle();
  await stopWriteBuffer();
  await closeRedis();
  await closeDb();
  logger.info('shutdown complete');
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => logger.error('unhandled rejection', { err: String(err) }));
