import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.ts';
import { all, insert, one, run, tx } from '../db.ts';
import { hashPassword, sha256, verifyPassword } from '../lib/crypto.ts';
import { badRequest, conflict, tooMany, unauthorized } from '../lib/errors.ts';
import { newId, randomString, slugify } from '../lib/ids.ts';
import { logger } from '../lib/logger.ts';
import { sendEmail } from '../lib/mailer.ts';
import { limiter } from '../lib/ratelimit.ts';
import { createSession, destroySession, requireUser } from '../middleware/auth.ts';

export const router = Router();

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(8, 'Password must be at least 8 characters').max(200);
const RESET_TTL_MS = 60 * 60 * 1000;

const RESERVED_SLUGS = new Set(['api', 'app', 'www', 'admin', 'docs', 'portal', 'status', 'nexus', 'flows']);

export async function uniqueOrgSlug(name: string): Promise<string> {
  const base = slugify(name);
  let slug = base;
  while (RESERVED_SLUGS.has(slug) || (await one('SELECT 1 AS x FROM orgs WHERE slug = ?', slug))) {
    slug = `${base}-${randomString(4).toLowerCase()}`;
  }
  return slug;
}

export async function createOrg(name: string, ownerId: string, billingEmail: string) {
  const org = {
    id: newId('org'),
    name,
    slug: await uniqueOrgSlug(name),
    plan: 'free',
    billing_email: billingEmail,
    portal_title: `${name} Developers`,
    portal_description: `Build on the ${name} platform. Explore our APIs, authenticate with an API key, and subscribe to real-time webhooks.`,
    created_at: Date.now(),
  };
  await tx(async () => {
    await insert('orgs', org);
    await insert('memberships', { org_id: org.id, user_id: ownerId, role: 'owner', created_at: Date.now() });
  });
  return org;
}

async function rateLimitAuth(key: string | undefined, limit = 20) {
  if (config.isTest) return; // the suite signs up many users from one IP
  if (!(await limiter.hit(`auth:${key}`, limit)).allowed) throw tooMany('Too many attempts. Please wait a minute and try again.');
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

router.post('/signup', async (req, res) => {
  await rateLimitAuth(req.ip);
  const body = z
    .object({ name: z.string().trim().min(1).max(100), email, password, company: z.string().trim().min(1).max(100) })
    .parse(req.body);
  if (await one('SELECT 1 AS x FROM users WHERE email = ?', body.email)) throw conflict('An account with this email already exists');
  const user = { id: newId('usr'), email: body.email, name: body.name, password_hash: hashPassword(body.password), created_at: Date.now() };
  try {
    await insert('users', user);
  } catch {
    throw conflict('An account with this email already exists'); // lost a race on the unique index
  }
  const org = await createOrg(body.company, user.id, body.email);
  await createSession(res, req, user.id);
  res.status(201).json({ user: publicUser(user), orgs: await userOrgs(user.id), currentOrgId: org.id });
});

router.post('/login', async (req, res) => {
  await rateLimitAuth(req.ip);
  const body = z.object({ email, password: z.string().min(1) }).parse(req.body);
  await rateLimitAuth(`email:${body.email}`, 10);
  const user = await one('SELECT * FROM users WHERE email = ?', body.email);
  if (!user || !verifyPassword(body.password, user.password_hash)) throw unauthorized('Invalid email or password');
  await createSession(res, req, user.id);
  res.json({ user: publicUser(user as any), orgs: await userOrgs(user.id) });
});

router.post('/logout', async (req, res) => {
  await destroySession(req, res);
  res.status(204).end();
});

router.get('/me', requireUser, async (req, res) => {
  res.json({ user: publicUser(req.user!), orgs: await userOrgs(req.user!.id) });
});

router.patch('/me', requireUser, async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1).max(100) }).parse(req.body);
  await run('UPDATE users SET name = ? WHERE id = ?', body.name, req.user!.id);
  res.json({ user: publicUser({ ...req.user!, name: body.name }) });
});

router.post('/password', requireUser, async (req, res) => {
  const body = z.object({ currentPassword: z.string().min(1), newPassword: password }).parse(req.body);
  const row = (await one('SELECT password_hash FROM users WHERE id = ?', req.user!.id))!;
  if (!verifyPassword(body.currentPassword, row.password_hash)) throw badRequest('Current password is incorrect');
  await run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(body.newPassword), req.user!.id);
  await run('DELETE FROM sessions WHERE user_id = ? AND id != ?', req.user!.id, req.sessionId!);
  res.json({ ok: true });
});

/** Request a password reset link. Always responds 202 so account existence is not revealed. */
router.post('/forgot-password', async (req, res) => {
  await rateLimitAuth(req.ip, 10);
  const body = z.object({ email }).parse(req.body);
  await rateLimitAuth(`reset:${body.email}`, 3);
  const user = await one<{ id: string; name: string }>('SELECT id, name FROM users WHERE email = ?', body.email);
  if (user) {
    const token = randomString(48);
    await insert('password_resets', {
      id: newId('pwr'),
      user_id: user.id,
      token_hash: sha256(token),
      expires_at: Date.now() + RESET_TTL_MS,
      created_at: Date.now(),
    });
    const link = `${config.appUrl}/reset-password?token=${token}`;
    sendEmail(
      body.email,
      'Reset your NexusAPI password',
      `Hi ${user.name},\n\nSomeone (hopefully you) asked to reset your NexusAPI password. Use this link within 1 hour:\n\n${link}\n\nIf you didn't request this, you can ignore this email.`,
    ).catch((err) => logger.warn('reset email failed', { err: String(err) }));
    if (!config.isProd) logger.info('password reset link (dev)', { link });
  }
  res.status(202).json({ ok: true });
});

router.post('/reset-password', async (req, res) => {
  await rateLimitAuth(req.ip, 10);
  const body = z.object({ token: z.string().min(20).max(200), password }).parse(req.body);
  const reset = await one<{ id: string; user_id: string; expires_at: number; used_at: number | null }>(
    'SELECT * FROM password_resets WHERE token_hash = ?',
    sha256(body.token),
  );
  if (!reset || reset.used_at || reset.expires_at < Date.now()) throw badRequest('This reset link is invalid or has expired');
  await tx(async () => {
    const claimed = await run('UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL', Date.now(), reset.id);
    if (!claimed.changes) throw badRequest('This reset link has already been used');
    await run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(body.password), reset.user_id);
    await run('DELETE FROM sessions WHERE user_id = ?', reset.user_id); // sign out everywhere
  });
  res.json({ ok: true });
});
