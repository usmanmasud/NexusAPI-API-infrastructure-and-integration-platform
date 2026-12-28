import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Eye, RefreshCw, RotateCcw, Send } from 'lucide-react';
import { toast } from 'sonner';
import { del, get, patch, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime, fmtMs, timeAgo } from '../../lib/format';
import { Badge, Button, Card, CodeBlock, ConfirmModal, ErrorState, Field, Input, Loading, Modal, PageHeader, SecretReveal, Stat, Table, Td, Th, Toggle, notifyError } from '../../components/ui';
import { deliveryTone } from './Webhooks';

function DeliveryModal({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['delivery', id], queryFn: () => get(`/webhooks/deliveries/${id}`) });
  return (
    <Modal open onClose={onClose} title="Delivery details" size="xl">
      {q.isLoading ? (
        <Loading />
      ) : (
        q.data && (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Badge tone={deliveryTone(q.data.delivery.status)}>{q.data.delivery.status}</Badge>
                <span className="font-mono text-sm">{q.data.delivery.eventType}</span>
              </div>
              <p className="font-mono text-xs text-slate-500">message {q.data.delivery.messageId}</p>
              {q.data.delivery.nextAttemptAt && <p className="text-xs text-amber-700">Next attempt {timeAgo(q.data.delivery.nextAttemptAt)}</p>}
              <CodeBlock language="payload" code={JSON.stringify(q.data.delivery.payload, null, 2)} maxHeight={360} />
            </div>
            <div>
              <p className="mb-3 text-sm font-medium">Attempts</p>
              <ol className="space-y-3">
                {q.data.attempts.length === 0 && <p className="text-sm text-slate-400">Not attempted yet</p>}
                {q.data.attempts.map((a: any) => (
                  <li key={a.id} className="rounded-lg p-3 ring-1 ring-slate-200">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-800">Attempt #{a.attemptNo}</span>
                      <span className="flex items-center gap-2 text-slate-500">
                        {a.statusCode && <Badge tone={a.statusCode < 300 ? 'green' : 'red'}>{a.statusCode}</Badge>}
                        {fmtMs(a.latencyMs)} · {fmtDateTime(a.createdAt)}
                      </span>
                    </div>
                    {a.error && <p className="mt-2 text-xs text-red-600">{a.error}</p>}
                    {a.responseBody && <pre className="mt-2 max-h-24 overflow-auto rounded bg-slate-50 p-2 font-mono text-[11px] text-slate-600">{a.responseBody}</pre>}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )
      )}
    </Modal>
  );
}

export default function EndpointDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [status, setStatus] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [form, setForm] = useState({ url: '', description: '', eventTypes: '' });
  const q = useQuery({ queryKey: ['endpoint', id], queryFn: () => get(`/webhooks/endpoints/${id}`) });
  const deliveries = useQuery({
    queryKey: ['deliveries', id, status],
    queryFn: () => get('/webhooks/deliveries', { endpointId: id, status: status || undefined, limit: 100 }),
    refetchInterval: 5000,
  });

  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} />;
  const e = q.data.endpoint;
  const s = q.data.stats7d;
  const write = can('developer');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['endpoint', id] });
    qc.invalidateQueries({ queryKey: ['deliveries', id] });
    qc.invalidateQueries({ queryKey: ['endpoints'] });
  };

  const saveEdit = async () => {
    try {
      await patch(`/webhooks/endpoints/${e.id}`, {
        url: form.url,
        description: form.description,
        eventTypes: form.eventTypes.split(',').map((x) => x.trim()).filter(Boolean),
      });
      setEditing(false);
      refresh();
      toast.success('Endpoint updated');
    } catch (err) {
      notifyError(err);
    }
  };

  return (
    <>
      <PageHeader
        back={<Link to="/app/webhooks" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Webhooks</Link>}
        title={<span className="font-mono text-lg break-all">{e.url}</span>}
        description={e.description}
        actions={
          write && (
            <>
              <Button
                variant="secondary"
                icon={<Send className="size-4" />}
                onClick={async () => {
                  try {
                    await post(`/webhooks/endpoints/${e.id}/test`);
                    toast.success('Test event sent');
                    refresh();
                  } catch (err) {
                    notifyError(err);
                  }
                }}
              >
                Send test
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setForm({ url: e.url, description: e.description, eventTypes: e.eventTypes.join(', ') });
                  setEditing(true);
                }}
              >
                Edit
              </Button>
            </>
          )
        }
      />
      {!e.enabled && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 p-4 ring-1 ring-red-200">
          <p className="text-sm text-red-800"><b>Endpoint disabled.</b> {e.disabledReason}</p>
          {write && (
            <Button
              size="sm"
              icon={<RotateCcw className="size-3.5" />}
              onClick={async () => {
                const r = await post(`/webhooks/endpoints/${e.id}/recover`);
                toast.success(`Endpoint re-enabled, ${r.requeued} failed deliveries re-queued`);
                refresh();
              }}
            >
              Recover &amp; replay failures
            </Button>
          )}
        </div>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Deliveries (7d)" value={s.total} />
        <Stat label="Succeeded" value={s.success} />
        <Stat label="Failed" value={s.failed} />
        <Stat label="In flight" value={s.pending} sub="pending or retrying" />
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <Card
          padded={false}
          className="xl:col-span-2"
          title="Delivery attempts"
          actions={
            <div className="flex gap-1">
              {['', 'success', 'retrying', 'failed'].map((st) => (
                <button key={st} onClick={() => setStatus(st)} className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${status === st ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                  {st || 'All'}
                </button>
              ))}
            </div>
          }
        >
          {deliveries.isLoading ? (
            <Loading />
          ) : !deliveries.data?.data.length ? (
            <p className="py-12 text-center text-sm text-slate-400">No deliveries</p>
          ) : (
            <Table>
              <thead><tr><Th>Event</Th><Th>Status</Th><Th>Attempts</Th><Th>Created</Th><Th /></tr></thead>
              <tbody>
                {deliveries.data.data.map((d: any) => (
                  <tr key={d.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setDelivery(d.id)}>
                    <Td className="font-mono text-[13px]">{d.eventType}</Td>
                    <Td><Badge tone={deliveryTone(d.status)}>{d.status}{d.lastStatusCode ? ` · ${d.lastStatusCode}` : ''}</Badge></Td>
                    <Td className="text-xs text-slate-500">
                      {d.attempts}
                      {d.nextAttemptAt && <span className="text-amber-600"> · next {timeAgo(d.nextAttemptAt)}</span>}
                    </Td>
                    <Td className="text-xs text-slate-500">{timeAgo(d.createdAt)}</Td>
                    <Td className="text-right">
                      {write && (d.status === 'failed' || d.status === 'success') && (
                        <button
                          className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          title="Resend"
                          onClick={async (ev) => {
                            ev.stopPropagation();
                            await post(`/webhooks/deliveries/${d.id}/retry`);
                            toast.success('Re-queued');
                            refresh();
                          }}
                        >
                          <RefreshCw className="size-3.5" />
                        </button>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <div className="space-y-6">
          <Card title="Signing secret" description="Verify the webhook-signature header with this secret (Standard Webhooks).">
            {secret ? (
              <SecretReveal secret={secret} />
            ) : (
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" icon={<Eye className="size-3.5" />} disabled={!write} onClick={async () => setSecret((await get(`/webhooks/endpoints/${e.id}/secret`)).secret)}>
                  Reveal
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!write}
                  onClick={async () => {
                    const r = await post(`/webhooks/endpoints/${e.id}/rotate-secret`);
                    setSecret(r.secret);
                    toast.success('Secret rotated');
                  }}
                >
                  Rotate
                </Button>
              </div>
            )}
          </Card>
          <Card title="Configuration">
            <div className="space-y-4 text-sm">
              <div>
                <p className="mb-1.5 text-slate-500">Subscribed events</p>
                <div className="flex flex-wrap gap-1">{e.eventTypes.map((t: string) => <Badge key={t} className="font-mono">{t}</Badge>)}</div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Enabled</span>
                <Toggle
                  disabled={!write}
                  checked={e.enabled}
                  onChange={async (v) => {
                    await patch(`/webhooks/endpoints/${e.id}`, { enabled: v });
                    refresh();
                  }}
                />
              </div>
              <div className="flex items-center justify-between"><span className="text-slate-500">Consecutive failures</span><span className="font-medium">{e.consecutiveFailures}</span></div>
              <div className="flex items-center justify-between"><span className="text-slate-500">Created</span><span>{fmtDateTime(e.createdAt)}</span></div>
            </div>
            {write && (
              <Button variant="ghost" size="sm" className="mt-4 text-red-600 hover:bg-red-50" onClick={() => setConfirm(true)}>
                Delete endpoint
              </Button>
            )}
          </Card>
        </div>
      </div>
      {delivery && <DeliveryModal id={delivery} onClose={() => setDelivery(null)} />}
      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        title="Edit endpoint"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>
            <Button onClick={saveEdit}>Save</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="URL"><Input className="font-mono" value={form.url} onChange={(ev) => setForm({ ...form, url: ev.target.value })} /></Field>
          <Field label="Description"><Input value={form.description} onChange={(ev) => setForm({ ...form, description: ev.target.value })} /></Field>
          <Field label="Event types"><Input className="font-mono" value={form.eventTypes} onChange={(ev) => setForm({ ...form, eventTypes: ev.target.value })} /></Field>
        </div>
      </Modal>
      <ConfirmModal
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Delete endpoint?"
        description="Pending deliveries for this endpoint will be discarded."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del(`/webhooks/endpoints/${e.id}`);
          qc.invalidateQueries({ queryKey: ['endpoints'] });
          navigate('/app/webhooks');
        }}
      />
    </>
  );
}
