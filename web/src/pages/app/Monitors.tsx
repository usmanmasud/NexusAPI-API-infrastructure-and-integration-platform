import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { get, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime, fmtDuration, fmtMs, pct, timeAgo } from '../../lib/format';
import { STATUS } from '../../lib/chart';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, Loading, Modal, PageHeader, Select, Table, Td, Th, notifyError, type Tone } from '../../components/ui';

export function monitorTone(status: string): Tone {
  return status === 'up' ? 'green' : status === 'down' ? 'red' : status === 'paused' ? 'gray' : 'blue';
}

/** Hourly uptime bar: each cell is a bucket; colour encodes state and the title gives the exact numbers. */
export function UptimeBar({ bars, label }: { bars: { start: number; total: number; ok: number }[]; label?: (start: number) => string }) {
  return (
    <div className="flex h-7 items-stretch gap-[2px]" role="img" aria-label="Uptime history">
      {bars.map((b) => {
        const ratio = b.total ? b.ok / b.total : null;
        const color = ratio === null ? '#e2e8f0' : ratio === 1 ? STATUS.good : ratio >= 0.9 ? STATUS.warning : STATUS.critical;
        const title = `${label ? label(b.start) : fmtDateTime(b.start)}: ${b.total ? `${b.ok}/${b.total} checks OK` : 'no data'}`;
        return <span key={b.start} title={title} className="min-w-[3px] flex-1 rounded-[2px] transition-opacity hover:opacity-70" style={{ background: color }} />;
      })}
    </div>
  );
}

function CreateMonitor({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState({ name: '', url: '', method: 'GET', intervalSec: 60, timeoutMs: 10000, expectedStatus: 200 });
  const [loading, setLoading] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await post('/monitors', v);
      await post(`/monitors/${res.monitor.id}/check`).catch(() => undefined);
      qc.invalidateQueries({ queryKey: ['monitors'] });
      toast.success('Monitor created');
      onClose();
    } catch (err) {
      notifyError(err);
    } finally {
      setLoading(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="New monitor" description="Probe an HTTP endpoint on a schedule and get alerted when it goes down." size="lg">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name"><Input required autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Payments API health" /></Field>
        <div className="grid grid-cols-[110px_1fr] gap-3">
          <Field label="Method">
            <Select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })}><option>GET</option><option>HEAD</option><option>POST</option></Select>
          </Field>
          <Field label="URL"><Input required type="url" className="font-mono" value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} placeholder="https://api.example.com/health" /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Interval">
            <Select value={v.intervalSec} onChange={(e) => setV({ ...v, intervalSec: Number(e.target.value) })}>
              {[30, 60, 300, 900, 3600].map((s) => <option key={s} value={s}>{s < 60 ? `${s} seconds` : `${s / 60} minute${s > 60 ? 's' : ''}`}</option>)}
            </Select>
          </Field>
          <Field label="Timeout (ms)"><Input type="number" min={500} max={60000} value={v.timeoutMs} onChange={(e) => setV({ ...v, timeoutMs: Number(e.target.value) })} /></Field>
          <Field label="Expected status"><Input type="number" min={100} max={599} value={v.expectedStatus} onChange={(e) => setV({ ...v, expectedStatus: Number(e.target.value) })} /></Field>
        </div>
        <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600 ring-1 ring-slate-200">
          After 2 consecutive failures the monitor goes down, an incident opens, and a <code>nexus.monitor.down</code> event is published to your webhook endpoints.
        </p>
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={loading}>Create monitor</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Monitors() {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['monitors'], queryFn: () => get('/monitors'), refetchInterval: 15_000 });
  const incidents = useQuery({ queryKey: ['incidents'], queryFn: () => get('/monitors/incidents'), refetchInterval: 30_000 });
  const write = can('developer');
  const monitors = q.data?.data ?? [];
  const down = monitors.filter((m: any) => m.status === 'down').length;

  return (
    <>
      <PageHeader
        title="Monitors"
        description="Uptime and latency checks for your upstream services, partner APIs and public endpoints."
        actions={write && <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>New monitor</Button>}
      />
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : monitors.length === 0 ? (
        <Card>
          <EmptyState icon={<Activity className="size-6" />} title="No monitors yet" description="Add a monitor to track availability and latency, and get alerts through your webhooks." action={write && <Button onClick={() => setOpen(true)}>New monitor</Button>} />
        </Card>
      ) : (
        <div className="space-y-6">
          <div className={`flex items-center gap-3 rounded-xl p-4 ring-1 ${down ? 'bg-red-50 ring-red-200' : 'bg-emerald-50 ring-emerald-200'}`}>
            <span className={`size-2.5 rounded-full ${down ? 'animate-pulse bg-red-500' : 'bg-emerald-500'}`} />
            <p className={`text-sm font-medium ${down ? 'text-red-800' : 'text-emerald-800'}`}>{down ? `${down} monitor${down > 1 ? 's are' : ' is'} down` : 'All monitored systems are operational'}</p>
          </div>
          <Card padded={false}>
            <div className="divide-y divide-slate-100">
              {monitors.map((m: any) => (
                <Link key={m.id} to={`/app/monitors/${m.id}`} className="grid items-center gap-4 px-5 py-4 hover:bg-slate-50 md:grid-cols-[minmax(0,1.2fr)_minmax(0,2fr)_auto]">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge tone={monitorTone(m.status)} dot>{m.status}</Badge>
                      <p className="truncate font-medium text-slate-900">{m.name}</p>
                    </div>
                    <p className="mt-1 truncate font-mono text-xs text-slate-500">{m.method} {m.url}</p>
                  </div>
                  <div>
                    <UptimeBar bars={m.bars} />
                    <div className="mt-1 flex justify-between text-[11px] text-slate-400"><span>24h ago</span><span>now</span></div>
                  </div>
                  <div className="flex gap-6 text-right text-sm">
                    <div><p className="text-xs text-slate-500">Uptime</p><p className="font-semibold tabular-nums">{m.uptime24h == null ? '—' : pct(m.uptime24h, 2)}</p></div>
                    <div><p className="text-xs text-slate-500">Latency</p><p className="font-semibold tabular-nums">{fmtMs(m.lastLatencyMs)}</p></div>
                    <div className="hidden lg:block"><p className="text-xs text-slate-500">Checked</p><p className="text-slate-700">{timeAgo(m.lastCheckedAt)}</p></div>
                  </div>
                </Link>
              ))}
            </div>
          </Card>
          <Card padded={false} title="Incident history">
            {!incidents.data?.data.length ? (
              <p className="py-10 text-center text-sm text-slate-400">No incidents recorded</p>
            ) : (
              <Table>
                <thead><tr><Th>Monitor</Th><Th>Cause</Th><Th>Started</Th><Th>Duration</Th></tr></thead>
                <tbody>
                  {incidents.data.data.map((i: any) => (
                    <tr key={i.id}>
                      <Td className="font-medium text-slate-900">{i.monitorName}</Td>
                      <Td className="text-slate-600">{i.cause}</Td>
                      <Td className="text-xs text-slate-500">{fmtDateTime(i.startedAt)}</Td>
                      <Td>{i.resolvedAt ? <span className="text-sm">{fmtDuration(i.resolvedAt - i.startedAt)}</span> : <Badge tone="red" dot>Ongoing</Badge>}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      )}
      {open && <CreateMonitor onClose={() => setOpen(false)} />}
    </>
  );
}
