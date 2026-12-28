export type PlanId = 'free' | 'growth' | 'scale' | 'enterprise';

export interface Plan {
  id: PlanId;
  name: string;
  tagline: string;
  priceMonthly: number | null; // USD, null = custom
  included: { apiRequests: number; webhookMessages: number };
  overage: {
    apiRequests: { per: number; price: number } | null; // null = hard limit
    webhookMessages: { per: number; price: number } | null;
  };
  limits: { services: number | null; members: number | null; monitors: number | null; logRetentionDays: number };
  features: string[];
  highlighted?: boolean;
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Starter',
    tagline: 'For side projects and prototypes',
    priceMonthly: 0,
    included: { apiRequests: 50_000, webhookMessages: 10_000 },
    overage: { apiRequests: null, webhookMessages: null },
    limits: { services: 3, members: 3, monitors: 3, logRetentionDays: 7 },
    features: ['50k gateway requests / mo', '10k webhook messages / mo', '3 services & monitors', 'Developer portal', '7-day log retention'],
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    tagline: 'For teams shipping integrations in production',
    priceMonthly: 49,
    included: { apiRequests: 1_000_000, webhookMessages: 250_000 },
    overage: { apiRequests: { per: 100_000, price: 1.0 }, webhookMessages: { per: 10_000, price: 1.0 } },
    limits: { services: 25, members: 10, monitors: 25, logRetentionDays: 30 },
    features: ['1M requests included, then $1 / 100k', '250k webhook messages, then $1 / 10k', 'Flow orchestration', '25 services & monitors', '30-day log retention', 'Email support'],
    highlighted: true,
  },
  scale: {
    id: 'scale',
    name: 'Scale',
    tagline: 'For high-volume platforms and fintechs',
    priceMonthly: 299,
    included: { apiRequests: 10_000_000, webhookMessages: 2_000_000 },
    overage: { apiRequests: { per: 100_000, price: 0.6 }, webhookMessages: { per: 10_000, price: 0.5 } },
    limits: { services: null, members: 50, monitors: 100, logRetentionDays: 90 },
    features: ['10M requests included, then $0.60 / 100k', '2M webhook messages, then $0.50 / 10k', 'Unlimited services', '90-day log retention', 'Audit logs', 'Priority support'],
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'Dedicated infrastructure & compliance',
    priceMonthly: null,
    included: { apiRequests: 100_000_000, webhookMessages: 20_000_000 },
    overage: { apiRequests: { per: 100_000, price: 0.3 }, webhookMessages: { per: 10_000, price: 0.25 } },
    limits: { services: null, members: null, monitors: null, logRetentionDays: 365 },
    features: ['Custom volume pricing', 'Dedicated or self-hosted deployment', 'SSO / SAML & SCIM', '99.99% uptime SLA', '1-year log retention', 'Dedicated solutions engineer'],
  },
};

export function getPlan(id: string): Plan {
  return PLANS[(id as PlanId)] ?? PLANS.free;
}

export function overageCost(used: number, included: number, rate: { per: number; price: number } | null): number {
  if (!rate || used <= included) return 0;
  return Math.ceil((used - included) / rate.per) * rate.price;
}
