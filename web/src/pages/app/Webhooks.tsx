import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Send, Webhook } from 'lucide-react';
import { toast } from 'sonner';
import { del, get, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime, pct, timeAgo } from '../../lib/format';
import {
  Badge, Button, Card, CodeBlock, EmptyState, ErrorState, Field, Input, Loading, Modal, PageHeader, SecretReveal, Table, Tabs, Td, Textarea, Th, notifyError, type Tone,
} from '../../components/ui';

type Tab = 'endpoints' | 'events' | 'types';

export function deliveryTone(status: string): Tone {
  return status === 'success' ? 'green' : status === 'failed' ? 'red' : status === 'retrying' ? 'yellow' : 'blue';
}

const splitTypes = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

function CreateEndpoint({ onClose, eventTypes }: { onClose: () => void; eventTypes: any[] }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [types, setTypes] = useState('*');
  const [loading, setLoading] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await post('/webhooks/endpoints', { url, description, eventTypes: splitTypes(types) });
      setSecret(res.secret);
      qc.invalidateQueries({ queryKey: ['endpoints'] });
    } catch (err) {
      notifyError(err);
    } finally {
      setLoading(false);
    }
  };

  const toggleType = (n: string) => {
    if (n === '*') return setTypes('*');
    const current = splitTypes(types).filter((s) => s !== '*');
    setTypes((current.includes(n) ? current.filter((s) => s !== n) : [...current, n]).join(', ') || '*');
  };

  if (secret)
    return (
      <Modal open onClose={onClose} title="Endpoint created" footer={<Button onClick={onClose}>Done</Button>}>
        <p className="mb-3 text-sm text-slate-600">
          Use this signing secret to verify the <code>webhook-signature</code> header. You can view it again on the endpoint page.
        </p>
        <SecretReveal secret={secret} />
      </Modal>
    );

  return (
    <Modal open onClose={onClose} title="Add webhook endpoint" size="lg">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Endpoint URL">
          <Input required type="url" autoFocus className="font-mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/webhooks/nexus" />
        </Field>
        <Field label="Description">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ledger service" />
        </Field>
        <Field label="Event types" hint="Comma-separated. Use * for all events or a prefix like payment.*">
          <Input className="font-mono" value={types} onChange={(e) => setTypes(e.target.value)} />
        </Field>
        {eventTypes.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {['*', ...eventTypes.map((t) => t.name)].map((n) => (
              <button type="button" key={n} onClick={() => toggleType(n)} className="rounded-md bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-600 hover:bg-slate-200">
                {n}
              </button>
            ))}
          </div>
        )}
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={loading}>Add endpoint</Button>
        </div>
      </form>
    </Modal>
  );
}

function SendEvent({ onClose, eventTypes }: { onClose: () => void; eventTypes: any[] }) {
  const qc = useQueryClient();
  const [type, setType] = useState(eventTypes[0]?.name ?? 'test.event');
  const [payload, setPayload] = useState(JSON.stringify(eventTypes[0]?.example ?? { hello: 'world' }, null, 2));
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setLoading(true);
    try {
      let parsed;
      try {
        parsed = JSON.parse(payload);
      } catch {
        throw new Error('Payload must be valid JSON');
      }
      const res = await post('/webhooks/events', { eventType: type, payload: parsed });
      toast.success(`Event published to ${res.deliveries} endpoint(s)`);
      qc.invalidateQueries({ queryKey: ['events'] });
      onClose();
    } catch (err) {
      notifyError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Publish event"
      description="Fan out an event to every endpoint subscribed to its type."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={loading} icon={<Send className="size-4" />}>Publish</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Event type">
          <Input
            list="evt-types"
            className="font-mono"
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              const t = eventTypes.find((x) => x.name === e.target.value);
              if (t?.example) setPayload(JSON.stringify(t.example, null, 2));
            }}
          />
          <datalist id="evt-types">
            {eventTypes.map((t) => <option key={t.id} value={t.name} />)}
          </datalist>
        </Field>
        <Field label="Payload (JSON)">
          <Textarea rows={10} className="font-mono text-xs" value={payload} onChange={(e) => setPayload(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function EventTypeModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [example, setExample] = useState('{\n  "id": "obj_123"\n}');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      let ex;
      try {
        ex = example.trim() ? JSON.parse(example) : null;
      } catch {
        throw new Error('Example must be valid JSON');
      }
      await post('/webhooks/event-types', { name, description, example: ex });
      qc.invalidateQueries({ queryKey: ['event-types'] });
      onClose();
    } catch (err) {
      notifyError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="New event type" description="Event types appear in your developer portal’s event catalogue.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name"><Input required className="font-mono" value={name} onChange={(e) => setName(e.target.value)} placeholder="invoice.paid" /></Field>
        <Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Example payload"><Textarea rows={6} className="font-mono text-xs" value={example} onChange={(e) => setExample(e.target.value)} /></Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={loading}>Create</Button>
        </div>
      </form>
    </Modal>
  );
}

