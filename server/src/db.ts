import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { config } from './config.ts';

export type Row = Record<string, any>;

const MIGRATIONS: string[] = [
  /* 1: core schema */ `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    ip TEXT,
    user_agent TEXT,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_sessions_user ON sessions(user_id);

  CREATE TABLE orgs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    plan TEXT NOT NULL DEFAULT 'free',
    billing_email TEXT,
    stripe_customer_id TEXT,
    stripe_subscription_id TEXT,
    portal_enabled INTEGER NOT NULL DEFAULT 1,
    portal_title TEXT,
    portal_description TEXT,
    portal_accent TEXT NOT NULL DEFAULT '#6366f1',
    portal_support_url TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE memberships (
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, user_id)
  );
  CREATE INDEX idx_memberships_user ON memberships(user_id);

  CREATE TABLE invites (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    email TEXT NOT NULL COLLATE NOCASE,
    role TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    expires_at INTEGER NOT NULL,
    accepted_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_invites_org ON invites(org_id);

  CREATE TABLE api_keys (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    environment TEXT NOT NULL DEFAULT 'live',
    scopes TEXT NOT NULL,
    allowed_services TEXT,
    rate_limit_per_min INTEGER,
    last_used_at INTEGER,
    expires_at INTEGER,
    revoked_at INTEGER,
    created_by TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_api_keys_org ON api_keys(org_id);

  CREATE TABLE services (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    base_url TEXT NOT NULL,
    auth_type TEXT NOT NULL DEFAULT 'none',
    auth_name TEXT,
    auth_value_enc TEXT,
    timeout_ms INTEGER NOT NULL DEFAULT 15000,
    retries INTEGER NOT NULL DEFAULT 1,
    rate_limit_per_min INTEGER,
    strict_routes INTEGER NOT NULL DEFAULT 0,
    is_public INTEGER NOT NULL DEFAULT 1,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (org_id, slug)
  );

  CREATE TABLE routes (
    id TEXT PRIMARY KEY,
    service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    request_example TEXT,
    response_example TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_routes_service ON routes(service_id);

  CREATE TABLE flows (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT 'POST',
    steps TEXT NOT NULL,
    response_template TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (org_id, slug)
  );

  CREATE TABLE request_logs (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    target_id TEXT,
    target_slug TEXT,
    api_key_id TEXT,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status INTEGER NOT NULL,
    latency_ms INTEGER NOT NULL,
    upstream_latency_ms INTEGER,
    req_bytes INTEGER NOT NULL DEFAULT 0,
    res_bytes INTEGER NOT NULL DEFAULT 0,
    ip TEXT,
    user_agent TEXT,
    error TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_logs_org_time ON request_logs(org_id, created_at DESC);
  CREATE INDEX idx_logs_target ON request_logs(org_id, target_id, created_at DESC);

  CREATE TABLE event_types (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    example TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (org_id, name)
  );

  CREATE TABLE webhook_endpoints (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    secret_enc TEXT NOT NULL,
    event_types TEXT NOT NULL DEFAULT '["*"]',
    headers TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    disabled_reason TEXT,
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_endpoints_org ON webhook_endpoints(org_id);

  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    payload TEXT NOT NULL,
    idempotency_key TEXT,
    source_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_messages_org_time ON messages(org_id, created_at DESC);
  CREATE UNIQUE INDEX idx_messages_idem ON messages(org_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

  CREATE TABLE deliveries (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    endpoint_id TEXT NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER,
    last_status_code INTEGER,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    completed_at INTEGER
  );
  CREATE INDEX idx_deliveries_due ON deliveries(status, next_attempt_at);
  CREATE INDEX idx_deliveries_endpoint ON deliveries(endpoint_id, created_at DESC);
  CREATE INDEX idx_deliveries_message ON deliveries(message_id);
  CREATE INDEX idx_deliveries_org_time ON deliveries(org_id, created_at DESC);

  CREATE TABLE delivery_attempts (
    id TEXT PRIMARY KEY,
    delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
    org_id TEXT NOT NULL,
    attempt_no INTEGER NOT NULL,
    status_code INTEGER,
    response_body TEXT,
    error TEXT,
    latency_ms INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_attempts_delivery ON delivery_attempts(delivery_id);

  CREATE TABLE sources (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    event_type TEXT NOT NULL,
    verify_type TEXT NOT NULL DEFAULT 'none',
    verify_header TEXT,
    verify_secret_enc TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    received_count INTEGER NOT NULL DEFAULT 0,
    last_received_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE monitors (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    method TEXT NOT NULL DEFAULT 'GET',
    headers TEXT,
    interval_sec INTEGER NOT NULL DEFAULT 60,
    timeout_ms INTEGER NOT NULL DEFAULT 10000,
    expected_status INTEGER NOT NULL DEFAULT 200,
    status TEXT NOT NULL DEFAULT 'pending',
    paused INTEGER NOT NULL DEFAULT 0,
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    last_checked_at INTEGER,
    last_latency_ms INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE monitor_checks (
    id TEXT PRIMARY KEY,
    monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
    org_id TEXT NOT NULL,
    ok INTEGER NOT NULL,
    status_code INTEGER,
    latency_ms INTEGER,
    error TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_checks_monitor_time ON monitor_checks(monitor_id, created_at DESC);

  CREATE TABLE incidents (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
    cause TEXT,
    started_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE INDEX idx_incidents_org ON incidents(org_id, started_at DESC);

  CREATE TABLE usage_daily (
    org_id TEXT NOT NULL,
    day TEXT NOT NULL,
    metric TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (org_id, metric, day)
  );

  CREATE TABLE audit_logs (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    actor_type TEXT NOT NULL,
    actor_id TEXT,
    actor_label TEXT,
    action TEXT NOT NULL,
    target TEXT,
    metadata TEXT,
    ip TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_audit_org_time ON audit_logs(org_id, created_at DESC);
  `,
];

