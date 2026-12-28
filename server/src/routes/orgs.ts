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
router.post('/orgs', requireUser, (req, res) => {
  const body = z.object({ name: z.string().trim().min(1).max(100) }).parse(req.body);
  const org = createOrg(body.name, req.user!.id, req.user!.email);
  res.status(201).json({ org: publicOrg(org), orgs: userOrgs(req.user!.id) });
});

router.get('/org', requireAuth('read'), (req, res) => {
  const org = one('SELECT * FROM orgs WHERE id = ?', orgId(req));
  res.json({ org: publicOrg(org), role: req.auth!.type === 'user' ? req.auth!.role : null });
});

router.patch('/org', requireAuth('admin'), (req, res) => {
  const body = z
    .object({ name: z.string().trim().min(1).max(100).optional(), billingEmail: z.string().email().optional() })
    .parse(req.body);
  run('UPDATE orgs SET name = COALESCE(?, name), billing_email = COALESCE(?, billing_email) WHERE id = ?', body.name, body.billingEmail, orgId(req));
  audit(req, 'org.updated', orgId(req), body);
  res.json({ org: publicOrg(one('SELECT * FROM orgs WHERE id = ?', orgId(req))) });
});

router.delete('/org', requireAuth('owner'), (req, res) => {
  const body = z.object({ confirm: z.string() }).parse(req.body);
  if (body.confirm !== req.auth!.org.slug) throw badRequest('Type the organization slug to confirm deletion');
  run('DELETE FROM orgs WHERE id = ?', orgId(req));
  res.status(204).end();
});

// ---------- Members ----------

router.get('/members', requireAuth('read'), (req, res) => {
  const members = all(
    `SELECT u.id, u.name, u.email, m.role, m.created_at FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = ? ORDER BY m.created_at`,
    orgId(req),
  ).map((m) => ({ id: m.id, name: m.name, email: m.email, role: m.role, joinedAt: m.created_at }));
  const invites = all(
    'SELECT id, email, role, expires_at, created_at FROM invites WHERE org_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC',
    orgId(req), Date.now(),
  ).map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expires_at, createdAt: i.created_at }));
  res.json({ members, invites });
});

function assertCanManage(actorRole: Role | null, targetRole: Role) {
  if (targetRole === 'owner' && actorRole !== 'owner') throw forbidden('Only owners can modify owners');
}

router.patch('/members/:userId', requireAuth('admin'), (req, res) => {
  const body = z.object({ role: z.enum(['owner', 'admin', 'developer', 'viewer']) }).parse(req.body);
  const member = one<{ role: Role }>('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?', orgId(req), req.params.userId);
  if (!member) throw notFound('Member');
  const actorRole = req.auth!.type === 'user' ? req.auth!.role : null;
  assertCanManage(actorRole, member.role);
  if (body.role === 'owner' && actorRole !== 'owner') throw forbidden('Only owners can grant ownership');
  if (member.role === 'owner' && body.role !== 'owner') {
    const owners = one<{ n: number }>("SELECT COUNT(*) AS n FROM memberships WHERE org_id = ? AND role = 'owner'", orgId(req))!.n;
    if (owners <= 1) throw badRequest('An organization must have at least one owner');
  }
  run('UPDATE memberships SET role = ? WHERE org_id = ? AND user_id = ?', body.role, orgId(req), req.params.userId);
  audit(req, 'member.role_changed', req.params.userId, { role: body.role });
  res.json({ ok: true });
});

router.delete('/members/:userId', requireAuth('read'), (req, res) => {
  const a = req.auth!;
  const self = a.type === 'user' && a.user.id === req.params.userId;
  if (!self && !(a.type === 'user' && roleAtLeast(a.role, 'admin'))) throw forbidden();
  const member = one<{ role: Role }>('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?', orgId(req), req.params.userId);
  if (!member) throw notFound('Member');
  if (!self) assertCanManage(a.type === 'user' ? a.role : null, member.role);
  if (member.role === 'owner') {
    const owners = one<{ n: number }>("SELECT COUNT(*) AS n FROM memberships WHERE org_id = ? AND role = 'owner'", orgId(req))!.n;
    if (owners <= 1) throw badRequest('Transfer ownership before removing the last owner');
  }
  run('DELETE FROM memberships WHERE org_id = ? AND user_id = ?', orgId(req), req.params.userId);
  audit(req, self ? 'member.left' : 'member.removed', req.params.userId);
  res.status(204).end();
});

// ---------- Invites ----------

router.post('/invites', requireAuth('admin'), async (req, res) => {
  const body = z.object({ email: z.string().trim().toLowerCase().email(), role }).parse(req.body);
  const org = req.auth!.org;
  const limit = getPlan(org.plan).limits.members;
  const count = one<{ n: number }>('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?', org.id)!.n;
  if (limit !== null && count >= limit) throw paymentRequired(`Your plan allows up to ${limit} members. Upgrade to invite more.`);
  if (one('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND u.email = ?', org.id, body.email)) {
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
  insert('invites', invite);
  const link = `${config.appUrl}/invite/${token}`;
  await sendEmail(body.email, `You're invited to join ${org.name} on NexusAPI`, `You've been invited to join ${org.name} as ${body.role}.\n\nAccept: ${link}\n\nThis link expires in 7 days.`);
  audit(req, 'invite.created', invite.id, { email: body.email, role: body.role });
  res.status(201).json({ invite: { id: invite.id, email: invite.email, role: invite.role, expiresAt: invite.expires_at }, link });
});

router.delete('/invites/:id', requireAuth('admin'), (req, res) => {
  run('DELETE FROM invites WHERE id = ? AND org_id = ?', req.params.id, orgId(req));
  audit(req, 'invite.revoked', req.params.id);
  res.status(204).end();
});

router.get('/invites/lookup/:token', (req, res) => {
  const inv = one(
    `SELECT i.email, i.role, i.expires_at, i.accepted_at, o.name AS org_name FROM invites i JOIN orgs o ON o.id = i.org_id WHERE i.token_hash = ?`,
    sha256(req.params.token),
  );
  if (!inv || inv.accepted_at || inv.expires_at < Date.now()) throw notFound('Invitation');
  res.json({ email: inv.email, role: inv.role, orgName: inv.org_name });
});

router.post('/invites/accept', requireUser, (req, res) => {
  const body = z.object({ token: z.string().min(10) }).parse(req.body);
  const inv = one('SELECT * FROM invites WHERE token_hash = ?', sha256(body.token));
  if (!inv || inv.accepted_at || inv.expires_at < Date.now()) throw notFound('Invitation');
  if (inv.email.toLowerCase() !== req.user!.email.toLowerCase()) {
    throw forbidden(`This invitation was sent to ${inv.email}. Sign in with that account to accept it.`);
  }
  run(
    'INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
    inv.org_id, req.user!.id, inv.role, Date.now(),
  );
  run('UPDATE invites SET accepted_at = ? WHERE id = ?', Date.now(), inv.id);
  res.json({ orgId: inv.org_id, orgs: userOrgs(req.user!.id) });
});

// ---------- Audit log ----------

router.get('/audit-logs', requireAuth('admin'), (req, res) => {
  const q = pageQuery.parse(req.query);
  const rows = all(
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
