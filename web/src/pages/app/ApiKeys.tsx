import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { del, get, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, fmtNumber, timeAgo } from '../../lib/format';
import { Badge, Button, Card, Checkbox, ConfirmModal, EmptyState, ErrorState, Field, Input, Loading, Modal, PageHeader, SecretReveal, Select, Table, Td, Th, notifyError } from '../../components/ui';

const SCOPES = [
  { id: 'gateway', label: 'Gateway', description: 'Call services and flows through /gw' },
  { id: 'events', label: 'Publish events', description: 'Send webhook events via the API' },
  { id: 'read', label: 'Read', description: 'Read resources through the management API' },
  { id: 'write', label: 'Write', description: 'Create and modify services, webhooks and monitors' },
  { id: 'admin', label: 'Admin', description: 'Full management access, including keys' },
];

function CreateKey({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const services = useQuery({ queryKey: ['services'], queryFn: () => get('/services') });
  const [name, setName] = useState('');
  const [env, setEnv] = useState('live');
  const [scopes, setScopes] = useState<string[]>(['gateway']);
  const [rate, setRate] = useState('');
  const [expires, setExpires] = useState('');
  const [allowed, setAllowed] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await post('/api-keys', { name, environment: env, scopes, rateLimitPerMin: rate ? Number(rate) : null, expiresInDays: expires ? Number(expires) : null, allowedServices: allowed.length ? allowed : null });
      setSecret(res.secret);
      qc.invalidateQueries({ queryKey: ['keys'] });
    } catch (err) {
      notifyError(err);
    } finally {
      setLoading(false);
    }
  };

  if (secret)
    return (
      <Modal open onClose={onClose} title="API key created" footer={<Button onClick={onClose}>Done</Button>}>
        <SecretReveal secret={secret} note="Copy this key now. For your security it will not be shown again." />
      </Modal>
    );

  return (
    <Modal open onClose={onClose} title="Create API key" size="lg">
      <form onSubmit={submit} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
          <Field label="Name"><Input required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Production backend" /></Field>
          <Field label="Environment"><Select value={env} onChange={(e) => setEnv(e.target.value)}><option value="live">Live</option><option value="test">Test</option></Select></Field>
        </div>
        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">Scopes</p>
          <div className="grid gap-1 sm:grid-cols-2">
            {SCOPES.map((s) => <Checkbox key={s.id} label={s.label} description={s.description} checked={scopes.includes(s.id)} onChange={(v) => setScopes(v ? [...scopes, s.id] : scopes.filter((x) => x !== s.id))} />)}
          </div>
        </div>
        {scopes.includes('gateway') && (services.data?.data.length ?? 0) > 0 && (
          <div>
            <p className="mb-1 text-sm font-medium text-slate-700">Service access <span className="font-normal text-slate-400">(none selected = all services)</span></p>
            <div className="flex flex-wrap gap-2">
              {services.data.data.map((s: any) => (
                <button type="button" key={s.id} onClick={() => setAllowed(allowed.includes(s.id) ? allowed.filter((x) => x !== s.id) : [...allowed, s.id])} className={`rounded-md px-2.5 py-1 text-xs font-medium ring-1 ${allowed.includes(s.id) ? 'bg-brand-50 text-brand-700 ring-brand-300' : 'text-slate-600 ring-slate-200 hover:bg-slate-50'}`}>
                  {s.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Rate limit (requests / min)"><Input type="number" min={1} value={rate} onChange={(e) => setRate(e.target.value)} placeholder="Unlimited" /></Field>
          <Field label="Expires in (days)"><Input type="number" min={1} value={expires} onChange={(e) => setExpires(e.target.value)} placeholder="Never" /></Field>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={loading} disabled={!scopes.length}>Create key</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function ApiKeys() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [revoke, setRevoke] = useState<any>(null);
  const [rolled, setRolled] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['keys'], queryFn: () => get('/api-keys'), enabled: can('admin') });

  if (!can('admin')) return <><PageHeader title="API keys" /><Card><p className="text-sm text-slate-500">Only admins and owners can manage API keys.</p></Card></>;

  return (
    <>
      <PageHeader title="API keys" description="Credentials for consumers of your gateway and for automating NexusAPI itself. Keys are hashed; secrets are shown once." actions={<Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>Create key</Button>} />
      {q.isLoading ? <Loading /> : q.isError ? <ErrorState error={q.error} /> : q.data.data.length === 0 ? (
        <Card><EmptyState icon={<KeyRound className="size-6" />} title="No API keys" description="Create a key with the gateway scope to start calling your services." action={<Button onClick={() => setCreating(true)}>Create key</Button>} /></Card>
      ) : (
        <Card padded={false}>
          <Table>
            <thead><tr><Th>Name</Th><Th>Key</Th><Th>Scopes</Th><Th>Limits</Th><Th>Last used</Th><Th>Created</Th><Th /></tr></thead>
            <tbody>
              {q.data.data.map((k: any) => (
                <tr key={k.id} className={k.revokedAt ? 'opacity-50' : ''}>
                  <Td>
                    <p className="font-medium text-slate-900">{k.name}</p>
                    <div className="mt-0.5 flex gap-1">
                      <Badge tone={k.environment === 'live' ? 'green' : 'yellow'}>{k.environment}</Badge>
                      {k.revokedAt && <Badge tone="red">revoked</Badge>}
                      {k.expiresAt && !k.revokedAt && <Badge tone={k.expiresAt < Date.now() ? 'red' : 'gray'}>expires {fmtDate(k.expiresAt)}</Badge>}
                    </div>
                  </Td>
                  <Td><code className="font-mono text-xs text-slate-600">{k.prefix}••••••••</code></Td>
                  <Td><div className="flex flex-wrap gap-1">{k.scopes.map((s: string) => <Badge key={s} tone="brand">{s}</Badge>)}</div></Td>
                  <Td className="text-xs text-slate-500">{k.rateLimitPerMin ? `${fmtNumber(k.rateLimitPerMin)}/min` : 'No limit'}{k.allowedServices && <div>{k.allowedServices.length} service(s)</div>}</Td>
                  <Td className="text-xs text-slate-500">{timeAgo(k.lastUsedAt)}</Td>
                  <Td className="text-xs text-slate-500">{fmtDate(k.createdAt)}</Td>
                  <Td className="text-right whitespace-nowrap">
                    {!k.revokedAt && (
                      <>
                        <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={async () => { try { const r = await post(`/api-keys/${k.id}/roll`); setRolled(r.secret); qc.invalidateQueries({ queryKey: ['keys'] }); } catch (e) { notifyError(e); } }}>Roll</Button>
                        <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => setRevoke(k)}>Revoke</Button>
                      </>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {creating && <CreateKey onClose={() => setCreating(false)} />}
      <Modal open={!!rolled} onClose={() => setRolled(null)} title="Key rolled" footer={<Button onClick={() => setRolled(null)}>Done</Button>}>
        <SecretReveal secret={rolled ?? ''} note="The previous secret stopped working immediately. Update your integration with this new key." />
      </Modal>
      <ConfirmModal open={!!revoke} onClose={() => setRevoke(null)} title={`Revoke “${revoke?.name}”?`} description="Requests using this key will be rejected immediately. This cannot be undone." confirmLabel="Revoke key" onConfirm={async () => { await del(`/api-keys/${revoke.id}`); setRevoke(null); qc.invalidateQueries({ queryKey: ['keys'] }); toast.success('Key revoked'); }} />
    </>
  );
}
