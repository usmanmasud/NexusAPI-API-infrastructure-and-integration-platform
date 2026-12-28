import { randomBytes } from 'node:crypto';
import { config } from '../config.ts';
import { all, insert, json, one, run, tx, type Row } from '../db.ts';
import { decrypt, hmacSha256, safeEqual } from '../lib/crypto.ts';
import { paymentRequired } from '../lib/errors.ts';
import { send, OutboundError } from '../lib/http.ts';
import { newId } from '../lib/ids.ts';
import { logger } from '../lib/logger.ts';
import { getPlan } from '../lib/plans.ts';
import { incrementUsage, periodUsage } from '../lib/usage.ts';
import { auditSystem } from '../lib/audit.ts';

/** Endpoints are auto-disabled after this many consecutive failed attempts. */
export const DISABLE_AFTER_FAILURES = 50;
const DELIVERY_TIMEOUT_MS = 15_000;

// ---------- Signing (Standard Webhooks compatible) ----------

export function generateSecret(): string {
  return `whsec_${randomBytes(24).toString('base64')}`;
}

function secretBytes(secret: string): Buffer {
  return Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
}

export function sign(secret: string, msgId: string, timestamp: number, body: string): string {
  return `v1,${hmacSha256(secretBytes(secret), `${msgId}.${timestamp}.${body}`, 'base64')}`;
}

/** Verify a signed webhook (what your customers run on their side). */
export function verify(
  secret: string,
  headers: { id: string; timestamp: string; signature: string },
  body: string,
  toleranceSec = 300,
): boolean {
  const ts = Number(headers.timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > toleranceSec) return false;
  const expected = sign(secret, headers.id, ts, body);
  return headers.signature.split(' ').some((sig) => safeEqual(sig, expected));
}

// ---------- Publishing ----------

export function matchesEvent(filters: string[], type: string): boolean {
  return filters.some((f) => f === '*' || f === type || (f.endsWith('.*') && type.startsWith(f.slice(0, -1))));
}

export interface PublishInput {
  eventType: string;
  payload: unknown;
  idempotencyKey?: string | null;
  sourceId?: string | null;
  endpointId?: string; // restrict fan-out to a single endpoint (test sends)
  system?: boolean; // system events skip quota checks
}

export interface PublishResult {
  message: Row;
  deliveries: number;
  duplicate: boolean;
}

export function publishEvent(orgId: string, input: PublishInput): PublishResult {
  if (input.idempotencyKey) {
    const existing = one('SELECT * FROM messages WHERE org_id = ? AND idempotency_key = ?', orgId, input.idempotencyKey);
    if (existing) {
      const count = one<{ n: number }>('SELECT COUNT(*) AS n FROM deliveries WHERE message_id = ?', existing.id)!.n;
      return { message: existing, deliveries: count, duplicate: true };
    }
  }

  if (!input.system) {
    const org = one<{ plan: string }>('SELECT plan FROM orgs WHERE id = ?', orgId)!;
    const plan = getPlan(org.plan);
    if (!plan.overage.webhookMessages && periodUsage(orgId, 'webhook_messages') >= plan.included.webhookMessages) {
      throw paymentRequired(`Monthly webhook message quota of ${plan.included.webhookMessages.toLocaleString()} reached. Upgrade your plan to continue.`);
    }
  }

  const now = Date.now();
  const result = tx(() => {
    const message = {
      id: newId('msg'),
      org_id: orgId,
      event_type: input.eventType,
      payload: JSON.stringify(input.payload ?? {}),
      idempotency_key: input.idempotencyKey ?? null,
      source_id: input.sourceId ?? null,
      created_at: now,
    };
    insert('messages', message);
    const endpoints = input.endpointId
      ? all('SELECT id, event_types FROM webhook_endpoints WHERE id = ? AND org_id = ?', input.endpointId, orgId)
      : all('SELECT id, event_types FROM webhook_endpoints WHERE org_id = ? AND enabled = 1', orgId);
    let deliveries = 0;
    for (const ep of endpoints) {
      if (!input.endpointId && !matchesEvent(json.parse<string[]>(ep.event_types, ['*']), input.eventType)) continue;
      insert('deliveries', {
        id: newId('dlv'),
        org_id: orgId,
        message_id: message.id,
        endpoint_id: ep.id,
        status: 'pending',
        attempts: 0,
        next_attempt_at: now,
        created_at: now,
        updated_at: now,
      });
      deliveries++;
    }
    return { message, deliveries };
  });

  if (!input.system) incrementUsage(orgId, 'webhook_messages');
  dispatcher.kick();
  return { ...result, duplicate: false };
}

