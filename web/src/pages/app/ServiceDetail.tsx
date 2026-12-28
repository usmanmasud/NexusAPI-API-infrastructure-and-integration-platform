import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { del, get, patch, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtMs, fmtNumber, pct, statusTone } from '../../lib/format';
import {
  Badge, Button, Card, CodeBlock, ConfirmModal, CopyButton, EmptyState, ErrorState, Field, Input, KV, Loading, MethodBadge,
  Modal, PageHeader, Select, Stat, Table, Tabs, Td, Textarea, Th, notifyError,
} from '../../components/ui';
import { ServiceForm, toPayload, type ServiceFormValue } from './ServiceForm';

type Tab = 'routes' | 'console' | 'overview' | 'settings';
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'ANY'];

function RouteModal({ serviceId, route, onClose }: { serviceId: string; route: any | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState({ method: route?.method ?? 'GET', path: route?.path ?? '/', summary: route?.summary ?? '', description: route?.description ?? '', requestExample: route?.requestExample ?? '', responseExample: route?.responseExample ?? '' });
  const [loading, setLoading] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const body = { ...v, requestExample: v.requestExample || null, responseExample: v.responseExample || null };
      if (route) await patch(`/services/${serviceId}/routes/${route.id}`, body);
      else await post(`/services/${serviceId}/routes`, body);
      await qc.invalidateQueries({ queryKey: ['service', serviceId] });
      toast.success(route ? 'Route updated' : 'Route added');
      onClose();
    } catch (err) {
      notifyError(err);
    } finally {
      setLoading(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={route ? 'Edit route' : 'Add route'} description="Routes document your API in the portal and, with strict routing, define what the gateway allows." size="lg">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-[120px_1fr] gap-3">
          <Field label="Method"><Select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })}>{METHODS.map((m) => <option key={m}>{m}</option>)}</Select></Field>
          <Field label="Path" hint="Use :param for path parameters, * for wildcards"><Input required value={v.path} onChange={(e) => setV({ ...v, path: e.target.value })} className="font-mono" /></Field>
        </div>
        <Field label="Summary"><Input value={v.summary} onChange={(e) => setV({ ...v, summary: e.target.value })} placeholder="Retrieve a customer" /></Field>
        <Field label="Description"><Textarea rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Request example (JSON)"><Textarea rows={5} className="font-mono text-xs" value={v.requestExample} onChange={(e) => setV({ ...v, requestExample: e.target.value })} /></Field>
          <Field label="Response example (JSON)"><Textarea rows={5} className="font-mono text-xs" value={v.responseExample} onChange={(e) => setV({ ...v, responseExample: e.target.value })} /></Field>
        </div>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={loading}>Save route</Button></div>
      </form>
    </Modal>
  );
}

