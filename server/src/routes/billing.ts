import express, { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.ts';
import { one, run } from '../db.ts';
import { invalidateOrg } from '../lib/cache.ts';
import { audit, auditSystem } from '../lib/audit.ts';
import { hmacSha256, safeEqual } from '../lib/crypto.ts';
import { badRequest, HttpError } from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';
import { getPlan, overageCost, PLANS, type PlanId } from '../lib/plans.ts';
import { dailyUsage, periodEnd, periodStart, periodUsage } from '../lib/usage.ts';
import { orgId, requireAuth } from '../middleware/auth.ts';

export const router = Router();

const stripeEnabled = () => !!config.stripe.secretKey;

async function stripe(path: string, params: Record<string, string>) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.stripe.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const data = (await res.json()) as any;
  if (!res.ok) throw new HttpError(502, 'billing_provider_error', data?.error?.message ?? 'Billing provider error');
  return data;
}

export async function invoicePreview(orgIdValue: string, planId: string, now = new Date()) {
  const plan = getPlan(planId);
  const apiRequests = await periodUsage(orgIdValue, 'api_requests', now);
  const webhookMessages = await periodUsage(orgIdValue, 'webhook_messages', now);
  const lines = [
    { description: `${plan.name} plan (monthly)`, amount: plan.priceMonthly ?? 0 },
    {
      description: `API requests overage (${Math.max(0, apiRequests - plan.included.apiRequests).toLocaleString()} over ${plan.included.apiRequests.toLocaleString()} included)`,
      amount: overageCost(apiRequests, plan.included.apiRequests, plan.overage.apiRequests),
    },
    {
      description: `Webhook messages overage (${Math.max(0, webhookMessages - plan.included.webhookMessages).toLocaleString()} over ${plan.included.webhookMessages.toLocaleString()} included)`,
      amount: overageCost(webhookMessages, plan.included.webhookMessages, plan.overage.webhookMessages),
    },
  ];
  // Linear projection to period end, based on usage so far.
  const start = periodStart(now).getTime();
  const end = periodEnd(now).getTime();
  const factor = (end - start) / Math.max(now.getTime() - start, 3_600_000);
  const projected = {
    apiRequests: Math.round(apiRequests * factor),
    webhookMessages: Math.round(webhookMessages * factor),
  };
  const projectedTotal =
    (plan.priceMonthly ?? 0) +
    overageCost(projected.apiRequests, plan.included.apiRequests, plan.overage.apiRequests) +
    overageCost(projected.webhookMessages, plan.included.webhookMessages, plan.overage.webhookMessages);
  return {
    usage: { apiRequests, webhookMessages },
    projected,
    lines,
    subtotal: Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100,
    projectedTotal: Math.round(projectedTotal * 100) / 100,
  };
}

router.get('/', requireAuth('read'), async (req, res) => {
  const org = (await one('SELECT * FROM orgs WHERE id = ?', orgId(req)))!;
  const plan = getPlan(org.plan);
  const counts = {
    services: (await one<{ n: number }>('SELECT COUNT(*) AS n FROM services WHERE org_id = ?', org.id))!.n,
    members: (await one<{ n: number }>('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?', org.id))!.n,
    monitors: (await one<{ n: number }>('SELECT COUNT(*) AS n FROM monitors WHERE org_id = ?', org.id))!.n,
  };
  const since = new Date(Date.now() - 30 * 86_400_000);
  res.json({
    plan,
    plans: Object.values(PLANS),
    period: { start: periodStart().getTime(), end: periodEnd().getTime() },
    invoice: await invoicePreview(org.id, org.plan),
    counts,
    daily: await dailyUsage(org.id, since),
    billingEmail: org.billing_email,
    provider: stripeEnabled() ? 'stripe' : 'manual',
    canSelfServe: stripeEnabled() || config.billingMode === 'manual',
    hasSubscription: !!org.stripe_subscription_id,
  });
});

router.post('/plan', requireAuth('billing'), async (req, res) => {
  const body = z.object({ plan: z.enum(['free', 'growth', 'scale']) }).parse(req.body);
  if (stripeEnabled()) throw badRequest('Use checkout to change plans');
  if (config.billingMode !== 'manual') throw badRequest('Self-serve plan changes are not available. Contact sales.');
  const org = req.auth!.org;
  if (body.plan === 'free') {
    const limits = PLANS.free.limits;
    const services = (await one<{ n: number }>('SELECT COUNT(*) AS n FROM services WHERE org_id = ?', org.id))!.n;
    if (limits.services !== null && services > limits.services) throw badRequest(`Remove services to ${limits.services} or fewer before downgrading`);
  }
  await run('UPDATE orgs SET plan = ? WHERE id = ?', body.plan, org.id);
  await audit(req, 'billing.plan_changed', org.id, { from: org.plan, to: body.plan });
  res.json({ plan: getPlan(body.plan) });
});