function open(): DatabaseSync {
  const file = config.isTest ? ':memory:' : config.dbPath;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  migrate(db);
  return db;
}

function migrate(db: DatabaseSync) {
  const current = (db.prepare('PRAGMA user_version').get() as Row).user_version as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

export const db = open();

// Route params may be typed as string | string[] by @types/express (wildcards); arrays are joined.
type Param = SQLInputValue | boolean | undefined | string[];
const norm = (params: Param[]): SQLInputValue[] =>
  params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : Array.isArray(p) ? p.join('/') : p));

const cache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
function stmt(sql: string) {
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

export function one<T = Row>(sql: string, ...params: Param[]): T | undefined {
  return stmt(sql).get(...norm(params)) as T | undefined;
}

export function all<T = Row>(sql: string, ...params: Param[]): T[] {
  return stmt(sql).all(...norm(params)) as T[];
}

export function run(sql: string, ...params: Param[]) {
  return stmt(sql).run(...norm(params));
}

/** Insert a row from an object of column -> value. */
export function insert(table: string, row: Record<string, Param>) {
  const cols = Object.keys(row);
  const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
  return run(sql, ...cols.map((c) => row[c]));
}

/** Update a row by id with only the defined fields. */
export function update(table: string, id: string, fields: Record<string, Param>, scope?: { orgId: string }) {
  const cols = Object.keys(fields).filter((k) => fields[k] !== undefined);
  if (cols.length === 0) return;
  let sql = `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`;
  const params: Param[] = [...cols.map((c) => fields[c]), id];
  if (scope) {
    sql += ' AND org_id = ?';
    params.push(scope.orgId);
  }
  return run(sql, ...params);
}

let depth = 0;
export function tx<T>(fn: () => T): T {
  if (depth > 0) return fn();
  depth++;
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    depth--;
  }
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
