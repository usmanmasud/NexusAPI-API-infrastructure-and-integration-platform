import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, Lock, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { get, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtMs, fmtNumber } from '../../lib/format';
import { Badge, Button, Card, CopyButton, EmptyState, ErrorState, Loading, Modal, PageHeader, notifyError } from '../../components/ui';
import { ServiceForm, emptyService, toPayload } from './ServiceForm';

export default function Services() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['services'], queryFn: () => get('/services') });

  return (
    <>
      <PageHeader
        title="Services"
        description="Upstream APIs exposed through the NexusAPI gateway with credential injection, retries, rate limits and analytics."
        actions={can('developer') && <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>New service</Button>}
      />
      {q.data && (
        <div className="mb-6 flex items-center gap-2 rounded-lg bg-white px-4 py-3 text-sm shadow-xs ring-1 ring-slate-200">
          <span className="text-slate-500">Gateway base URL</span>
          <code className="flex-1 truncate font-mono text-slate-800">{q.data.gatewayBase}/&#123;service&#125;/…</code>
          <CopyButton value={q.data.gatewayBase} />
        </div>
      )}
      {q.isLoading ? <Loading /> : q.isError ? <ErrorState error={q.error} /> : q.data.data.length === 0 ? (
        <Card>
          <EmptyState icon={<Boxes className="size-6" />} title="No services yet" description="Register an upstream API to proxy it through the gateway with authentication, rate limiting and logging." action={can('developer') && <Button onClick={() => setOpen(true)} icon={<Plus className="size-4" />}>Add your first service</Button>} />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {q.data.data.map((s: any) => (
            <Link key={s.id} to={`/app/services/${s.id}`} className="group rounded-xl bg-white p-5 shadow-xs ring-1 ring-slate-200 transition hover:shadow-md hover:ring-brand-200">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate font-semibold text-slate-900 group-hover:text-brand-700">{s.name}</h3>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">/{s.slug}</p>
                </div>
                <div className="flex gap-1.5">
                  {s.authType !== 'none' && <Badge tone="gray"><Lock className="size-3" /> {s.authType}</Badge>}
                  <Badge tone={s.enabled ? 'green' : 'gray'} dot>{s.enabled ? 'Active' : 'Disabled'}</Badge>
                </div>
              </div>
              <p className="mt-3 line-clamp-2 min-h-10 text-sm text-slate-600">{s.description || <span className="text-slate-400">No description</span>}</p>
              <p className="mt-3 truncate font-mono text-xs text-slate-400">{s.baseUrl}</p>
              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-100 pt-4 text-center">
                <div><p className="text-xs text-slate-500">Req (24h)</p><p className="font-semibold tabular-nums">{fmtNumber(s.stats24h.requests)}</p></div>
                <div><p className="text-xs text-slate-500">5xx</p><p className={`font-semibold tabular-nums ${s.stats24h.errors ? 'text-red-600' : ''}`}>{fmtNumber(s.stats24h.errors)}</p></div>
                <div><p className="text-xs text-slate-500">Avg</p><p className="font-semibold tabular-nums">{fmtMs(s.stats24h.avgLatencyMs)}</p></div>
              </div>
              <div className="mt-3 flex gap-2 text-xs text-slate-500">
                <span>{s.routeCount} routes</span>·<span>{s.strictRoutes ? 'Strict routing' : 'Passthrough'}</span>
                {s.rateLimitPerMin && <>·<span>{fmtNumber(s.rateLimitPerMin)}/min</span></>}
              </div>
            </Link>
          ))}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="New service" description="Connect an upstream API to the gateway." size="lg">
        <ServiceForm
          initial={emptyService}
          submitLabel="Create service"
          onCancel={() => setOpen(false)}
          onSubmit={async (v) => {
            try {
              const res = await post('/services', toPayload(v, false));
              await qc.invalidateQueries({ queryKey: ['services'] });
              toast.success('Service created');
              navigate(`/app/services/${res.service.id}`);
            } catch (err) {
              notifyError(err);
            }
          }}
        />
      </Modal>
    </>
  );
}
