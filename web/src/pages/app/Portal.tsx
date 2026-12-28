import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { get, patch } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Card, CopyButton, ErrorState, Field, Input, Loading, PageHeader, Textarea, Toggle, notifyError } from '../../components/ui';

export default function Portal() {
  const { can, org } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal'], queryFn: () => get('/portal') });
  const [v, setV] = useState({ enabled: true, title: '', description: '', accent: '#6366f1', supportUrl: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (q.data) setV({ ...q.data.portal, supportUrl: q.data.portal.supportUrl ?? '' });
  }, [q.data]);

  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} />;
  const admin = can('admin');
  const url = q.data.portal.url;
  const specUrl = `${window.location.origin}/api/public/portal/${org?.slug}/openapi.json`;

  const save = async () => {
    setSaving(true);
    try {
      await patch('/portal', { ...v, supportUrl: v.supportUrl || null });
      qc.invalidateQueries({ queryKey: ['portal'] });
      toast.success('Portal updated');
    } catch (err) {
      notifyError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Developer portal"
        description="A branded, public documentation site for your APIs, flows and webhook events. It updates automatically as you change services."
        actions={<a href={url} target="_blank" rel="noreferrer"><Button variant="secondary" icon={<ExternalLink className="size-4" />}>Open portal</Button></a>}
      />
      <div className="grid gap-6 xl:grid-cols-5">
        <div className="space-y-6 xl:col-span-3">
          <Card title="Branding & content">
            <div className="space-y-4">
              <Toggle disabled={!admin} checked={v.enabled} onChange={(x) => setV({ ...v, enabled: x })} label="Portal is publicly accessible" />
              <Field label="Title"><Input disabled={!admin} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
              <Field label="Introduction"><Textarea disabled={!admin} rows={4} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Accent color">
                  <div className="flex gap-2">
                    <input type="color" disabled={!admin} value={v.accent} onChange={(e) => setV({ ...v, accent: e.target.value })} className="h-9 w-12 cursor-pointer rounded-lg ring-1 ring-slate-300" />
                    <Input disabled={!admin} value={v.accent} onChange={(e) => setV({ ...v, accent: e.target.value })} className="font-mono" />
                  </div>
                </Field>
                <Field label="Support URL"><Input disabled={!admin} type="url" value={v.supportUrl} onChange={(e) => setV({ ...v, supportUrl: e.target.value })} placeholder="https://support.example.com" /></Field>
              </div>
              {admin && <div className="flex justify-end"><Button onClick={save} loading={saving}>Save changes</Button></div>}
            </div>
          </Card>
        </div>
        <div className="space-y-6 xl:col-span-2">
          <Card title="Links">
            <div className="space-y-3 text-sm">
              {[['Portal URL', url], ['OpenAPI 3.1 spec', specUrl]].map(([label, link]) => (
                <div key={label}>
                  <p className="mb-1 text-xs text-slate-500">{label}</p>
                  <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 ring-1 ring-slate-200">
                    <code className="min-w-0 flex-1 truncate font-mono text-xs">{link}</code>
                    <CopyButton value={link} />
                  </div>
                </div>
              ))}
            </div>
          </Card>
          <Card title="Preview">
            <div className="overflow-hidden rounded-lg ring-1 ring-slate-200">
              <div className="p-5 text-white" style={{ background: `linear-gradient(135deg, ${v.accent}, #0b0b1f)` }}>
                <p className="text-xs opacity-75">{org?.name}</p>
                <p className="mt-1 text-lg font-semibold">{v.title}</p>
                <p className="mt-2 line-clamp-3 text-xs opacity-80">{v.description}</p>
              </div>
              <div className="space-y-2 p-4">
                {['Authentication', 'API reference', 'Webhook events'].map((s) => (
                  <div key={s} className="flex items-center gap-2 text-xs text-slate-600"><span className="size-1.5 rounded-full" style={{ background: v.accent }} />{s}</div>
                ))}
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-500">Only services marked “Show in developer portal” appear publicly. Upstream URLs and credentials are never exposed.</p>
          </Card>
        </div>
      </div>
    </>
  );
}
