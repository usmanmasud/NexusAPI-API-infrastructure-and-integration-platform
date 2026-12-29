import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.ts';
import { all, insert, json, one, run } from '../db.ts';
import { sha256 } from '../lib/crypto.ts';
import { forbidden, unauthorized } from '../lib/errors.ts';
import { newId, randomString } from '../lib/ids.ts';
import { cache } from '../lib/cache.ts';
import { touchKey } from '../lib/writeBuffer.ts';

export type Role = 'owner' | 'admin' | 'developer' | 'viewer';
export type Permission = 'read' | 'write' | 'admin' | 'billing' | 'owner' | 'events' | 'gateway';
export type Scope = 'read' | 'write' | 'admin' | 'events' | 'gateway';

export interface OrgRow {
  id: string;
  name: string;
  slug: string;
  plan: string;
  [k: string]: any;
}
export interface UserRow {
  id: string;
  email: string;
  name: string;
  created_at: number;
}
export interface KeyRow {
  id: string;
  org_id: string;
  name: string;
  scopes: string;
  allowed_services: string | null;
  rate_limit_per_min: number | null;
  environment: string;
}

export type AuthContext =
  | { type: 'user'; user: UserRow; org: OrgRow; role: Role; sessionId: string }
  | { type: 'key'; key: KeyRow; org: OrgRow; scopes: Scope[] };

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      user?: UserRow;
      sessionId?: string;
      requestId: string;
    }
  }
}

export const SESSION_COOKIE = 'nx_session';
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

const ROLE_RANK: Record<Role, number> = { viewer: 1, developer: 2, admin: 3, owner: 4 };
const PERM_MIN_ROLE: Record<Permission, Role> = {
  read: 'viewer',
  write: 'developer',
  events: 'developer',
  gateway: 'developer',
  admin: 'admin',
  billing: 'admin',
  owner: 'owner',
};

export function roleAtLeast(role: Role, min: Role) {
  return ROLE_RANK[role] >= ROLE_RANK[min];
}

function keyAllows(scopes: Scope[], perm: Permission): boolean {
  if (perm === 'owner' || perm === 'billing') return false;
  if (scopes.includes('admin')) return perm !== 'gateway' || scopes.includes('gateway');
  if (perm === 'read') return scopes.some((s) => s === 'read' || s === 'write');
  if (perm === 'events') return scopes.includes('events') || scopes.includes('write');
  return scopes.includes(perm as Scope);
}

export function can(auth: AuthContext, perm: Permission): boolean {
  if (auth.type === 'user') return roleAtLeast(auth.role, PERM_MIN_ROLE[perm]);
  return keyAllows(auth.scopes, perm);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export async function createSession(res: Response, req: Request, userId: string) {
  const token = randomString(48);
  const now = Date.now();
  await insert('sessions', {
    id: newId('ses'),
    user_id: userId,
    token_hash: sha256(token),
    ip: req.ip ?? null,
    user_agent: (req.headers['user-agent'] ?? '').slice(0, 300),
    expires_at: now + SESSION_TTL_MS,
    created_at: now,
  });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
}

export async function destroySession(req: Request, res: Response) {
  if (req.sessionId) await run('DELETE FROM sessions WHERE id = ?', req.sessionId);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

type FullKey = KeyRow & { expires_at: number | null; revoked_at: number | null };

/**
 * Look up an API key from a raw secret. Returns null for unknown, revoked or expired keys.
 * Hot path: results are cached (tagged by org, so any change to the org's keys invalidates them).
 */
export async function findApiKey(secret: string): Promise<(KeyRow & { org: OrgRow }) | null> {
  const hash = sha256(secret);
  const found = await cache.wrap<(FullKey & { org: OrgRow }) | null>(
    `key:${hash}`,
    (v) => (v ? [`org:${v.org_id}`] : []),
    async () => {
      const key = await one<FullKey>('SELECT * FROM api_keys WHERE key_hash = ?', hash);
      if (!key) return null;
      const org = await one<OrgRow>('SELECT * FROM orgs WHERE id = ?', key.org_id);
      return org ? { ...key, org } : null;
    },
  );
  if (!found || found.revoked_at || (found.expires_at && found.expires_at < Date.now())) return null;
  touchKey(found.id);
  return found;
}

export function extractApiKey(req: Request): string | null {
  const header = req.headers['x-api-key'];
  if (typeof header === 'string' && header.startsWith('nx_')) return header;
  const authz = req.headers.authorization;
  if (authz?.startsWith('Bearer nx_')) return authz.slice(7).trim();
  return null;
}

async function sessionUser(req: Request): Promise<{ user: UserRow; sessionId: string } | null> {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  const row = await one<UserRow & { session_id: string; expires_at: number }>(
    `SELECT u.id, u.email, u.name, u.created_at, s.id AS session_id, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    sha256(token),
  );
  if (!row || row.expires_at < Date.now()) return null;
  const { session_id, expires_at: _e, ...user } = row;
  return { user, sessionId: session_id };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const allowedOrigins = new Set([config.appUrl, config.publicUrl]);

/** Resolve the caller (API key or session cookie) and the active organization. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const secret = extractApiKey(req);
  if (secret) {
    const key = await findApiKey(secret);
    if (!key) return next(unauthorized('Invalid, expired or revoked API key'));
    const { org, ...k } = key;
    req.auth = { type: 'key', key: k, org, scopes: json.parse<Scope[]>(k.scopes, []) };
    return next();
  }

  const session = await sessionUser(req);
  if (!session) return next();
  // CSRF defence-in-depth for cookie-authenticated mutations (in addition to SameSite=Lax).
  if (!SAFE_METHODS.has(req.method)) {
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.has(origin)) return next(forbidden('Cross-origin request rejected'));
  }
  req.user = session.user;
  req.sessionId = session.sessionId;

  const memberships = await all<OrgRow & { role: Role }>(
    `SELECT o.*, m.role FROM memberships m JOIN orgs o ON o.id = m.org_id
      WHERE m.user_id = ? ORDER BY m.created_at`,
    session.user.id,
  );
  const wanted = req.headers['x-org-id'];
  const active = memberships.find((m) => m.id === wanted) ?? memberships[0];
  if (active) {
    const { role, ...org } = active;
    req.auth = { type: 'user', user: session.user, org, role, sessionId: session.sessionId };
  }
  next();
}

export function requireUser(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(unauthorized());
  next();
}

export function requireAuth(perm: Permission = 'read') {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) return next(req.user ? forbidden('No organization selected') : unauthorized());
    if (!can(req.auth, perm)) return next(forbidden());
    next();
  };
}

export const orgId = (req: Request) => req.auth!.org.id;