router.post('/checkout', requireAuth('billing'), async (req, res) => {
  const body = z.object({ plan: z.enum(['growth', 'scale']) }).parse(req.body);
  if (!stripeEnabled()) throw badRequest('Stripe is not configured');
  const price = config.stripe.prices[body.plan];
  if (!price) throw badRequest(`No Stripe price configured for ${body.plan}`);
  const org = (await one('SELECT * FROM orgs WHERE id = ?', orgId(req)))!;
  const params: Record<string, string> = {
    mode: 'subscription',
    'line_items[0][price]': price,
    'line_items[0][quantity]': '1',
    success_url: `${config.appUrl}/app/billing?checkout=success`,
    cancel_url: `${config.appUrl}/app/billing?checkout=cancelled`,
    client_reference_id: org.id,
    'metadata[org_id]': org.id,
    'metadata[plan]': body.plan,
    'subscription_data[metadata][org_id]': org.id,
    'subscription_data[metadata][plan]': body.plan,
  };
  if (org.stripe_customer_id) params.customer = org.stripe_customer_id;
  else if (org.billing_email) params.customer_email = org.billing_email;
  const session = await stripe('checkout/sessions', params);
  res.json({ url: session.url });
});

router.post('/portal', requireAuth('billing'), async (req, res) => {
  const org = (await one('SELECT * FROM orgs WHERE id = ?', orgId(req)))!;
  if (!stripeEnabled() || !org.stripe_customer_id) throw badRequest('No billing account found');
  const session = await stripe('billing_portal/sessions', { customer: org.stripe_customer_id, return_url: `${config.appUrl}/app/billing` });
  res.json({ url: session.url });
});

/** Stripe webhook receiver: POST /api/stripe/webhook */
export const stripeWebhook = Router();
stripeWebhook.post('/', express.raw({ type: () => true, limit: '1mb' }), async (req, res) => {
  if (!config.stripe.webhookSecret) throw badRequest('Stripe webhooks not configured');
  const header = String(req.headers['stripe-signature'] ?? '');
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const raw = (req.body as Buffer).toString('utf8');
  const expected = hmacSha256(config.stripe.webhookSecret, `${parts.t}.${raw}`, 'hex');
  const signatures = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!parts.t || Math.abs(Date.now() / 1000 - Number(parts.t)) > 300 || !signatures.some((s) => safeEqual(s, expected))) {
    throw new HttpError(400, 'invalid_signature', 'Invalid Stripe signature');
  }
  const event = JSON.parse(raw);
  const obj = event.data?.object ?? {};
  const orgIdValue = obj.metadata?.org_id ?? obj.client_reference_id;
  switch (event.type) {
    case 'checkout.session.completed':
      if (orgIdValue && PLANS[obj.metadata?.plan as PlanId]) {
        await run('UPDATE orgs SET plan = ?, stripe_customer_id = ?, stripe_subscription_id = ? WHERE id = ?', obj.metadata.plan, obj.customer, obj.subscription, orgIdValue);
        await auditSystem(orgIdValue, 'billing.subscription_started', orgIdValue, { plan: obj.metadata.plan });
      }
      break;
    case 'customer.subscription.updated':
      if (orgIdValue && PLANS[obj.metadata?.plan as PlanId] && obj.status === 'active') {
        await run('UPDATE orgs SET plan = ? WHERE id = ?', obj.metadata.plan, orgIdValue);
      }
      break;
    case 'customer.subscription.deleted': {
      const org = await one('SELECT id FROM orgs WHERE stripe_subscription_id = ?', obj.id);
      if (org) {
        await run("UPDATE orgs SET plan = 'free', stripe_subscription_id = NULL WHERE id = ?", org.id);
        await auditSystem(org.id, 'billing.subscription_cancelled', org.id);
        invalidateOrg(org.id);
      }
      break;
    }
    default:
      logger.debug('unhandled stripe event', { type: event.type });
  }
  if (orgIdValue) invalidateOrg(orgIdValue);
  res.json({ received: true });
});
