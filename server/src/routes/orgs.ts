import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.ts';
import { all, insert, json, one, run } from '../db.ts';
import { audit } from '../lib/audit.ts';
import { sha256 } from '../lib/crypto.ts';
import { badRequest, conflict, forbidden, notFound, paymentRequired } from '../lib/errors.ts';
import { newId, randomString } from '../lib/ids.ts';
import { sendEmail } from '../lib/mailer.ts';
import { getPlan } from '../lib/plans.ts';
import { page, pageQuery } from '../lib/paginate.ts';
import { orgId, requireAuth, requireUser, roleAtLeast, type Role } from '../middleware/auth.ts';
import { createOrg, userOrgs } from './auth.ts';

export const router = Router();
const role = z.enum(['admin', 'developer', 'viewer']);

export const publicOrg = (o: any) => ({
  id: o.id,
  name: o.name,
  slug: o.slug,
  plan: o.plan,
  billingEmail: o.billing_email,
  createdAt: o.created_at,
});

// Create an additional organization (session users only)
router.post('/orgs', requireUser, async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1).max(100) }).parse(req.body);
  const org = await createOrg(body.name, req.user!.id, req.user!.email);
  res.status(201).json({ org: publicOrg(org), orgs: await userOrgs(req.user!.id) });
});

router.get('/org', requireAuth('read'), async (req, res) => {
  const org = await one('SELECT * FROM orgs WHERE id = ?', orgId(req));
  res.json({ org: publicOrg(org), role: req.auth!.type === 'user' ? req.auth!.role : null });
});

router.patch('/org', requireAuth('admin'), async (req, res) => {
  const body = z
    .object({ name: z.string().trim().min(1).max(100).optional(), billingEmail: z.string().email().optional() })
    .parse(req.body);
  await run('UPDATE orgs SET name = COALESCE(?, name), billing_email = COALESCE(?, billing_email) WHERE id = ?', body.name, body.billingEmail, orgId(req));
  await audit(req, 'org.updated', orgId(req), body);
  res.json({ org: publicOrg(await one('SELECT * FROM orgs WHERE id = ?', orgId(req))) });
});

router.delete('/org', requireAuth('owner'), async (req, res) => {
  const body = z.object({ confirm: z.string() }).parse(req.body);
  if (body.confirm !== req.auth!.org.slug) throw badRequest('Type the organization slug to confirm deletion');
  await run('DELETE FROM orgs WHERE id = ?', orgId(req));
  res.status(204).end();
});

// ---------- Members ----------

router.get('/members', requireAuth('read'), async (req, res) => {
  const members = (await all(
    `SELECT u.id, u.name, u.email, m.role, m.created_at FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = ? ORDER BY m.created_at`,
    orgId(req),
  )).map((m) => ({ id: m.id, name: m.name, email: m.email, role: m.role, joinedAt: m.created_at }));
  const invites = (await all(
    'SELECT id, email, role, expires_at, created_at FROM invites WHERE org_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC',
    orgId(req), Date.now(),
  )).map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expires_at, createdAt: i.created_at }));
  res.json({ members, invites });
});

function assertCanManage(actorRole: Role | null, targetRole: Role) {
  if (targetRole === 'owner' && actorRole !== 'owner') throw forbidden('Only owners can modify owners');
}

router.patch('/members/:userId', requireAuth('admin'), async (req, res) => {
  const body = z.object({ role: z.enum(['owner', 'admin', 'developer', 'viewer']) }).parse(req.body);
  const member = await one<{ role: Role }>('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?', orgId(req), req.params.userId);
  if (!member) throw notFound('Member');
  const actorRole = req.auth!.type === 'user' ? req.auth!.role : null;
  assertCanManage(actorRole, member.role);
  if (body.role === 'owner' && actorRole !== 'owner') throw forbidden('Only owners can grant ownership');
  if (member.role === 'owner' && body.role !== 'owner') {
    const owners = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM memberships WHERE org_id = ? AND role = 'owner'", orgId(req)))!.n;
    if (owners <= 1) throw badRequest('An organization must have at least one owner');
  }
  await run('UPDATE memberships SET role = ? WHERE org_id = ? AND user_id = ?', body.role, orgId(req), req.params.userId);
  await audit(req, 'member.role_changed', req.params.userId, { role: body.role });
  res.json({ ok: true });
});

