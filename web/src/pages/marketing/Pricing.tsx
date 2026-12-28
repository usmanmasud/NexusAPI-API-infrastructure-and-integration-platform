import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import clsx from 'clsx';
import { get } from '../../lib/api';
import { fmtCompact, fmtMoney } from '../../lib/format';

export interface Plan {
  id: string;
  name: string;
  tagline: string;
  priceMonthly: number | null;
  included: { apiRequests: number; webhookMessages: number };
  overage: { apiRequests: { per: number; price: number } | null; webhookMessages: { per: number; price: number } | null };
  limits: { services: number | null; members: number | null; monitors: number | null; logRetentionDays: number };
  features: string[];
  highlighted?: boolean;
}

const faqs = [
  ['What counts as a request?', 'Each call through the gateway, to a service route or a flow, counts as one request, whatever its status code. Dashboard and management API calls are free.'],
  ['What happens if I exceed my plan?', 'On Starter, requests return HTTP 429 once you reach the monthly quota. Paid plans keep serving traffic and bill overage in blocks at the rates shown.'],
  ['Can I change plans anytime?', 'Yes. Upgrades apply immediately. Downgrades take effect once your usage fits the lower plan’s limits.'],
  ['Do you offer self-hosting?', 'Enterprise customers can run NexusAPI in their own cloud account or on-premises with a dedicated support engineer.'],
];

export default function Pricing() {
  const { data } = useQuery({ queryKey: ['plans'], queryFn: () => get<{ data: Plan[] }>('/api/public/plans') });
  return (
    <div className="bg-white">
      <section className="relative overflow-hidden bg-ink-950 pt-20 pb-40 text-center text-white">
        <div className="glow absolute inset-x-0 top-0 h-96" />
        <div className="relative mx-auto max-w-3xl px-6">
          <p className="text-sm font-semibold text-brand-300">Pricing</p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">Usage-based pricing that scales with you</h1>
          <p className="mt-4 text-lg text-slate-300">Start free. Pay for the traffic you actually serve. No per-seat surprises.</p>
        </div>
      </section>
      <section className="relative mx-auto -mt-28 max-w-7xl px-6">
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {(data?.data ?? []).map((p) => (
            <div key={p.id} className={clsx('flex flex-col rounded-2xl bg-white p-7 shadow-lg ring-1', p.highlighted ? 'ring-2 ring-brand-500' : 'ring-slate-200')}>
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-semibold">{p.name}</h3>
                {p.highlighted && <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">Most popular</span>}
              </div>
              <p className="mt-1 text-sm text-slate-500">{p.tagline}</p>
              <p className="mt-6 flex items-baseline gap-1">
                <span className="text-4xl font-semibold tracking-tight">{p.priceMonthly === null ? 'Custom' : fmtMoney(p.priceMonthly)}</span>
                {p.priceMonthly !== null && <span className="text-sm text-slate-500">/month</span>}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {fmtCompact(p.included.apiRequests)} requests · {fmtCompact(p.included.webhookMessages)} webhooks included
              </p>
              <Link
                to={p.id === 'enterprise' ? '#' : '/signup'}
                onClick={(e) => {
                  if (p.id === 'enterprise') {
                    e.preventDefault();
                    window.location.href = 'mailto:sales@nexusapi.dev';
                  }
                }}
                className={clsx('mt-6 rounded-lg px-4 py-2.5 text-center text-sm font-medium', p.highlighted ? 'bg-brand-600 text-white hover:bg-brand-700' : 'bg-slate-900 text-white hover:bg-slate-800')}
              >
                {p.id === 'enterprise' ? 'Contact sales' : p.id === 'free' ? 'Start free' : `Start with ${p.name}`}
              </Link>
              <ul className="mt-7 space-y-3 text-sm text-slate-700">
                {p.features.map((f) => (
                  <li key={f} className="flex gap-2.5">
                    <Check className="mt-0.5 size-4 shrink-0 text-brand-600" /> {f}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
      <section className="mx-auto max-w-3xl px-6 py-24">
        <h2 className="text-center text-2xl font-semibold tracking-tight">Frequently asked questions</h2>
        <dl className="mt-10 divide-y divide-slate-200">
          {faqs.map(([q, a]) => (
            <div key={q} className="py-6">
              <dt className="font-medium">{q}</dt>
              <dd className="mt-2 text-sm leading-relaxed text-slate-600">{a}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
