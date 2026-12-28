import { Router } from 'express';
import { z } from 'zod';
import { all, insert, one, run, tx } from '../db.ts';
import { hashPassword, verifyPassword } from '../lib/crypto.ts';
import { badRequest, conflict, tooMany, unauthorized } from '../lib/errors.ts';
import { newId, randomString, slugify } from '../lib/ids.ts';
import { limiter } from '../lib/ratelimit.ts';
import { createSession, destroySession, requireUser } from '../middleware/auth.ts';

export const router = Router();

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(8, 'Password must be at least 8 characters').max(200);

export function uniqueOrgSlug(name: string): string {
  const base = slugify(name);
  let slug = base;
  while (one('SELECT 1 FROM orgs WHERE slug = ?', slug) || RESERVED_SLUGS.has(slug)) {
    slug = `${base}-${randomString(4).toLowerCase()}`;
  }
  return slug;
}
const RESERVED_SLUGS = new Set(['api', 'app', 'www', 'admin', 'docs', 'portal', 'status', 'nexus', 'flows']);

export function createOrg(name: string, ownerId: string, billingEmail: string) {
  const org = {
    id: newId('org'),
    name,
    slug: uniqueOrgSlug(name),
    plan: 'free',
    billing_email: billingEmail,
    portal_title: `${name} Developers`,
    portal_description: `Build on the ${name} platform. Explore our APIs, authenticate with an API key, and subscribe to real-time webhooks.`,
    created_at: Date.now(),
  };
  tx(() => {
    insert('orgs', org);
    insert('memberships', { org_id: org.id, user_id: ownerId, role: 'owner', created_at: Date.now() });
  });
  return org;
}

function rateLimitAuth(ip: string | undefined) {
  if (!limiter.hit(`auth:${ip}`, 20).allowed) throw tooMany('Too many attempts. Please wait a minute and try again.');
}

export function userOrgs(userId: string) {
  return all(
    `SELECT o.id, o.name, o.slug, o.plan, m.role FROM memberships m JOIN orgs o ON o.id = m.org_id
      WHERE m.user_id = ? ORDER BY m.created_at`,
    userId,
  );
}

const publicUser = (u: { id: string; email: string; name: string; created_at: number }) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  createdAt: u.created_at,
});

router.post('/signup', (req, res) => {
  rateLimitAuth(req.ip);
  const body = z
    .object({ name: z.string().trim().min(1).max(100), email, password, company: z.string().trim().min(1).max(100) })
    .parse(req.body);
  if (one('SELECT 1 FROM users WHERE email = ?', body.email)) throw conflict('An account with this email already exists');
  const user = { id: newId('usr'), email: body.email, name: body.name, password_hash: hashPassword(body.password), created_at: Date.now() };
  insert('users', user);
  const org = createOrg(body.company, user.id, body.email);
  createSession(res, req, user.id);
  res.status(201).json({ user: publicUser(user), orgs: userOrgs(user.id), currentOrgId: org.id });
});

router.post('/login', (req, res) => {
  rateLimitAuth(req.ip);
  const body = z.object({ email, password: z.string().min(1) }).parse(req.body);
  const user = one('SELECT * FROM users WHERE email = ?', body.email);
  if (!user || !verifyPassword(body.password, user.password_hash)) throw unauthorized('Invalid email or password');
  createSession(res, req, user.id);
  res.json({ user: publicUser(user as any), orgs: userOrgs(user.id) });
});

router.post('/logout', (req, res) => {
  destroySession(req, res);
  res.status(204).end();
});

router.get('/me', requireUser, (req, res) => {
  res.json({ user: publicUser(req.user!), orgs: userOrgs(req.user!.id) });
});

router.patch('/me', requireUser, (req, res) => {
  const body = z.object({ name: z.string().trim().min(1).max(100) }).parse(req.body);
  run('UPDATE users SET name = ? WHERE id = ?', body.name, req.user!.id);
  res.json({ user: publicUser({ ...req.user!, name: body.name }) });
});

router.post('/password', requireUser, (req, res) => {
  const body = z.object({ currentPassword: z.string().min(1), newPassword: password }).parse(req.body);
  const row = one('SELECT password_hash FROM users WHERE id = ?', req.user!.id)!;
  if (!verifyPassword(body.currentPassword, row.password_hash)) throw badRequest('Current password is incorrect');
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(body.newPassword), req.user!.id);
  run('DELETE FROM sessions WHERE user_id = ? AND id != ?', req.user!.id, req.sessionId!);
  res.json({ ok: true });
});