router.delete('/members/:userId', requireAuth('read'), async (req, res) => {
  const a = req.auth!;
  const self = a.type === 'user' && a.user.id === req.params.userId;
  if (!self && !(a.type === 'user' && roleAtLeast(a.role, 'admin'))) throw forbidden();
  const member = await one<{ role: Role }>('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?', orgId(req), req.params.userId);
  if (!member) throw notFound('Member');
  if (!self) assertCanManage(a.type === 'user' ? a.role : null, member.role);
  if (member.role === 'owner') {
    const owners = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM memberships WHERE org_id = ? AND role = 'owner'", orgId(req)))!.n;
    if (owners <= 1) throw badRequest('Transfer ownership before removing the last owner');
  }
  await run('DELETE FROM memberships WHERE org_id = ? AND user_id = ?', orgId(req), req.params.userId);
  await audit(req, self ? 'member.left' : 'member.removed', req.params.userId);
  res.status(204).end();
});

// ---------- Invites ----------

router.post('/invites', requireAuth('admin'), async (req, res) => {
  const body = z.object({ email: z.string().trim().toLowerCase().email(), role }).parse(req.body);
  const org = req.auth!.org;
  const limit = getPlan(org.plan).limits.members;
  const count = (await one<{ n: number }>('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?', org.id))!.n;
  if (limit !== null && count >= limit) throw paymentRequired(`Your plan allows up to ${limit} members. Upgrade to invite more.`);
  if (await one('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND u.email = ?', org.id, body.email)) {
    throw conflict('This person is already a member');
  }
  const token = randomString(40);
  const invite = {
    id: newId('inv'),
    org_id: org.id,
    email: body.email,
    role: body.role,
    token_hash: sha256(token),
    invited_by: req.auth!.type === 'user' ? req.auth!.user.id : null,
    expires_at: Date.now() + 7 * 86_400_000,
    created_at: Date.now(),
  };
  await insert('invites', invite);
  const link = `${config.appUrl}/invite/${token}`;
  await sendEmail(body.email, `You're invited to join ${org.name} on NexusAPI`, `You've been invited to join ${org.name} as ${body.role}.\n\nAccept: ${link}\n\nThis link expires in 7 days.`);
  await audit(req, 'invite.created', invite.id, { email: body.email, role: body.role });
  res.status(201).json({ invite: { id: invite.id, email: invite.email, role: invite.role, expiresAt: invite.expires_at }, link });
});

router.delete('/invites/:id', requireAuth('admin'), async (req, res) => {
  await run('DELETE FROM invites WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  await audit(req, 'invite.revoked', req.params.id);
  res.status(204).end();
});

router.get('/invites/lookup/:token', async (req, res) => {
  const inv = await one(
    `SELECT i.email, i.role, i.expires_at, i.accepted_at, o.name AS org_name FROM invites i JOIN orgs o ON o.id = i.org_id WHERE i.token_hash = ?`,
    sha256(req.params.token),
  );
  if (!inv || inv.accepted_at || inv.expires_at < Date.now()) throw notFound('Invitation');
  res.json({ email: inv.email, role: inv.role, orgName: inv.org_name });
});

router.post('/invites/accept', requireUser, async (req, res) => {
  const body = z.object({ token: z.string().min(10) }).parse(req.body);
  const inv = await one('SELECT * FROM invites WHERE token_hash = ?', sha256(body.token));
  if (!inv || inv.accepted_at || inv.expires_at < Date.now()) throw notFound('Invitation');
  if (inv.email.toLowerCase() !== req.user!.email.toLowerCase()) {
    throw forbidden(`This invitation was sent to ${inv.email}. Sign in with that account to accept it.`);
  }
  await run(
    'INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
    inv.org_id, req.user!.id, inv.role, Date.now(),
  );
  await run('UPDATE invites SET accepted_at = ? WHERE id = ?', Date.now(), inv.id);
  res.json({ orgId: inv.org_id, orgs: await userOrgs(req.user!.id) });
});

// ---------- Audit log ----------

router.get('/audit-logs', requireAuth('admin'), async (req, res) => {
  const q = pageQuery.parse(req.query);
  const rows = await all(
    'SELECT * FROM audit_logs WHERE org_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?',
    orgId(req), q.before ?? Number.MAX_SAFE_INTEGER, q.limit + 1,
  );
  const p = page(rows, q.limit);
  res.json({
    data: p.data.map((r) => ({
      id: r.id,
      actorType: r.actor_type,
      actorLabel: r.actor_label,
      action: r.action,
      target: r.target,
      metadata: json.parse(r.metadata, null),
      ip: r.ip,
      createdAt: r.created_at,
    })),
    nextCursor: p.nextCursor,
  });
});