function EventsTab() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [type, setType] = useState('');
  const q = useQuery({ queryKey: ['events', type], queryFn: () => get('/webhooks/events', { eventType: type || undefined, limit: 100 }), refetchInterval: 10_000 });
  const detail = useQuery({ queryKey: ['event', selected], queryFn: () => get(`/webhooks/events/${selected}`), enabled: !!selected, refetchInterval: 5000 });

  return (
    <div className="grid gap-6 xl:grid-cols-5">
      <Card padded={false} className="xl:col-span-3" title="Recent events" actions={<Input className="h-8 w-48 font-mono text-xs" placeholder="Filter by type" value={type} onChange={(e) => setType(e.target.value)} />}>
        {q.isLoading ? <Loading /> : q.isError ? <div className="p-5"><ErrorState error={q.error} /></div> : q.data.data.length === 0 ? (
          <EmptyState title="No events" description="Publish an event via the API or the “Publish event” button." />
        ) : (
          <Table>
            <thead><tr><Th>Event</Th><Th>Deliveries</Th><Th>Created</Th></tr></thead>
            <tbody>
              {q.data.data.map((m: any) => (
                <tr key={m.id} onClick={() => setSelected(m.id)} className={`cursor-pointer hover:bg-slate-50 ${selected === m.id ? 'bg-brand-50/50' : ''}`}>
                  <Td>
                    <p className="font-mono text-[13px] text-slate-900">{m.eventType}</p>
                    <p className="font-mono text-[11px] text-slate-400">{m.id}</p>
                  </Td>
                  <Td>
                    {m.deliveryCount === 0 ? <Badge>no endpoints</Badge> : m.failedCount > 0 ? <Badge tone="red">{m.failedCount}/{m.deliveryCount} failed</Badge> : <Badge tone="green">{m.deliveryCount} sent</Badge>}
                  </Td>
                  <Td className="text-xs text-slate-500">{timeAgo(m.createdAt)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <Card className="xl:col-span-2" title="Event detail">
        {!selected ? (
          <p className="py-12 text-center text-sm text-slate-400">Select an event to inspect its payload and deliveries</p>
        ) : detail.isLoading ? (
          <Loading />
        ) : (
          detail.data && (
            <div className="space-y-4">
              <div>
                <p className="font-mono text-sm font-medium">{detail.data.message.eventType}</p>
                <p className="text-xs text-slate-500">{fmtDateTime(detail.data.message.createdAt)}</p>
              </div>
              <CodeBlock code={JSON.stringify(detail.data.message.payload, null, 2)} maxHeight={220} />
              <div className="space-y-2">
                {detail.data.deliveries.map((d: any) => (
                  <div key={d.id} className="flex items-center justify-between gap-3 rounded-lg p-2.5 ring-1 ring-slate-200">
                    <div className="min-w-0">
                      <Link to={`/app/webhooks/endpoints/${d.endpointId}`} className="block truncate font-mono text-xs text-slate-700 hover:text-brand-600">{d.endpointUrl}</Link>
                      <p className="text-[11px] text-slate-500">{d.attempts} attempt(s){d.lastError && ` · ${d.lastError}`}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Badge tone={deliveryTone(d.status)}>{d.status}</Badge>
                      {(d.status === 'failed' || d.status === 'success') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            await post(`/webhooks/deliveries/${d.id}/retry`);
                            toast.success('Delivery re-queued');
                            qc.invalidateQueries({ queryKey: ['event', selected] });
                          }}
                        >
                          Resend
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
        )}
      </Card>
    </div>
  );
}

export default function Webhooks() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('endpoints');
  const [modal, setModal] = useState<'endpoint' | 'event' | 'type' | null>(null);
  const endpoints = useQuery({ queryKey: ['endpoints'], queryFn: () => get('/webhooks/endpoints') });
  const types = useQuery({ queryKey: ['event-types'], queryFn: () => get('/webhooks/event-types') });
  const write = can('developer');
  const eventTypes = types.data?.data ?? [];

  return (
    <>
      <PageHeader
        title="Webhooks"
        description="Deliver signed, retried, idempotent webhooks to your customers’ endpoints, with a full delivery log."
        actions={
          write && (
            <>
              <Button variant="secondary" icon={<Send className="size-4" />} onClick={() => setModal('event')}>Publish event</Button>
              <Button icon={<Plus className="size-4" />} onClick={() => setModal('endpoint')}>Add endpoint</Button>
            </>
          )
        }
      />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'endpoints', label: 'Endpoints', count: endpoints.data?.data.length },
          { id: 'events', label: 'Event log' },
          { id: 'types', label: 'Event catalogue', count: eventTypes.length },
        ]}
      />

      {tab === 'endpoints' &&
        (endpoints.isLoading ? (
          <Loading />
        ) : endpoints.isError ? (
          <ErrorState error={endpoints.error} />
        ) : endpoints.data.data.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Webhook className="size-6" />}
              title="No endpoints yet"
              description="Add an endpoint URL to start receiving events. Every request is signed with a per-endpoint secret."
              action={write && <Button onClick={() => setModal('endpoint')}>Add endpoint</Button>}
            />
          </Card>
        ) : (
          <Card padded={false}>
            <Table>
              <thead><tr><Th>Endpoint</Th><Th>Subscribed to</Th><Th>Status</Th><Th className="text-right">Success (24h)</Th></tr></thead>
              <tbody>
                {endpoints.data.data.map((e: any) => (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <Td>
                      <Link to={`/app/webhooks/endpoints/${e.id}`} className="block max-w-md">
                        <p className="truncate font-mono text-[13px] text-slate-900 hover:text-brand-700">{e.url}</p>
                        <p className="text-xs text-slate-500">{e.description}</p>
                      </Link>
                    </Td>
                    <Td><div className="flex flex-wrap gap-1">{e.eventTypes.map((t: string) => <Badge key={t} className="font-mono">{t}</Badge>)}</div></Td>
                    <Td>
                      {e.enabled ? (e.consecutiveFailures > 5 ? <Badge tone="yellow" dot>Failing</Badge> : <Badge tone="green" dot>Active</Badge>) : <Badge tone="red" dot>Disabled</Badge>}
                    </Td>
                    <Td className="text-right">
                      <p className="font-medium tabular-nums">{e.stats24h.successRate == null ? '—' : pct(e.stats24h.successRate)}</p>
                      <p className="text-xs text-slate-500">{e.stats24h.total} deliveries</p>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        ))}

      {tab === 'events' && <EventsTab />}

      {tab === 'types' && (
        <Card
          padded={false}
          title="Event catalogue"
          description="Document the events your platform emits. System events (nexus.monitor.down, nexus.monitor.recovered, nexus.endpoint.disabled) are always available."
          actions={write && <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setModal('type')}>New event type</Button>}
        >
          {eventTypes.length === 0 ? (
            <EmptyState title="No event types" description="Event types are optional, but they power the event catalogue in your developer portal." />
          ) : (
            <Table>
              <thead><tr><Th>Name</Th><Th>Description</Th><Th>Example</Th><Th /></tr></thead>
              <tbody>
                {eventTypes.map((t: any) => (
                  <tr key={t.id}>
                    <Td className="font-mono text-[13px] font-medium text-slate-900">{t.name}</Td>
                    <Td className="text-slate-600">{t.description}</Td>
                    <Td><code className="block max-w-xs truncate font-mono text-xs text-slate-500">{t.example ? JSON.stringify(t.example) : '—'}</code></Td>
                    <Td className="text-right">
                      {write && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            await del(`/webhooks/event-types/${t.id}`);
                            qc.invalidateQueries({ queryKey: ['event-types'] });
                          }}
                        >
                          Delete
                        </Button>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      {modal === 'endpoint' && <CreateEndpoint eventTypes={eventTypes} onClose={() => setModal(null)} />}
      {modal === 'event' && <SendEvent eventTypes={eventTypes} onClose={() => setModal(null)} />}
      {modal === 'type' && <EventTypeModal onClose={() => setModal(null)} />}
    </>
  );
}