export function emitSystemEvent(orgId: string, eventType: string, payload: unknown) {
  try {
    publishEvent(orgId, { eventType, payload, system: true });
  } catch (err) {
    logger.warn('failed to emit system event', { orgId, eventType, err: String(err) });
  }
}

export function retryDelivery(orgId: string, deliveryId: string): boolean {
  const res = run(
    `UPDATE deliveries SET status = 'pending', next_attempt_at = ?, updated_at = ?, completed_at = NULL
      WHERE id = ? AND org_id = ? AND status IN ('failed', 'success')`,
    Date.now(), Date.now(), deliveryId, orgId,
  );
  dispatcher.kick();
  return Number(res.changes) > 0;
}

// ---------- Delivery ----------

export function buildEnvelope(msg: { id: string; event_type: string; payload: string; created_at: number }): string {
  return JSON.stringify({
    id: msg.id,
    type: msg.event_type,
    created_at: new Date(msg.created_at).toISOString(),
    data: json.parse(msg.payload, {}),
  });
}

interface DueRow {
  id: string;
  org_id: string;
  attempts: number;
  next_attempt_at: number;
  endpoint_id: string;
  url: string;
  secret_enc: string;
  headers: string | null;
  endpoint_enabled: number;
  consecutive_failures: number;
  message_id: string;
  event_type: string;
  payload: string;
  message_created_at: number;
}

async function attempt(row: DueRow) {
  const now = Date.now();
  if (!row.endpoint_enabled) {
    run(
      `UPDATE deliveries SET status = 'failed', last_error = 'Endpoint disabled', updated_at = ?, completed_at = ? WHERE id = ?`,
      now, now, row.id,
    );
    return;
  }

  const body = buildEnvelope({ id: row.message_id, event_type: row.event_type, payload: row.payload, created_at: row.message_created_at });
  const ts = Math.floor(now / 1000);
  const secret = decrypt(row.secret_enc);
  const headers: Record<string, string> = {
    ...json.parse<Record<string, string>>(row.headers, {}),
    'content-type': 'application/json',
    'user-agent': 'NexusAPI-Webhooks/1.0',
    'webhook-id': row.message_id,
    'webhook-timestamp': String(ts),
    'webhook-signature': sign(secret, row.message_id, ts, body),
    'x-nexus-event': row.event_type,
    'x-nexus-delivery': row.id,
  };

  let statusCode: number | null = null;
  let responseBody: string | null = null;
  let error: string | null = null;
  let latency = 0;
  try {
    const res = await send({ url: row.url, method: 'POST', headers, body, timeoutMs: DELIVERY_TIMEOUT_MS });
    statusCode = res.status;
    latency = res.latencyMs;
    responseBody = res.body.subarray(0, config.limits.storedResponseBytes).toString('utf8');
    if (res.status < 200 || res.status >= 300) error = `Endpoint responded with HTTP ${res.status}`;
  } catch (err) {
    error = (err as Error).message;
    latency = err instanceof OutboundError ? err.latencyMs : 0;
  }

  const attemptNo = row.attempts + 1;
  const ok = error === null;
  const finished = Date.now();
  const schedule = config.webhookRetrySchedule;
  const exhausted = attemptNo > schedule.length;

  tx(() => {
    insert('delivery_attempts', {
      id: newId('att'),
      delivery_id: row.id,
      org_id: row.org_id,
      attempt_no: attemptNo,
      status_code: statusCode,
      response_body: responseBody,
      error,
      latency_ms: latency,
      created_at: finished,
    });
    if (ok) {
      run(
        `UPDATE deliveries SET status = 'success', attempts = ?, last_status_code = ?, last_error = NULL,
           next_attempt_at = NULL, updated_at = ?, completed_at = ? WHERE id = ?`,
        attemptNo, statusCode, finished, finished, row.id,
      );
      run('UPDATE webhook_endpoints SET consecutive_failures = 0 WHERE id = ?', row.endpoint_id);
    } else {
      run(
        `UPDATE deliveries SET status = ?, attempts = ?, last_status_code = ?, last_error = ?,
           next_attempt_at = ?, updated_at = ?, completed_at = ? WHERE id = ?`,
        exhausted ? 'failed' : 'retrying',
        attemptNo,
        statusCode,
        error,
        exhausted ? null : finished + schedule[attemptNo - 1] * 1000,
        finished,
        exhausted ? finished : null,
        row.id,
      );
      run('UPDATE webhook_endpoints SET consecutive_failures = consecutive_failures + 1 WHERE id = ?', row.endpoint_id);
    }
  });
  incrementUsage(row.org_id, 'webhook_deliveries');

  if (!ok && row.consecutive_failures + 1 >= DISABLE_AFTER_FAILURES) {
    const res = run(
      `UPDATE webhook_endpoints SET enabled = 0, disabled_reason = ?, updated_at = ? WHERE id = ? AND enabled = 1`,
      `Automatically disabled after ${DISABLE_AFTER_FAILURES} consecutive failed attempts`,
      finished,
      row.endpoint_id,
    );
    if (Number(res.changes) > 0) {
      auditSystem(row.org_id, 'webhook_endpoint.auto_disabled', row.endpoint_id, { url: row.url });
      emitSystemEvent(row.org_id, 'nexus.endpoint.disabled', { endpoint_id: row.endpoint_id, url: row.url });
    }
  }
}

