import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, ArrowRight, Boxes, CheckCircle2, Circle, Gauge, KeyRound, Timer, Webhook, Zap } from 'lucide-react';
import { get } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { AXIS, GRID, SERIES, STATUS, bucketLabel } from '../../lib/chart';
import { fmtCompact, fmtMs, fmtNumber, pct } from '../../lib/format';
import { Badge, Card, ErrorState, Loading, PageHeader, Stat, Table, Td, Th } from '../../components/ui';
import { ChartTooltip } from '../../components/ChartTooltip';

const RANGES = ['1h', '24h', '7d', '30d'] as const;
type Range = (typeof RANGES)[number];

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <div className="inline-flex rounded-lg bg-white p-0.5 shadow-xs ring-1 ring-slate-200">
      {RANGES.map((r) => (
        <button key={r} onClick={() => onChange(r)} className={`rounded-md px-3 py-1.5 text-xs font-medium ${value === r ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'}`}>
          {r}
        </button>
      ))}
    </div>
  );
}

function Onboarding() {
  const services = useQuery({ queryKey: ['services'], queryFn: () => get('/services') });
  const keys = useQuery({ queryKey: ['keys'], queryFn: () => get('/api-keys').catch(() => ({ data: [] })) });
  const endpoints = useQuery({ queryKey: ['endpoints'], queryFn: () => get('/webhooks/endpoints') });
  const steps = [
    { done: (services.data?.data.length ?? 0) > 0, label: 'Connect your first upstream service', to: '/app/services', icon: Boxes },
    { done: (keys.data?.data.length ?? 0) > 0, label: 'Create an API key for consumers', to: '/app/keys', icon: KeyRound },
    { done: (endpoints.data?.data.length ?? 0) > 0, label: 'Add a webhook endpoint', to: '/app/webhooks', icon: Webhook },
  ];
  if (services.isLoading || steps.every((s) => s.done)) return null;
  return (
    <Card title="Get started" description="Three steps to your first production integration." className="mb-6">
      <div className="grid gap-3 md:grid-cols-3">
        {steps.map((s) => (
          <Link key={s.label} to={s.to} className="group flex items-center gap-3 rounded-lg p-3 ring-1 ring-slate-200 hover:bg-slate-50">
            {s.done ? <CheckCircle2 className="size-5 text-emerald-500" /> : <Circle className="size-5 text-slate-300" />}
            <span className={`flex-1 text-sm ${s.done ? 'text-slate-400 line-through' : 'font-medium text-slate-800'}`}>{s.label}</span>
            <ArrowRight className="size-4 text-slate-300 group-hover:text-slate-500" />
          </Link>
        ))}
      </div>
    </Card>
  );
}

