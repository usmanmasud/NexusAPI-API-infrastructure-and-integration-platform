import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Check } from 'lucide-react';
import clsx from 'clsx';
import { toast } from 'sonner';
import { get, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { AXIS, GRID, SERIES } from '../../lib/chart';
import { fmtCompact, fmtDate, fmtMoney, fmtNumber } from '../../lib/format';
import { Badge, Button, Card, ConfirmModal, ErrorState, Loading, PageHeader, Table, Td, notifyError } from '../../components/ui';
import { ChartTooltip } from '../../components/ChartTooltip';

function Meter({ label, used, included, hard }: { label: string; used: number; included: number; hard: boolean }) {
  const ratio = included ? used / included : 0;
  const color = ratio >= 1 ? (hard ? 'bg-red-500' : 'bg-amber-500') : ratio >= 0.8 ? 'bg-amber-500' : 'bg-brand-600';
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium text-slate-800">{label}</span>
        <span className="text-slate-500 tabular-nums"><b className="text-slate-900">{fmtNumber(used)}</b> / {fmtCompact(included)}</span>
      </div>
      <div className="mt-2 h-2 rounded-full bg-slate-100">
        <div className={clsx('h-2 rounded-full transition-all', color)} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
      </div>
      <p className="mt-1.5 text-xs text-slate-500">
        {ratio >= 1 ? (hard ? 'Quota reached. Requests are being rejected. Upgrade to continue.' : 'Over the included amount. Overage is billed at period end.') : `${(ratio * 100).toFixed(1)}% of included usage`}
      </p>
    </div>
  );
}

