/**
 * Database layer with two interchangeable drivers:
 *   - SQLite (node:sqlite) for development, tests and single-node installs (default)
 *   - PostgreSQL (pg) for production / horizontally scaled deployments (DATABASE_URL=postgres://...)
 *
 * All application SQL is written in the portable subset both engines accept, using `?` placeholders
 * (rewritten to $1..$n for Postgres). Transactions are bound to the async context with
 * AsyncLocalStorage, so helpers called inside tx() automatically use the transaction's connection.
 */
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import pg from 'pg';
import { config } from './config.ts';
import { MIGRATIONS } from './migrations.ts';

export type Row = Record<string, any>;
// Route params may be typed as string | string[] by @types/express (wildcards); arrays are joined.
export type Param = SQLInputValue | boolean | undefined | string[];

interface Executor {
  query(sql: string, params: unknown[]): Promise<{ rows: Row[]; changes: number }>;
}

interface Driver extends Executor {
  dialect: 'sqlite' | 'postgres';
  transaction<T>(fn: (exec: Executor) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

const norm = (params: Param[]): unknown[] =>
  params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : Array.isArray(p) ? p.join('/') : p));

// ---------- SQLite driver ----------

/** Async mutex: SQLite has a single connection, so transactions must not interleave with other queries. */
class Mutex {
  private queue: (() => void)[] = [];
  private locked = false;
  async acquire(): Promise<() => void> {
    if (this.locked) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.locked = true;
    return () => {
      const next = this.queue.shift();
      if (next) next();
      else this.locked = false;
    };
  }
  get busy() {
    return this.locked;
  }
}

function createSqlite(file: string): Driver {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  const cache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  const mutex = new Mutex();
  const txStore = new AsyncLocalStorage<true>();

  const raw = (sql: string, params: unknown[]) => {
    let stmt = cache.get(sql);
    if (!stmt) {
      stmt = db.prepare(sql);
      cache.set(sql, stmt);
    }
    const p = params as SQLInputValue[];
    if (/^\s*(SELECT|WITH|PRAGMA)/i.test(sql) || /\bRETURNING\b/i.test(sql)) {
      return { rows: stmt.all(...p) as Row[], changes: 0 };
    }
    const r = stmt.run(...p);
    return { rows: [], changes: Number(r.changes) };
  };

  return {
    dialect: 'sqlite',
    async query(sql, params) {
      // Inside our own transaction: run directly. Otherwise wait for any open transaction to finish.
      if (txStore.getStore() || !mutex.busy) return raw(sql, params);
      const release = await mutex.acquire();
      try {
        return raw(sql, params);
      } finally {
        release();
      }
    },
    async transaction(fn) {
      const release = await mutex.acquire();
      try {
        return await txStore.run(true, async () => {
          db.exec('BEGIN IMMEDIATE');
          try {
            const result = await fn({ query: async (s, p) => raw(s, p) });
            db.exec('COMMIT');
            return result;
          } catch (err) {
            db.exec('ROLLBACK');
            throw err;
          }
        });
      } finally {
        release();
      }
    },
    async exec(sql) {
      db.exec(sql);
    },
    async close() {
      db.close();
    },
  };
}

// ---------- Postgres driver ----------

// Return BIGINT / NUMERIC as JS numbers (timestamps are epoch ms, well within 2^53).
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

const placeholderCache = new Map<string, string>();
function toPg(sql: string): string {
  let out = placeholderCache.get(sql);
  if (out === undefined) {
    let i = 0;
    let inString = false;
    out = '';
    for (const ch of sql) {
      if (ch === "'") inString = !inString;
      out += ch === '?' && !inString ? `$${++i}` : ch;
    }
    placeholderCache.set(sql, out);
  }
  return out;
}

function createPostgres(url: string): Driver {
  // When SSL is configured explicitly, drop sslmode/ssl query params: pg lets them override our settings.
  let connectionString = url;
  if (config.db.ssl) {
    const u = new URL(url);
    for (const k of ['sslmode', 'ssl', 'sslrootcert', 'sslcert', 'sslkey']) u.searchParams.delete(k);
    connectionString = u.toString();
  }
  const pool = new pg.Pool({
    connectionString,
    max: config.db.poolSize,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: config.db.statementTimeoutMs,
    ssl: config.db.ssl ? { rejectUnauthorized: config.db.sslRejectUnauthorized } : undefined,
  } as pg.PoolConfig);
  pool.on('error', (err) => console.error('postgres pool error', err.message));

  const run = async (client: pg.Pool | pg.PoolClient, sql: string, params: unknown[]) => {
    const r = await client.query(toPg(sql), params);
    return { rows: r.rows as Row[], changes: r.rowCount ?? 0 };
  };

  return {
    dialect: 'postgres',
    query: (sql, params) => run(pool, sql, params),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({ query: (s, p) => run(client, s, p) });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}

// ---------- Public API ----------

const usePostgres = /^postgres(ql)?:\/\//.test(config.db.url);
const driver: Driver = usePostgres ? createPostgres(config.db.url) : createSqlite(config.isTest && !config.db.url ? ':memory:' : config.dbPath);
export const dialect = driver.dialect;

const txContext = new AsyncLocalStorage<Executor>();
const exec = (): Executor => txContext.getStore() ?? driver;

export async function one<T = Row>(sql: string, ...params: Param[]): Promise<T | undefined> {
  return (await exec().query(sql, norm(params))).rows[0] as T | undefined;
}

export async function all<T = Row>(sql: string, ...params: Param[]): Promise<T[]> {
  return (await exec().query(sql, norm(params))).rows as T[];
}

export async function run(sql: string, ...params: Param[]): Promise<{ changes: number }> {
  const r = await exec().query(sql, norm(params));
  return { changes: r.changes };
}

/** Insert a row from an object of column -> value. */
export function insert(table: string, row: Record<string, Param>) {
  const cols = Object.keys(row);
  return run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => row[c]));
}