export default function Overview() {
  const { user } = useAuth();
  const [range, setRange] = useState<Range>('24h');
  const q = useQuery({ queryKey: ['metrics', range], queryFn: () => get('/metrics/overview', { range }), refetchInterval: 30_000 });
  const d = q.data;
  const trend = d && d.totals.previousRequests ? ((d.totals.requests - d.totals.previousRequests) / d.totals.previousRequests) * 100 : undefined;
  const series = d?.timeseries.map((p: any) => ({ ...p, success: p.requests - p.errors })) ?? [];

  return (
    <>
      <PageHeader
        title={`Welcome back, ${user?.name.split(' ')[0]}`}
        description="Live health of your gateway traffic, flows and webhook deliveries."
        actions={<RangePicker value={range} onChange={setRange} />}
      />
      <Onboarding />
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Requests" icon={<Zap className="size-4" />} value={fmtCompact(d.totals.requests)} trend={trend !== undefined ? { value: trend } : undefined} sub={`vs previous ${range}`} />
            <Stat label="Error rate (5xx)" icon={<Gauge className="size-4" />} value={pct(d.totals.errorRate, 2)} sub={`${fmtNumber(d.totals.errors)} server errors · ${fmtNumber(d.totals.clientErrors)} 4xx`} />
            <Stat label="p95 latency" icon={<Timer className="size-4" />} value={fmtMs(d.totals.p95LatencyMs)} sub={`p50 ${fmtMs(d.totals.p50LatencyMs)} · p99 ${fmtMs(d.totals.p99LatencyMs)}`} />
            <Stat label="Webhook success" icon={<Webhook className="size-4" />} value={d.webhooks.successRate == null ? '—' : pct(d.webhooks.successRate)} sub={`${fmtNumber(d.webhooks.deliveries)} deliveries · ${fmtNumber(d.webhooks.pending)} pending`} />
          </div>

          <div className="grid gap-6 xl:grid-cols-3">
            <Card title="Traffic" description="Gateway requests, split by successful and 5xx responses" className="xl:col-span-2">
              <div className="mb-3 flex gap-4 text-xs text-slate-600">
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: SERIES[0] }} /> Successful</span>
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: STATUS.critical }} /> 5xx errors</span>
              </div>
              <div className="h-64">
                <ResponsiveContainer>
                  <ComposedChart data={series} margin={{ left: -12, right: 4, top: 4 }}>
                    <defs>
                      <linearGradient id="reqFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0" stopColor={SERIES[0]} stopOpacity={0.22} />
                        <stop offset="1" stopColor={SERIES[0]} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid {...GRID} />
                    <XAxis dataKey="t" {...AXIS} tickFormatter={(t) => bucketLabel(t, range)} minTickGap={32} />
                    <YAxis {...AXIS} tickFormatter={fmtCompact} width={48} />
                    <Tooltip content={<ChartTooltip labelFormatter={(t) => new Date(t).toLocaleString()} />} cursor={{ stroke: '#cbd5e1' }} />
                    <Area type="monotone" dataKey="success" name="Successful" stroke={SERIES[0]} strokeWidth={2} fill="url(#reqFill)" activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
                    <Bar dataKey="errors" name="5xx errors" fill={STATUS.critical} radius={[4, 4, 0, 0]} maxBarSize={10} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="Latency" description="Average end-to-end latency per interval">
              <div className="h-[280px]">
                <ResponsiveContainer>
                  <AreaChart data={series} margin={{ left: -12, right: 4, top: 4 }}>
                    <CartesianGrid {...GRID} />
                    <XAxis dataKey="t" {...AXIS} tickFormatter={(t) => bucketLabel(t, range)} minTickGap={40} />
                    <YAxis {...AXIS} tickFormatter={(v) => `${v}ms`} width={52} />
                    <Tooltip content={<ChartTooltip labelFormatter={(t) => new Date(t).toLocaleString()} valueFormatter={(v) => fmtMs(v)} />} cursor={{ stroke: '#cbd5e1' }} />
                    <Area type="monotone" dataKey="avgLatencyMs" name="Avg latency" stroke={SERIES[6]} strokeWidth={2} fill={SERIES[6]} fillOpacity={0.08} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-3">
            <Card title="Top services & flows" padded={false} className="xl:col-span-2">
              <Table>
                <thead>
                  <tr><Th>Target</Th><Th className="text-right">Requests</Th><Th className="text-right">5xx</Th><Th className="text-right">Avg latency</Th><Th>Share</Th></tr>
                </thead>
                <tbody>
                  {d.byService.length === 0 && <tr><Td colSpan={5} className="py-8 text-center text-slate-400">No traffic in this range yet</Td></tr>}
                  {d.byService.map((s: any) => (
                    <tr key={s.name + s.kind}>
                      <Td><span className="font-medium text-slate-900">{s.name}</span> {s.kind === 'flow' && <Badge tone="brand" className="ml-1">flow</Badge>}</Td>
                      <Td className="text-right tabular-nums">{fmtNumber(s.requests)}</Td>
                      <Td className="text-right tabular-nums">{fmtNumber(s.errors)}</Td>
                      <Td className="text-right tabular-nums">{fmtMs(s.avgLatencyMs)}</Td>
                      <Td className="w-40">
                        <div className="h-1.5 rounded-full bg-slate-100">
                          <div className="h-1.5 rounded-full" style={{ width: `${(s.requests / d.totals.requests) * 100}%`, background: SERIES[0] }} />
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
            <div className="space-y-6">
              <Card title="Status codes">
                <div className="space-y-2">
                  {d.byStatus.length === 0 && <p className="text-sm text-slate-400">No data</p>}
                  {d.byStatus.slice(0, 6).map((s: any) => {
                    const color = s.status < 400 ? STATUS.good : s.status < 500 ? STATUS.warning : STATUS.critical;
                    return (
                      <div key={s.status} className="flex items-center gap-3 text-sm">
                        <span className="w-10 font-mono text-slate-700">{s.status}</span>
                        <div className="h-2 flex-1 rounded-full bg-slate-100">
                          <div className="h-2 rounded-full" style={{ width: `${Math.max(2, (s.count / d.totals.requests) * 100)}%`, background: color }} />
                        </div>
                        <span className="w-14 text-right text-xs text-slate-500 tabular-nums">{fmtCompact(s.count)}</span>
                      </div>
                    );
                  })}
                </div>
              </Card>
              <Card title="Platform health">
                <div className="space-y-3 text-sm">
                  <Link to="/app/monitors" className="flex items-center justify-between rounded-lg p-2 hover:bg-slate-50">
                    <span className="flex items-center gap-2 text-slate-600"><Activity className="size-4" /> Monitors</span>
                    <span className="flex gap-1.5">
                      <Badge tone="green" dot>{d.monitors.up} up</Badge>
                      {d.monitors.down > 0 && <Badge tone="red" dot>{d.monitors.down} down</Badge>}
                    </span>
                  </Link>
                  <Link to="/app/webhooks" className="flex items-center justify-between rounded-lg p-2 hover:bg-slate-50">
                    <span className="flex items-center gap-2 text-slate-600"><Webhook className="size-4" /> Events published</span>
                    <span className="font-medium tabular-nums">{fmtNumber(d.webhooks.events)}</span>
                  </Link>
                  <Link to="/app/keys" className="flex items-center justify-between rounded-lg p-2 hover:bg-slate-50">
                    <span className="flex items-center gap-2 text-slate-600"><KeyRound className="size-4" /> Active consumers</span>
                    <span className="font-medium tabular-nums">{fmtNumber(d.totals.consumers)}</span>
                  </Link>
                </div>
              </Card>
            </div>
          </div>

          {d.byConsumer.length > 0 && (
            <Card title="Top consumers" description="API keys generating the most traffic" padded={false}>
              <Table>
                <thead><tr><Th>Key</Th><Th>Prefix</Th><Th className="text-right">Requests</Th></tr></thead>
                <tbody>
                  {d.byConsumer.map((c: any) => (
                    <tr key={c.id}>
                      <Td className="font-medium text-slate-900">{c.name ?? 'Deleted key'}</Td>
                      <Td><code className="font-mono text-xs text-slate-500">{c.prefix}…</code></Td>
                      <Td className="text-right tabular-nums">{fmtNumber(c.requests)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
