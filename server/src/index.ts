import { createApp } from './app.ts';
import { config } from './config.ts';
import { logger } from './lib/logger.ts';
import { db } from './db.ts';
import { dispatcher } from './services/webhooks.ts';
import { startMonitorWorker } from './services/monitors.ts';
import { startMaintenanceWorker } from './services/maintenance.ts';

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info(`NexusAPI listening on ${config.publicUrl}`, { env: config.env, db: config.dbPath });
});

if (config.workersEnabled) {
  dispatcher.start();
  startMonitorWorker();
  startMaintenanceWorker();
  logger.info('background workers started (webhook dispatcher, monitors, maintenance)');
}

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  dispatcher.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
