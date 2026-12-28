import { config } from '../config.ts';

type Level = 'debug' | 'info' | 'warn' | 'error';
const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const min: Level = config.isTest ? 'error' : config.isProd ? 'info' : 'debug';

function log(level: Level, msg: string, meta?: Record<string, unknown>) {
  if (order[level] < order[min]) return;
  if (config.isProd) {
    process.stdout.write(JSON.stringify({ level, time: new Date().toISOString(), msg, ...meta }) + '\n');
  } else {
    const color = { debug: 90, info: 36, warn: 33, error: 31 }[level];
    const extra = meta && Object.keys(meta).length ? ' ' + JSON.stringify(meta) : '';
    process.stdout.write(`\x1b[${color}m${level.padEnd(5)}\x1b[0m ${msg}${extra}\n`);
  }
}

export const logger = {
  debug: (msg: string, meta?: Record<string, unknown>) => log('debug', msg, meta),
  info: (msg: string, meta?: Record<string, unknown>) => log('info', msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => log('warn', msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => log('error', msg, meta),
};