class Dispatcher {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private pendingKick = false;
  private inflight = new Set<Promise<void>>();

  start(intervalMs = 1000) {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  kick() {
    if (!this.timer) return;
    if (this.running) {
      this.pendingKick = true;
      return;
    }
    setImmediate(() => void this.tick());
  }

  /** Process all due deliveries once. Exposed for tests and manual draining. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let processed = 0;
    try {
      do {
        this.pendingKick = false;
        const now = Date.now();
        const due = all<DueRow>(
          `SELECT d.id, d.org_id, d.attempts, d.next_attempt_at, d.endpoint_id,
                  e.url, e.secret_enc, e.headers, e.enabled AS endpoint_enabled, e.consecutive_failures,
                  m.id AS message_id, m.event_type, m.payload, m.created_at AS message_created_at
             FROM deliveries d
             JOIN webhook_endpoints e ON e.id = d.endpoint_id
             JOIN messages m ON m.id = d.message_id
            WHERE d.status IN ('pending', 'retrying') AND d.next_attempt_at <= ?
            ORDER BY d.next_attempt_at LIMIT 50`,
          now,
        );
        const batch: Promise<void>[] = [];
        for (const row of due) {
          // Claim with an optimistic lock so concurrent workers never double-send.
          const claim = run(
            'UPDATE deliveries SET next_attempt_at = ? WHERE id = ? AND next_attempt_at = ?',
            now + 5 * 60_000, row.id, row.next_attempt_at,
          );
          if (Number(claim.changes) !== 1) continue;
          const p = attempt(row).catch((err) => logger.error('delivery attempt crashed', { id: row.id, err: String(err) }));
          this.inflight.add(p);
          p.finally(() => this.inflight.delete(p));
          batch.push(p);
        }
        await Promise.all(batch);
        processed += batch.length;
        if (due.length === 50) this.pendingKick = true;
      } while (this.pendingKick);
    } finally {
      this.running = false;
    }
    return processed;
  }
}

export const dispatcher = new Dispatcher();
