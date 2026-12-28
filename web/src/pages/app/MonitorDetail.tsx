import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowLeft, Pause, Play, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { del, get, patch, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { AXIS, GRID, SERIES } from '../../lib/chart';
import { fmtDateTime, fmtDuration, fmtMs, pct, timeAgo } from '../../lib/format';
import { Badge, Button, Card, ConfirmModal, ErrorState, KV, Loading, PageHeader, Stat, Table, Td, Th, notifyError } from '../../components/ui';
import { ChartTooltip } from '../../components/ChartTooltip';
import { UptimeBar, monitorTone } from './Monitors';

export default function MonitorDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const q = useQuery({ queryKey: ['monitor', id], queryFn: () => get(`/monitors/${id}`), refetchInterval: 15_000 });

  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} />;
  const { monitor: m, uptime, bars, checks, incidents } = q.data;
  const write = can('developer');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['monitor', id] });
    qc.invalidateQueries({ queryKey: ['monitors'] });
  };
  const latency = [...checks].reverse().filter((c: any) => c.latencyMs != null).map((c: any) => ({ t: c.createdAt, latency: c.latencyMs }));

  return (
    <>
      <PageHeader
        back={<Link to="/app/monitors" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Monitors</Link>}
        title={<span className="flex items-center gap-3">{m.name} <Badge tone={monitorTone(m.status)} dot>{m.status}</Badge></span>}
        description={<span className="font-mono">{m.method} {m.url}</span>}
        actions={
          write && (
            <>
              <Button
                variant="secondary"
                icon={<RefreshCw className="size-4" />}
                loading={checking}
                onClick={async () => {
                  setChecking(true);
                  try {
                    const r = await post(`/monitors/${m.id}/check`);
                    if (r.result.ok) toast.success(`Check passed in ${fmtMs(r.result.latency)}`);
                    else toast.error(r.result.error);
                    refresh();
                  } catch (err) {
                    notifyError(err);
                  } finally {
                    setChecking(false);
                  }
                }}
              >
                Check now
              </Button>
              <Button
                variant="secondary"
                icon={m.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
                onClick={async () => {
                  await patch(`/monitors/${m.id}`, { paused: !m.paused });
                  refresh();
                }}
              >
                {m.paused ? 'Resume' : 'Pause'}
              </Button>
              <Button variant="ghost" className="text-red-600 hover:bg-red-50" onClick={() => setConfirm(true)}>Delete</Button>
            </>
          )
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Uptime 24h" value={uptime.h24.uptime == null ? '—' : pct(uptime.h24.uptime, 2)} sub={`${uptime.h24.checks} checks`} />
        <Stat label="Uptime 7d" value={uptime.d7.uptime == null ? '—' : pct(uptime.d7.uptime, 2)} sub={`${uptime.d7.checks} checks`} />
        <Stat label="Uptime 30d" value={uptime.d30.uptime == null ? '—' : pct(uptime.d30.uptime, 2)} sub={`${uptime.d30.checks} checks`} />
        <Stat label="Avg latency 24h" value={fmtMs(uptime.h24.avgLatencyMs)} sub={`last check ${timeAgo(m.lastCheckedAt)}`} />
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title="Availability" description="Last 24 hours in 30-minute buckets">
            <UptimeBar bars={bars} />
            <div className="mt-1 flex justify-between text-[11px] text-slate-400"><span>24h ago</span><span>now</span></div>
          </Card>
          <Card title="Response time" description="Latency of the last 100 checks">
            <div className="h-56">
              <ResponsiveContainer>
                <AreaChart data={latency} margin={{ left: -12, right: 4, top: 4 }}>
                  <CartesianGrid {...GRID} />
                  <XAxis dataKey="t" {...AXIS} tickFormatter={(t) => new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })} minTickGap={40} />
                  <YAxis {...AXIS} tickFormatter={(v) => `${v}ms`} width={52} />
                  <Tooltip content={<ChartTooltip labelFormatter={(t) => fmtDateTime(t)} valueFormatter={(v) => fmtMs(v)} />} cursor={{ stroke: '#cbd5e1' }} />
                  <Area type="monotone" dataKey="latency" name="Latency" stroke={SERIES[0]} strokeWidth={2} fill={SERIES[0]} fillOpacity={0.08} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card padded={false} title="Recent checks">
            <Table>
              <thead><tr><Th>Time</Th><Th>Result</Th><Th>Status</Th><Th className="text-right">Latency</Th></tr></thead>
              <tbody>
                {checks.slice(0, 25).map((c: any) => (
                  <tr key={c.id}>
                    <Td className="text-xs text-slate-500">{fmtDateTime(c.createdAt)}</Td>
                    <Td>{c.ok ? <Badge tone="green">OK</Badge> : <Badge tone="red">Failed</Badge>} {c.error && <span className="ml-2 text-xs text-red-600">{c.error}</span>}</Td>
                    <Td className="font-mono text-xs">{c.statusCode ?? '—'}</Td>
                    <Td className="text-right tabular-nums">{fmtMs(c.latencyMs)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Configuration">
            <KV
              items={[
                ['Interval', fmtDuration(m.intervalSec * 1000)],
                ['Timeout', fmtMs(m.timeoutMs)],
                ['Expected status', m.expectedStatus],
                ['Created', fmtDateTime(m.createdAt)],
              ]}
            />
          </Card>
          <Card title="Incidents">
            {incidents.length === 0 ? (
              <p className="text-sm text-slate-400">No incidents. Nice.</p>
            ) : (
              <ol className="space-y-3">
                {incidents.map((i: any) => (
                  <li key={i.id} className="rounded-lg p-3 ring-1 ring-slate-200">
                    <div className="flex items-center justify-between">
                      {i.resolvedAt ? <Badge tone="green">Resolved</Badge> : <Badge tone="red" dot>Ongoing</Badge>}
                      <span className="text-xs text-slate-500">{fmtDateTime(i.startedAt)}</span>
                    </div>
                    <p className="mt-2 text-sm text-slate-700">{i.cause}</p>
                    {i.resolvedAt && <p className="mt-1 text-xs text-slate-500">Lasted {fmtDuration(i.resolvedAt - i.startedAt)}</p>}
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>
      <ConfirmModal
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Delete monitor?"
        description="Its check history and incidents will be removed."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del(`/monitors/${m.id}`);
          qc.invalidateQueries({ queryKey: ['monitors'] });
          navigate('/app/monitors');
        }}
      />
    </>
  );
}
