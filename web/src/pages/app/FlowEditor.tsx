import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, CircleSlash, Play, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { del, get, patch, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtMs } from '../../lib/format';
import { Badge, Button, Card, CodeBlock, ConfirmModal, CopyButton, ErrorState, Field, Input, Loading, PageHeader, Select, Textarea, Toggle, notifyError } from '../../components/ui';

const TEMPLATE_STEPS = `[
  {
    "id": "customer",
    "service": "payments",
    "method": "GET",
    "path": "/customers/{{ input.query.id }}"
  },
  {
    "id": "charges",
    "service": "payments",
    "method": "GET",
    "path": "/customers/{{ input.query.id }}/charges",
    "continueOnError": true
  }
]`;
const TEMPLATE_RESPONSE = `{
  "customer": "{{ steps.customer.body }}",
  "charges": "{{ steps.charges.body.data ?? [] }}"
}`;

export default function FlowEditor() {
  const { id } = useParams();
  const isNew = id === 'new';
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['flow', id], queryFn: () => get(`/flows/${id}`), enabled: !isNew });
  const services = useQuery({ queryKey: ['services'], queryFn: () => get('/services') });

  const [form, setForm] = useState({ name: '', slug: '', description: '', method: 'GET', enabled: true });
  const [steps, setSteps] = useState(TEMPLATE_STEPS);
  const [response, setResponse] = useState(TEMPLATE_RESPONSE);
  const [input, setInput] = useState('{\n  "query": { "id": "cus_1001" },\n  "body": null\n}');
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    if (q.data) {
      const f = q.data.flow;
      setForm({ name: f.name, slug: f.slug, description: f.description, method: f.method, enabled: f.enabled });
      setSteps(JSON.stringify(f.steps, null, 2));
      setResponse(f.responseTemplate ? JSON.stringify(f.responseTemplate, null, 2) : '');
    }
  }, [q.data]);

  if (!isNew && q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} />;

  const parse = () => {
    try {
      return { steps: JSON.parse(steps), responseTemplate: response.trim() ? JSON.parse(response) : null };
    } catch (e) {
      throw new Error(`Invalid JSON: ${(e as Error).message}`);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const body = { ...form, ...parse() };
      if (isNew) {
        const res = await post('/flows', body);
        toast.success('Flow created');
        navigate(`/app/flows/${res.flow.id}`, { replace: true });
      } else {
        await patch(`/flows/${id}`, body);
        toast.success('Flow saved');
      }
      qc.invalidateQueries({ queryKey: ['flows'] });
      qc.invalidateQueries({ queryKey: ['flow', id] });
    } catch (err) {
      notifyError(err);
    } finally {
      setSaving(false);
    }
  };

  const run = async () => {
    setRunning(true);
    try {
      let parsed: any;
      try { parsed = JSON.parse(input || '{}'); } catch { throw new Error('Test input must be valid JSON'); }
      setResult(await post(`/flows/${id}/run`, { query: parsed.query ?? {}, body: parsed.body ?? null, headers: parsed.headers ?? {} }));
    } catch (err) {
      notifyError(err);
    } finally {
      setRunning(false);
    }
  };

  let stepPreview: any[] = [];
  try { stepPreview = JSON.parse(steps); } catch { /* invalid while typing */ }
  const write = can('developer');

  return (
    <>
      <PageHeader
        back={<Link to="/app/flows" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Flows</Link>}
        title={isNew ? 'New flow' : form.name}
        description="Steps run sequentially. Reference request input and earlier step outputs with {{ }} templates."
        actions={write && (
          <>
            {!isNew && <Button variant="secondary" onClick={() => setConfirm(true)}>Delete</Button>}
            <Button onClick={save} loading={saving}>{isNew ? 'Create flow' : 'Save changes'}</Button>
          </>
        )}
      />
      {!isNew && q.data && (
        <div className="mb-6 flex items-center gap-2 rounded-lg bg-white px-4 py-3 text-sm shadow-xs ring-1 ring-slate-200">
          <Badge tone="brand">{form.method}</Badge>
          <code className="flex-1 truncate font-mono text-slate-800">{q.data.flow.url}</code>
          <CopyButton value={q.data.flow.url} />
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-5">
        <div className="space-y-6 xl:col-span-3">
          <Card title="Details">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value, ...(isNew ? { slug: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') } : {}) })} /></Field>
              <Field label="Slug"><Input className="font-mono" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} /></Field>
              <Field label="Method"><Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}><option>GET</option><option>POST</option></Select></Field>
              <div className="flex items-end pb-2"><Toggle checked={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} label="Enabled" /></div>
            </div>
            <Field label="Description" className="mt-4"><Textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          </Card>
          <Card title="Steps" description={`Available services: ${services.data?.data.map((s: any) => s.slug).join(', ') || 'none yet'}`}>
            <Textarea rows={18} spellCheck={false} className="font-mono text-xs leading-relaxed" value={steps} onChange={(e) => setSteps(e.target.value)} />
            <p className="mt-2 text-xs text-slate-500">Fields: <code>id</code>, <code>service</code>, <code>method</code>, <code>path</code>, <code>query</code>, <code>headers</code>, <code>body</code>, <code>when</code>, <code>continueOnError</code>. See <Link to="/docs#flows" className="text-brand-600">docs</Link>.</p>
          </Card>
          <Card title="Response template" description="Leave empty to return every step’s body keyed by step id.">
            <Textarea rows={8} spellCheck={false} className="font-mono text-xs" value={response} onChange={(e) => setResponse(e.target.value)} />
          </Card>
        </div>
        <div className="space-y-6 xl:col-span-2">
          <Card title="Pipeline">
            <ol className="relative space-y-4 border-l border-slate-200 pl-5">
              <li className="text-xs text-slate-500"><span className="absolute -left-1.5 size-3 rounded-full bg-slate-300" />Request: {form.method} input</li>
              {stepPreview.map((s, i) => {
                const r = result?.steps?.find((x: any) => x.id === s.id);
                return (
                  <li key={i} className="relative">
                    <span className={`absolute -left-[26px] top-1 size-3 rounded-full ring-4 ring-white ${r ? (r.skipped ? 'bg-slate-300' : r.ok ? 'bg-emerald-500' : 'bg-red-500') : 'bg-brand-500'}`} />
                    <p className="text-sm font-medium text-slate-900">{s.id} {s.when && <Badge className="ml-1">conditional</Badge>}</p>
                    <p className="font-mono text-xs text-slate-500"><span className="text-brand-600">{s.service}</span> {s.method} {s.path}</p>
                    {r && <p className="mt-1 text-xs text-slate-500">{r.skipped ? 'skipped' : `${r.status ?? 'error'} · ${fmtMs(r.latencyMs)}`}{r.error && <span className="text-red-600"> · {r.error}</span>}</p>}
                  </li>
                );
              })}
              <li className="text-xs text-slate-500"><span className="absolute -left-1.5 size-3 rounded-full bg-slate-300" />Response</li>
            </ol>
          </Card>
          {!isNew && write && (
            <Card title="Test run" description="Runs the saved version against your live services." actions={<Button size="sm" onClick={run} loading={running} icon={<Play className="size-3.5" />}>Run</Button>}>
              <Field label="Input (query, body, headers)"><Textarea rows={6} className="font-mono text-xs" value={input} onChange={(e) => setInput(e.target.value)} /></Field>
              {result && (
                <div className="mt-4 space-y-3">
                  <div className="flex items-center gap-2 text-sm">
                    {result.status === 200 ? <CheckCircle2 className="size-4 text-emerald-500" /> : <XCircle className="size-4 text-red-500" />}
                    <span className="font-medium">HTTP {result.status}</span>
                    <span className="text-slate-500">in {fmtMs(result.latencyMs)}</span>
                    {result.steps.some((s: any) => s.skipped) && <span className="flex items-center gap-1 text-xs text-slate-500"><CircleSlash className="size-3" /> some steps skipped</span>}
                  </div>
                  <CodeBlock code={JSON.stringify(result.body, null, 2)} maxHeight={320} />
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
      <ConfirmModal open={confirm} onClose={() => setConfirm(false)} title="Delete flow?" description="Consumers calling this flow will receive 404 responses." confirmLabel="Delete" onConfirm={async () => { await del(`/flows/${id}`); qc.invalidateQueries({ queryKey: ['flows'] }); navigate('/app/flows'); }} />
    </>
  );
}