function Console({ serviceId, routes }: { serviceId: string; routes: any[] }) {
  const [method, setMethod] = useState('GET');
  const [path, setPath] = useState(routes[0]?.path.replace(/:(\w+)/g, '$1') ?? '/');
  const [headers, setHeaders] = useState('{\n  "accept": "application/json"\n}');
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const send = async () => {
    setLoading(true);
    try {
      let h = {};
      try { h = headers.trim() ? JSON.parse(headers) : {}; } catch { throw new Error('Headers must be valid JSON'); }
      setResult(await post(`/services/${serviceId}/test`, { method, path, headers: h, body: body || null }));
    } catch (err) {
      notifyError(err);
    } finally {
      setLoading(false);
    }
  };
  let pretty = result?.body ?? '';
  try { pretty = JSON.stringify(JSON.parse(pretty), null, 2); } catch { /* not json */ }
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card title="Request" description="Sent with this service's configuration, including injected credentials, timeouts and retries.">
        <div className="space-y-4">
          <div className="flex gap-2">
            <Select value={method} onChange={(e) => setMethod(e.target.value)} className="w-28">{METHODS.slice(0, 5).map((m) => <option key={m}>{m}</option>)}</Select>
            <Input value={path} onChange={(e) => setPath(e.target.value)} className="font-mono" onKeyDown={(e) => e.key === 'Enter' && send()} />
            <Button onClick={send} loading={loading} icon={<Send className="size-4" />}>Send</Button>
          </div>
          {routes.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {routes.slice(0, 8).map((r) => (
                <button key={r.id} onClick={() => { setMethod(r.method === 'ANY' ? 'GET' : r.method); setPath(r.path); if (r.requestExample) setBody(r.requestExample); }} className="rounded-md bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-600 hover:bg-slate-200">
                  {r.method} {r.path}
                </button>
              ))}
            </div>
          )}
          <Field label="Headers (JSON)"><Textarea rows={4} className="font-mono text-xs" value={headers} onChange={(e) => setHeaders(e.target.value)} /></Field>
          {method !== 'GET' && <Field label="Body"><Textarea rows={6} className="font-mono text-xs" value={body} onChange={(e) => setBody(e.target.value)} placeholder='{ "key": "value" }' /></Field>}
        </div>
      </Card>
      <Card title="Response" actions={result && (result.status ? <><Badge tone={statusTone(result.status)}>{result.status}</Badge><Badge>{fmtMs(result.latencyMs)}</Badge></> : <Badge tone="red">Failed</Badge>)}>
        {!result ? <p className="py-16 text-center text-sm text-slate-400">Send a request to see the response</p> : result.error ? (
          <div className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{result.error}</div>
        ) : (
          <div className="space-y-3">
            <CodeBlock code={pretty || '(empty body)'} maxHeight={360} />
            <details className="text-xs text-slate-500">
              <summary className="cursor-pointer">Response headers ({Object.keys(result.headers).length})</summary>
              <div className="mt-2 space-y-1 font-mono">{Object.entries(result.headers).map(([k, v]) => <div key={k}><span className="text-slate-400">{k}:</span> {String(v)}</div>)}</div>
            </details>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function ServiceDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('routes');
  const [routeModal, setRouteModal] = useState<any | false>(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const q = useQuery({ queryKey: ['service', id], queryFn: () => get(`/services/${id}`) });
  const metrics = useQuery({ queryKey: ['metrics', '24h', id], queryFn: () => get('/metrics/overview', { range: '24h', serviceId: id }), enabled: tab === 'overview' });

  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} />;
  const { service: s, routes, gatewayUrl } = q.data;
  const write = can('developer');

  const initial: ServiceFormValue = {
    name: s.name, slug: s.slug, description: s.description, baseUrl: s.baseUrl, authType: s.authType, authName: s.authName ?? '', authValue: '',
    timeoutMs: s.timeoutMs, retries: s.retries, rateLimitPerMin: s.rateLimitPerMin ? String(s.rateLimitPerMin) : '', strictRoutes: s.strictRoutes, isPublic: s.isPublic, enabled: s.enabled,
  };

  return (
    <>
      <PageHeader
        back={<Link to="/app/services" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Services</Link>}
        title={<span className="flex items-center gap-3">{s.name} <Badge tone={s.enabled ? 'green' : 'gray'} dot>{s.enabled ? 'Active' : 'Disabled'}</Badge></span>}
        description={s.description}
      />
      <div className="mb-6 grid gap-3 md:grid-cols-2">
        <div className="flex items-center gap-2 rounded-lg bg-white px-4 py-3 text-sm shadow-xs ring-1 ring-slate-200">
          <span className="shrink-0 text-slate-500">Gateway</span>
          <code className="min-w-0 flex-1 truncate font-mono text-slate-800">{gatewayUrl}</code>
          <CopyButton value={gatewayUrl} />
        </div>
        <div className="flex items-center gap-2 rounded-lg bg-white px-4 py-3 text-sm shadow-xs ring-1 ring-slate-200">
          <span className="shrink-0 text-slate-500">Upstream</span>
          <code className="min-w-0 flex-1 truncate font-mono text-slate-800">{s.baseUrl}</code>
        </div>
      </div>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'routes', label: 'Routes', count: routes.length }, { id: 'console', label: 'API console' }, { id: 'overview', label: 'Analytics' }, { id: 'settings', label: 'Settings' }]} />

      {tab === 'routes' && (
        <Card padded={false} title="Routes" description={s.strictRoutes ? 'Strict routing is ON: only these routes are reachable through the gateway.' : 'Passthrough mode: all paths are forwarded. Routes are used for documentation.'} actions={write && <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setRouteModal(null)}>Add route</Button>}>
          {routes.length === 0 ? <EmptyState title="No routes defined" description="Add routes to document this service in your developer portal and OpenAPI spec." /> : (
            <Table>
              <thead><tr><Th>Method</Th><Th>Path</Th><Th>Summary</Th><Th className="w-24" /></tr></thead>
              <tbody>
                {routes.map((r: any) => (
                  <tr key={r.id} className="group">
                    <Td><MethodBadge method={r.method} /></Td>
                    <Td className="font-mono text-[13px] text-slate-800">{r.path}</Td>
                    <Td className="text-slate-500">{r.summary}</Td>
                    <Td className="text-right">
                      {write && (
                        <span className="opacity-0 group-hover:opacity-100">
                          <button className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={() => setRouteModal(r)}><Pencil className="size-3.5" /></button>
                          <button className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={async () => { await del(`/services/${s.id}/routes/${r.id}`); qc.invalidateQueries({ queryKey: ['service', id] }); toast.success('Route deleted'); }}><Trash2 className="size-3.5" /></button>
                        </span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      {tab === 'console' && (write ? <Console serviceId={s.id} routes={routes} /> : <Card><p className="text-sm text-slate-500">You need developer access to use the API console.</p></Card>)}

      {tab === 'overview' && (metrics.isLoading ? <Loading /> : metrics.data && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Requests (24h)" value={fmtNumber(metrics.data.totals.requests)} />
            <Stat label="Error rate" value={pct(metrics.data.totals.errorRate, 2)} />
            <Stat label="p50 latency" value={fmtMs(metrics.data.totals.p50LatencyMs)} />
            <Stat label="p95 latency" value={fmtMs(metrics.data.totals.p95LatencyMs)} />
          </div>
          <Card title="Configuration">
            <KV items={[
              ['Authentication', s.authType === 'none' ? 'None' : `${s.authType}${s.authName ? ` (${s.authName})` : ''}`],
              ['Timeout', fmtMs(s.timeoutMs)],
              ['Retries', s.retries],
              ['Rate limit', s.rateLimitPerMin ? `${fmtNumber(s.rateLimitPerMin)} / min` : 'Unlimited'],
              ['Routing', s.strictRoutes ? 'Strict' : 'Passthrough'],
              ['Developer portal', s.isPublic ? 'Listed' : 'Hidden'],
            ]} />
            <div className="mt-4"><Link to={`/app/logs?targetId=${s.id}`} className="text-sm font-medium text-brand-600 hover:text-brand-700">View request logs →</Link></div>
          </Card>
        </div>
      ))}

      {tab === 'settings' && (
        <div className="space-y-6">
          <Card title="Service settings">
            <ServiceForm
              key={s.updatedAt}
              initial={initial}
              editing
              hasAuthValue={s.hasAuthValue}
              submitLabel="Save changes"
              onSubmit={async (v) => {
                try {
                  await patch(`/services/${s.id}`, toPayload(v, true));
                  await qc.invalidateQueries({ queryKey: ['service', id] });
                  qc.invalidateQueries({ queryKey: ['services'] });
                  toast.success('Service updated');
                } catch (err) {
                  notifyError(err);
                }
              }}
            />
          </Card>
          {write && (
            <Card title="Danger zone">
              <div className="flex items-center justify-between gap-4">
                <p className="text-sm text-slate-600">Deleting this service immediately stops all gateway traffic to it. Logs are retained.</p>
                <Button variant="danger" onClick={() => setConfirmDelete(true)}>Delete service</Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {routeModal !== false && <RouteModal serviceId={s.id} route={routeModal} onClose={() => setRouteModal(false)} />}
      <ConfirmModal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${s.name}?`}
        description="Consumers will receive 404 responses for this service. This cannot be undone."
        confirmLabel="Delete service"
        onConfirm={async () => {
          await del(`/services/${s.id}`);
          await qc.invalidateQueries({ queryKey: ['services'] });
          toast.success('Service deleted');
          navigate('/app/services');
        }}
      />
    </>
  );
}
