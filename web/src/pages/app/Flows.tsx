import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Plus, Workflow } from 'lucide-react';
import { get } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { timeAgo } from '../../lib/format';
import { Badge, Button, Card, CopyButton, EmptyState, ErrorState, Loading, MethodBadge, PageHeader } from '../../components/ui';

export default function Flows() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['flows'], queryFn: () => get('/flows') });
  const newBtn = can('developer') && <Link to="/app/flows/new"><Button icon={<Plus className="size-4" />}>New flow</Button></Link>;
  return (
    <>
      <PageHeader title="Flows" description="Orchestrate multi-step workflows across your services and expose them as a single API endpoint." actions={newBtn} />
      {q.isLoading ? <Loading /> : q.isError ? <ErrorState error={q.error} /> : q.data.data.length === 0 ? (
        <Card><EmptyState icon={<Workflow className="size-6" />} title="No flows yet" description="Combine calls such as “verify identity, then create charge” into one endpoint with templated inputs and conditional steps." action={newBtn} /></Card>
      ) : (
        <div className="space-y-3">
          {q.data.data.map((f: any) => (
            <Link key={f.id} to={`/app/flows/${f.id}`} className="group block rounded-xl bg-white p-5 shadow-xs ring-1 ring-slate-200 transition hover:ring-brand-200">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <MethodBadge method={f.method} />
                    <h3 className="font-semibold text-slate-900 group-hover:text-brand-700">{f.name}</h3>
                    {!f.enabled && <Badge>Disabled</Badge>}
                  </div>
                  <p className="mt-1.5 text-sm text-slate-600">{f.description}</p>
                </div>
                <span className="text-xs text-slate-400">Updated {timeAgo(f.updatedAt)}</span>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                {f.steps.map((s: any, i: number) => (
                  <span key={s.id} className="flex items-center gap-1.5">
                    <span className="rounded-md bg-slate-50 px-2 py-1 font-mono text-xs text-slate-700 ring-1 ring-slate-200">
                      <span className="text-brand-600">{s.service}</span> {s.method} {s.path.length > 32 ? s.path.slice(0, 32) + '…' : s.path}
                    </span>
                    {i < f.steps.length - 1 && <ArrowRight className="size-3.5 text-slate-300" />}
                  </span>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-1 text-xs text-slate-500" onClick={(e) => e.preventDefault()}>
                <code className="truncate font-mono">{f.url}</code>
                <CopyButton value={f.url} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