/** Multi-row insert, chunked to stay under parameter limits. All rows must share the same columns. */
export async function insertMany(table: string, rows: Record<string, Param>[], chunk = 200) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  for (let i = 0; i < rows.length; i += chunk) {
    const slice = rows.slice(i, i + chunk);
    const tuple = `(${cols.map(() => '?').join(', ')})`;
    await run(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES ${slice.map(() => tuple).join(', ')}`,
      ...slice.flatMap((r) => cols.map((c) => r[c])),
    );
  }
}

/** Run fn in a transaction. Nested calls reuse the outer transaction. */
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  if (txContext.getStore()) return fn();
  return driver.transaction((executor) => txContext.run(executor, fn));
}

/** Run fn only if this instance obtains the named cluster-wide lock (Postgres advisory lock); always runs on SQLite. */
export async function withClusterLock<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
  if (dialect === 'sqlite') return fn();
  return tx(async () => {
    const row = await one<{ locked: boolean }>('SELECT pg_try_advisory_xact_lock(hashtext(?)) AS locked', name);
    return row?.locked ? fn() : null;
  });
}

/** `FOR UPDATE SKIP LOCKED` on Postgres; empty on SQLite (single writer). */
export const skipLocked = dialect === 'postgres' ? 'FOR UPDATE SKIP LOCKED' : '';

let initialized: Promise<void> | null = null;

/** Apply pending migrations. Safe to call concurrently from several instances. */
export function initDb(): Promise<void> {
  initialized ??= (async () => {
    if (dialect === 'postgres') {
      await driver.transaction(async (ex) => {
        await ex.query('SELECT pg_advisory_xact_lock(727274)', []); // serialize migrations across replicas
        await migrate(ex);
      });
    } else {
      await migrate(driver);
    }
  })();
  return initialized;
}

async function migrate(ex: Executor) {
  await ex.query('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at BIGINT NOT NULL)', []);
  let applied = new Set((await ex.query('SELECT version FROM schema_migrations', [])).rows.map((r) => Number(r.version)));
  if (dialect === 'sqlite' && applied.size === 0) {
    // Databases created before schema_migrations existed tracked their version in PRAGMA user_version.
    const legacy = Number((await ex.query('PRAGMA user_version', [])).rows[0]?.user_version ?? 0);
    for (let v = 1; v <= legacy; v++) await ex.query('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [v, Date.now()]);
    applied = new Set(Array.from({ length: legacy }, (_, i) => i + 1));
  }
  for (const [i, sql] of MIGRATIONS.entries()) {
    const version = i + 1;
    if (applied.has(version)) continue;
    const apply = async (e: Executor) => {
      for (const statement of sql.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) await e.query(statement, []);
      await e.query('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [version, Date.now()]);
    };
    if (dialect === 'sqlite') await driver.transaction(apply);
    else await apply(ex); // already inside the migration transaction
  }
}

export async function ping(): Promise<boolean> {
  try {
    await driver.query('SELECT 1 AS ok', []);
    return true;
  } catch {
    return false;
  }
}

export async function closeDb() {
  await driver.close();
}

/** Test helper: remove all data (keeps schema). */
export async function truncateAll() {
  const tables = [
    'delivery_attempts', 'deliveries', 'messages', 'webhook_endpoints', 'event_types', 'sources', 'monitor_checks',
    'incidents', 'monitors', 'request_logs', 'routes', 'flows', 'services', 'api_keys', 'invites', 'password_resets',
    'memberships', 'sessions', 'audit_logs', 'usage_daily', 'orgs', 'users',
  ];
  for (const t of tables) await run(`DELETE FROM ${t}`);
}

export const json = {
  parse<T>(value: string | null | undefined, fallback: T): T {
    if (value == null || value === '') return fallback;
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  },
  str(value: unknown): string | null {
    return value === undefined || value === null ? null : JSON.stringify(value);
  },
};
