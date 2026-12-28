import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Inbox, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { del, get, patch, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtNumber, timeAgo } from '../../lib/format';
import { Badge, Button, Card, CodeBlock, CopyButton, EmptyState, ErrorState, Field, Input, Loading, Modal, PageHeader, Select, Toggle, notifyError } from '../../components/ui';

function CreateSource({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState({ name: '', eventType: '', verifyType: 'none', verifyHeader: '', verifySecret: '' });
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await post('/sources', { ...v, verifyHeader: v.verifyHeader || null, verifySecret: v.verifySecret || null });
      qc.invalidateQueries({ queryKey: ['sources'] });
      toast.success('Source created');
      onClose();
    } catch (err) {
      notifyError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="New inbound source" description="Receive webhooks from a third party and fan them out as events." size="lg">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input required autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Card processor" /></Field>
          <Field label="Emit as event type"><Input required className="font-mono" value={v.eventType} onChange={(e) => setV({ ...v, eventType: e.target.value })} placeholder="processor.event" /></Field>
        </div>
        <Field label="Signature verification">
          <Select value={v.verifyType} onChange={(e) => setV({ ...v, verifyType: e.target.value })}>
            <option value="none">None</option>
            <option value="hmac_sha256_hex">HMAC-SHA256 (hex)</option>
            <option value="hmac_sha256_base64">HMAC-SHA256 (base64)</option>
            <option value="shared_secret">Shared secret header</option>
          </Select>
        </Field>
        {v.verifyType !== 'none' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Signature header"><Input required value={v.verifyHeader} onChange={(e) => setV({ ...v, verifyHeader: e.target.value })} placeholder="x-signature" /></Field>
            <Field label="Secret"><Input required type="password" value={v.verifySecret} onChange={(e) => setV({ ...v, verifySecret: e.target.value })} /></Field>
          </div>
        )}
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={loading}>Create source</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Sources() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['sources'], queryFn: () => get('/sources') });
  const write = can('developer');

  return (
    <>
      <PageHeader
        title="Inbound sources"
        description="Unique ingest URLs for third-party webhooks such as payment processors, carriers and CRMs. NexusAPI verifies each request and fans it out to your endpoints, with retries."
        actions={write && <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>New source</Button>}
      />
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : q.data.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Inbox className="size-6" />}
            title="No inbound sources"
            description="Point a provider’s webhook settings at a NexusAPI source URL to verify, normalize and route their events."
            action={write && <Button onClick={() => setOpen(true)}>New source</Button>}
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {q.data.data.map((s: any) => (
            <Card
              key={s.id}
              title={s.name}
              description={<>Emits <code className="font-mono">{s.eventType}</code></>}
              actions={<Badge tone={s.enabled ? 'green' : 'gray'} dot>{s.enabled ? 'Receiving' : 'Paused'}</Badge>}
            >
              <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 ring-1 ring-slate-200">
                <code className="min-w-0 flex-1 truncate font-mono text-xs">{s.ingestUrl}</code>
                <CopyButton value={s.ingestUrl} />
              </div>
              <div className="mt-4 grid grid-cols-3 gap-3 text-sm">
                <div><p className="text-xs text-slate-500">Verification</p><p className="font-medium capitalize">{s.verifyType === 'none' ? 'None' : s.verifyType.replace(/_/g, ' ')}</p></div>
                <div><p className="text-xs text-slate-500">Received</p><p className="font-medium tabular-nums">{fmtNumber(s.receivedCount)}</p></div>
                <div><p className="text-xs text-slate-500">Last event</p><p className="font-medium">{timeAgo(s.lastReceivedAt)}</p></div>
              </div>
              <details className="mt-4">
                <summary className="cursor-pointer text-xs text-slate-500">Test with curl</summary>
                <CodeBlock className="mt-2" code={`curl -X POST ${s.ingestUrl} \\\n  -H "content-type: application/json" \\\n  -d '{"type":"test","id":"evt_1"}'`} />
              </details>
              {write && (
                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4">
                  <Toggle
                    checked={s.enabled}
                    onChange={async (v) => {
                      await patch(`/sources/${s.id}`, { enabled: v });
                      qc.invalidateQueries({ queryKey: ['sources'] });
                    }}
                    label="Enabled"
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 hover:bg-red-50"
                    onClick={async () => {
                      await del(`/sources/${s.id}`);
                      qc.invalidateQueries({ queryKey: ['sources'] });
                      toast.success('Source deleted');
                    }}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      {open && <CreateSource onClose={() => setOpen(false)} />}
    </>
  );
}