export default function Billing() {
  const { can, refresh } = useAuth();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [target, setTarget] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['billing'], queryFn: () => get('/billing') });

  useEffect(() => {
    if (params.get('checkout') === 'success') toast.success('Subscription activated. Thank you!');
  }, [params]);

  const daily = useMemo(() => {
    const map = new Map<string, any>();
    for (const r of q.data?.daily ?? []) {
      const row = map.get(r.day) ?? { day: r.day, api_requests: 0, webhook_messages: 0 };
      row[r.metric] = r.count;
      map.set(r.day, row);
    }
    return [...map.values()];
  }, [q.data]);

  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} />;
  const d = q.data;
  const billing = can('admin');
  const hard = !d.plan.overage.apiRequests;

  const changePlan = async (plan: any) => {
    setBusy(true);
    try {
      if (d.provider === 'stripe') {
        const res = await post('/billing/checkout', { plan: plan.id });
        window.location.href = res.url;
        return;
      }
      await post('/billing/plan', { plan: plan.id });
      await Promise.all([qc.invalidateQueries({ queryKey: ['billing'] }), refresh()]);
      toast.success(`You're now on ${plan.name}`);
      setTarget(null);
    } catch (err) {
      notifyError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Billing & usage"
        description={`Current period: ${fmtDate(d.period.start)} to ${fmtDate(d.period.end - 1)}`}
        actions={
          d.provider === 'stripe' && d.hasSubscription && (
            <Button
              variant="secondary"
              onClick={async () => {
                try {
                  window.location.href = (await post('/billing/portal')).url;
                } catch (err) {
                  notifyError(err);
                }
              }}
            >
              Manage payment methods
            </Button>
          )
        }
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Current plan" className="xl:col-span-1">
          <div className="flex items-baseline justify-between">
            <p className="text-2xl font-semibold">{d.plan.name}</p>
            <p className="text-sm text-slate-500">{d.plan.priceMonthly === null ? 'Custom' : `${fmtMoney(d.plan.priceMonthly)}/mo`}</p>
          </div>
          <p className="mt-1 text-sm text-slate-500">{d.plan.tagline}</p>
          <div className="mt-6 space-y-5">
            <Meter label="Gateway requests" used={d.invoice.usage.apiRequests} included={d.plan.included.apiRequests} hard={hard} />
            <Meter label="Webhook messages" used={d.invoice.usage.webhookMessages} included={d.plan.included.webhookMessages} hard={!d.plan.overage.webhookMessages} />
          </div>
          <div className="mt-6 grid grid-cols-3 gap-2 border-t border-slate-100 pt-4 text-center text-xs">
            {[
              ['Services', d.counts.services, d.plan.limits.services],
              ['Members', d.counts.members, d.plan.limits.members],
              ['Monitors', d.counts.monitors, d.plan.limits.monitors],
            ].map(([l, n, max]) => (
              <div key={l as string}>
                <p className="text-slate-500">{l}</p>
                <p className="mt-0.5 font-semibold text-slate-900">{n} / {max ?? '∞'}</p>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Upcoming invoice" description="Estimate based on usage so far this period" className="xl:col-span-2" padded={false}>
          <Table>
            <tbody>
              {d.invoice.lines.map((l: any) => (
                <tr key={l.description}>
                  <Td className="text-slate-700">{l.description}</Td>
                  <Td className="text-right font-medium tabular-nums">{fmtMoney(l.amount)}</Td>
                </tr>
              ))}
              <tr>
                <Td className="font-semibold text-slate-900">Total so far</Td>
                <Td className="text-right text-lg font-semibold tabular-nums">{fmtMoney(d.invoice.subtotal)}</Td>
              </tr>
            </tbody>
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-5 py-3 text-sm">
            <span className="text-slate-500">Projected at period end ({fmtCompact(d.invoice.projected.apiRequests)} requests)</span>
            <span className="font-semibold">{fmtMoney(d.invoice.projectedTotal)}</span>
          </div>
        </Card>
      </div>

      <Card title="Daily usage" description="Last 30 days" className="mt-6">
        <div className="mb-3 flex gap-4 text-xs text-slate-600">
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: SERIES[0] }} /> Gateway requests</span>
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: SERIES[1] }} /> Webhook messages</span>
        </div>
        <div className="h-56">
          <ResponsiveContainer>
            <BarChart data={daily} margin={{ left: -12, right: 4, top: 4 }} barGap={2}>
              <CartesianGrid {...GRID} />
              <XAxis dataKey="day" {...AXIS} tickFormatter={(t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} minTickGap={24} />
              <YAxis {...AXIS} tickFormatter={fmtCompact} width={48} />
              <Tooltip content={<ChartTooltip labelFormatter={(t) => fmtDate(new Date(t).getTime())} />} cursor={{ fill: '#f1f5f9' }} />
              <Bar dataKey="api_requests" name="Gateway requests" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={14} />
              <Bar dataKey="webhook_messages" name="Webhook messages" fill={SERIES[1]} radius={[4, 4, 0, 0]} maxBarSize={14} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <h2 className="mt-10 mb-4 text-base font-semibold">Plans</h2>
      {!d.canSelfServe && <p className="mb-4 text-sm text-slate-500">Self-serve plan changes are not available on this deployment. Contact sales to change your plan.</p>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {d.plans.map((p: any) => {
          const current = p.id === d.plan.id;
          return (
            <div key={p.id} className={clsx('flex flex-col rounded-xl bg-white p-5 shadow-xs ring-1', current ? 'ring-2 ring-brand-500' : 'ring-slate-200')}>
              <div className="flex items-center justify-between">
                <p className="font-semibold">{p.name}</p>
                {current && <Badge tone="brand">Current</Badge>}
              </div>
              <p className="mt-2 text-2xl font-semibold">{p.priceMonthly === null ? 'Custom' : fmtMoney(p.priceMonthly)}<span className="text-sm font-normal text-slate-500">{p.priceMonthly !== null && '/mo'}</span></p>
              <ul className="mt-4 flex-1 space-y-2 text-xs text-slate-600">
                {p.features.slice(0, 5).map((f: string) => <li key={f} className="flex gap-2"><Check className="size-3.5 shrink-0 text-brand-600" />{f}</li>)}
              </ul>
              {!current &&
                (p.id === 'enterprise' ? (
                  <a href="mailto:sales@nexusapi.dev" className="mt-5"><Button variant="secondary" className="w-full">Contact sales</Button></a>
                ) : (
                  <Button className="mt-5 w-full" variant={p.priceMonthly > (d.plan.priceMonthly ?? 0) ? 'primary' : 'secondary'} disabled={!billing || !d.canSelfServe || (p.id === 'free' && d.provider === 'stripe')} onClick={() => setTarget(p)}>
                    {p.priceMonthly > (d.plan.priceMonthly ?? 0) ? 'Upgrade' : 'Downgrade'}
                  </Button>
                ))}
            </div>
          );
        })}
      </div>
      <ConfirmModal
        open={!!target}
        onClose={() => setTarget(null)}
        danger={false}
        loading={busy}
        title={`Switch to ${target?.name}?`}
        description={
          d.provider === 'stripe'
            ? 'You’ll be redirected to our payment provider to complete checkout.'
            : <>Your plan changes immediately to <b>{target?.name}</b> ({fmtMoney(target?.priceMonthly)}/mo). This deployment uses manual billing mode, so no payment is collected.</>
        }
        confirmLabel={d.provider === 'stripe' ? 'Continue to checkout' : 'Confirm change'}
        onConfirm={() => changePlan(target)}
      />
    </>
  );
}
