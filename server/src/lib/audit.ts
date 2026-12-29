import type { Request } from 'express';
import { insert, json } from '../db.ts';
import { newId } from './ids.ts';

export async function audit(req: Request, action: string, target?: string | string[], metadata?: Record<string, unknown>) {
  const a = req.auth;
  if (!a) return;
  await insert('audit_logs', {
    id: newId('aud'),
    org_id: a.org.id,
    actor_type: a.type,
    actor_id: a.type === 'user' ? a.user.id : a.key.id,
    actor_label: a.type === 'user' ? a.user.email : `API key: ${a.key.name}`,
    action,
    target: target === undefined ? null : String(target),
    metadata: json.str(metadata),
    ip: req.ip ?? null,
    created_at: Date.now(),
  });
}

export async function auditSystem(orgId: string, action: string, target?: string, metadata?: Record<string, unknown>) {
  await insert('audit_logs', {
    id: newId('aud'),
    org_id: orgId,
    actor_type: 'system',
    actor_id: null,
    actor_label: 'NexusAPI',
    action,
    target: target ?? null,
    metadata: json.str(metadata),
    ip: null,
    created_at: Date.now(),
  });
}
