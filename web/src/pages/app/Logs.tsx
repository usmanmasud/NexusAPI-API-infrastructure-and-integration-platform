import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { RefreshCw, ScrollText, Search } from 'lucide-react';
import { get } from '../../lib/api';
import { fmtBytes, fmtDateTime, fmtMs, statusTone } from '../../lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, Input, KV, Loading, MethodBadge, Modal, Mono, PageHeader, Select, Table, Td, Th } from '../../components/ui';

export default function Logs() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [selected, setSelected] = useState<any>(null);
  const filters = {
    status: params.get('status') ?? '',
    targetId: params.get('targetId') ?? '',
    kind: params.get('kind') ?? '',
    method: params.get('method') ?? '',
    search: params.get('search') ?? '',
  };
  const setFilter = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const services = useQuery({ queryKey: ['services'], queryFn: () => get('/services') });
  const q = useInfiniteQuery({
    queryKey: ['logs', filters],
    queryFn: ({ pageParam }) => get('/logs', { ...filters, limit: 50, before: pageParam ?? undefined }),
    initialPageParam: null as number | null,
    getNextPageParam: (last: any) => last.nextCursor,
  });
  const rows = q.data?.pages.flatMap((p: any) => p.data) ?? [];

  return (
    <>
      <PageHeader
        title="Request logs"
        description="Every request through the gateway, flows and the API console. Search by path or request id."
        actions={<Button variant="secondary" icon={<RefreshCw className="size-4" />} onClick={() => q.refetch()} loading={q.isRefetching}>Refresh</Button>}
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <form
          className="relative min-w-60 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            setFilter('search', search);
          }}
        >
          <Search className="absolute top-2.5 left-3 size-4 text-slate-400" />
          <Input className="pl-9" placeholder="Search path or req_… id" value={search} onChange={(e) => setSearch(e.target.value)} />
        </form>
        <Select className="w-auto" value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
          <option value="">All statuses</option>
          <option value="2xx">2xx success</option>
          <option value="3xx">3xx redirect</option>
          <option value="4xx">4xx client error</option>
          <option value="5xx">5xx server error</option>
        </Select>
        <Select className="w-auto" value={filters.targetId} onChange={(e) => setFilter('targetId', e.target.value)}>
          <option value="">All services</option>
          {services.data?.data.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <Select className="w-auto" value={filters.kind} onChange={(e) => setFilter('kind', e.target.value)}>
          <option value="">All sources</option>
          <option value="service">Gateway</option>
          <option value="flow">Flows</option>
          <option value="console">Console</option>
        </Select>
        <Select className="w-auto" value={filters.method} onChange={(e) => setFilter('method', e.target.value)}>
          <option value="">All methods</option>
          {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m}>{m}</option>)}
        </Select>
      </div>
      <Card padded={false}>
        {q.isLoading ? (
          <Loading />
        ) : q.isError ? (
          <div className="p-5"><ErrorState error={q.error} /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<ScrollText className="size-6" />} title="No requests match" description="Send traffic through the gateway, or loosen your filters." />
        ) : (
          <>
            <Table>
              <thead>
                <tr><Th>Time</Th><Th>Status</Th><Th>Method</Th><Th>Path</Th><Th>Consumer</Th><Th className="text-right">Latency</Th></tr>
              </thead>
              <tbody className="font-mono text-[12.5px]">
                {rows.map((l: any) => (
                  <tr key={l.id} onClick={() => setSelected(l)} className="cursor-pointer hover:bg-slate-50">
                    <Td className="whitespace-nowrap text-slate-500">{fmtDateTime(l.createdAt)}</Td>
                    <Td><Badge tone={statusTone(l.status)}>{l.status}</Badge></Td>
                    <Td><MethodBadge method={l.method} /></Td>
                    <Td className="max-w-md truncate text-slate-800">
                      {l.kind !== 'service' && <Badge tone={l.kind === 'flow' ? 'brand' : 'gray'} className="mr-2 font-sans">{l.kind}</Badge>}
                      {l.path}
                    </Td>
                    <Td className="text-slate-500">{l.apiKey?.name ?? (l.kind === 'console' ? 'dashboard' : '—')}</Td>
                    <Td className={`text-right tabular-nums ${l.latencyMs > 1000 ? 'text-amber-600' : 'text-slate-600'}`}>{fmtMs(l.latencyMs)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {q.hasNextPage && (
              <div className="flex justify-center border-t border-slate-100 p-3">
                <Button variant="secondary" size="sm" onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>Load more</Button>
              </div>
            )}
          </>
        )}
      </Card>
      <Modal open={!!selected} onClose={() => setSelected(null)} title="Request details" size="lg">
        {selected && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <MethodBadge method={selected.method} />
              <code className="font-mono text-sm break-all">{selected.path}</code>
              <Badge tone={statusTone(selected.status)}>{selected.status}</Badge>
            </div>
            {selected.error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{selected.error}</div>}
            <KV
              items={[
                ['Request ID', <Mono>{selected.id}</Mono>],
                ['Time', fmtDateTime(selected.createdAt)],
                ['Source', selected.kind],
                ['Target', selected.targetSlug ?? '—'],
                ['Consumer', selected.apiKey ? `${selected.apiKey.name} (${selected.apiKey.prefix}…)` : '—'],
                ['Total latency', fmtMs(selected.latencyMs)],
                ['Upstream latency', fmtMs(selected.upstreamLatencyMs)],
                ['Gateway overhead', selected.upstreamLatencyMs != null ? fmtMs(selected.latencyMs - selected.upstreamLatencyMs) : '—'],
                ['Request size', fmtBytes(selected.reqBytes)],
                ['Response size', fmtBytes(selected.resBytes)],
                ['Client IP', selected.ip ?? '—'],
                ['User agent', selected.userAgent ?? '—'],
              ]}
            />
          </div>
        )}
      </Modal>
    </>
  );
}
