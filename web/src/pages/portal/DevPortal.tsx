import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { FileJson, LifeBuoy } from 'lucide-react';
import clsx from 'clsx';
import { get } from '../../lib/api';
import { CodeBlock, Loading, MethodBadge } from '../../components/ui';
import { LogoMark } from '../../components/Logo';

type Lang = 'curl' | 'node' | 'python';

function snippet(lang: Lang, method: string, url: string, body?: string | null) {
  const m = method === 'ANY' ? 'GET' : method;
  const hasBody = body && m !== 'GET';
  if (lang === 'curl') return `curl -X ${m} "${url}" \\\n  -H "x-api-key: $NEXUS_API_KEY"${hasBody ? ` \\\n  -H "content-type: application/json" \\\n  -d '${body!.replace(/\n\s*/g, ' ')}'` : ''}`;
  if (lang === 'node')
    return `const res = await fetch("${url}", {\n  method: "${m}",\n  headers: {\n    "x-api-key": process.env.NEXUS_API_KEY,${hasBody ? '\n    "content-type": "application/json",' : ''}\n  },${hasBody ? `\n  body: JSON.stringify(${body!.replace(/\n/g, '\n  ')}),` : ''}\n});\nconst data = await res.json();`;
  return `import os, requests\n\nres = requests.${m.toLowerCase()}(\n    "${url}",\n    headers={"x-api-key": os.environ["NEXUS_API_KEY"]},${hasBody ? `\n    json=${body!.replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None').replace(/\n/g, '\n    ')},` : ''}\n)\nprint(res.json())`;
}

export default function DevPortal() {
  const { slug } = useParams();
  const [lang, setLang] = useState<Lang>('curl');
  const q = useQuery({ queryKey: ['portal-public', slug], queryFn: () => get(`/api/public/portal/${slug}`), retry: false });

  if (q.isLoading) return <Loading />;
  if (q.isError)
    return (
      <div className="flex min-h-screen flex-col items-center justify-center p-6 text-center">
        <h1 className="text-xl font-semibold">Developer portal not found</h1>
        <p className="mt-2 text-sm text-slate-500">This portal doesn’t exist or isn’t public.</p>
      </div>
    );
  const { portal, services, flows, eventTypes, gatewayBase } = q.data;
  const accent = portal.accent;

  const nav = [
    { id: 'intro', label: 'Introduction' },
    { id: 'auth', label: 'Authentication' },
    ...services.map((s: any) => ({ id: `svc-${s.slug}`, label: s.name })),
    ...(flows.length ? [{ id: 'flows', label: 'Flows' }] : []),
    ...(eventTypes.length ? [{ id: 'webhooks', label: 'Webhook events' }] : []),
    { id: 'errors', label: 'Errors & limits' },
  ];

  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center rounded-md text-sm font-bold text-white" style={{ background: accent }}>{portal.name.slice(0, 1)}</span>
            <span className="font-semibold">{portal.title}</span>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <a href={`/api/public/portal/${slug}/openapi.json`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-slate-600 hover:text-slate-900"><FileJson className="size-4" /> OpenAPI</a>
            {portal.supportUrl && <a href={portal.supportUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-slate-600 hover:text-slate-900"><LifeBuoy className="size-4" /> Support</a>}
          </div>
        </div>
      </header>
      <div className="mx-auto flex max-w-7xl gap-10 px-6">
        <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-56 shrink-0 overflow-y-auto py-8 lg:block">
          <nav className="space-y-0.5">
            {nav.map((n) => (
              <a key={n.id} href={`#${n.id}`} className="block rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 hover:text-slate-900">{n.label}</a>
            ))}
          </nav>
        </aside>
        <main className="min-w-0 flex-1 py-10">
          <section id="intro" className="scroll-mt-20">
            <div className="rounded-2xl p-8 text-white" style={{ background: `linear-gradient(135deg, ${accent}, #0b0b1f)` }}>
              <p className="text-sm opacity-75">{portal.name}</p>
              <h1 className="mt-1 text-3xl font-semibold tracking-tight">{portal.title}</h1>
              <p className="mt-3 max-w-2xl leading-relaxed opacity-90">{portal.description}</p>
              <div className="mt-6 inline-flex items-center gap-2 rounded-lg bg-black/25 px-3 py-2 font-mono text-sm">Base URL: {gatewayBase}</div>
            </div>
          </section>

          <section id="auth" className="mt-14 scroll-mt-20">
            <h2 className="text-xl font-semibold">Authentication</h2>
            <p className="mt-3 text-slate-600">
              Authenticate every request with your API key, sent in the <code className="rounded bg-slate-100 px-1 font-mono text-sm">x-api-key</code> header or as a bearer token. Keep keys secret and never ship them in client-side code.
            </p>
            <CodeBlock className="mt-4" code={`curl ${gatewayBase}/... \\\n  -H "Authorization: Bearer nx_live_your_key"`} />
          </section>

          <div className="mt-14 flex items-center justify-between">
            <h2 className="text-xl font-semibold">API reference</h2>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
              {(['curl', 'node', 'python'] as Lang[]).map((l) => (
                <button key={l} onClick={() => setLang(l)} className={clsx('rounded-md px-3 py-1 text-xs font-medium', lang === l ? 'bg-white shadow-sm' : 'text-slate-600')}>{l}</button>
              ))}
            </div>
          </div>
          {services.length === 0 && <p className="mt-4 text-sm text-slate-500">No public APIs have been published yet.</p>}
          {services.map((s: any) => (
            <section key={s.slug} id={`svc-${s.slug}`} className="mt-8 scroll-mt-20 rounded-2xl ring-1 ring-slate-200">
              <div className="border-b border-slate-100 p-6">
                <h3 className="text-lg font-semibold">{s.name}</h3>
                {s.description && <p className="mt-1 text-sm text-slate-600">{s.description}</p>}
                <p className="mt-3 font-mono text-xs text-slate-500">{s.baseUrl}{s.rateLimitPerMin && ` · ${s.rateLimitPerMin} req/min`}</p>
              </div>
              <div className="divide-y divide-slate-100">
                {s.routes.length === 0 && <p className="p-6 text-sm text-slate-500">All paths under the base URL are available.</p>}
                {s.routes.map((r: any) => (
                  <div key={r.method + r.path} className="grid gap-6 p-6 xl:grid-cols-2">
                    <div>
                      <div className="flex items-center gap-2"><MethodBadge method={r.method} /><code className="font-mono text-sm font-medium">{r.path}</code></div>
                      {r.summary && <p className="mt-2 font-medium text-slate-800">{r.summary}</p>}
                      {r.description && <p className="mt-1 text-sm text-slate-600">{r.description}</p>}
                      {r.responseExample && (
                        <>
                          <p className="mt-4 text-xs font-medium tracking-wide text-slate-500 uppercase">Example response</p>
                          <CodeBlock className="mt-2" code={r.responseExample} maxHeight={220} />
                        </>
                      )}
                    </div>
                    <CodeBlock language={lang} code={snippet(lang, r.method, s.baseUrl + r.path.replace(/:(\w+)/g, '{$1}'), r.requestExample)} />
                  </div>
                ))}
              </div>
            </section>
          ))}

          {flows.length > 0 && (
            <section id="flows" className="mt-14 scroll-mt-20">
              <h2 className="text-xl font-semibold">Flows</h2>
              <p className="mt-2 text-slate-600">Composite endpoints that combine several operations into a single call.</p>
              <div className="mt-4 space-y-3">
                {flows.map((f: any) => (
                  <div key={f.slug} className="rounded-xl p-5 ring-1 ring-slate-200">
                    <div className="flex items-center gap-2"><MethodBadge method={f.method} /><span className="font-semibold">{f.name}</span></div>
                    <p className="mt-1 text-sm text-slate-600">{f.description}</p>
                    <code className="mt-2 block font-mono text-xs text-slate-500">{f.url}</code>
                  </div>
                ))}
              </div>
            </section>
          )}

          {eventTypes.length > 0 && (
            <section id="webhooks" className="mt-14 scroll-mt-20">
              <h2 className="text-xl font-semibold">Webhook events</h2>
              <p className="mt-2 text-slate-600">
                Webhooks are signed using the Standard Webhooks specification. Verify the <code className="font-mono text-sm">webhook-signature</code> header with your endpoint’s signing secret.
              </p>
              <div className="mt-4 space-y-3">
                {eventTypes.map((t: any) => (
                  <details key={t.name} className="group rounded-xl ring-1 ring-slate-200">
                    <summary className="flex cursor-pointer items-center justify-between p-4">
                      <span><code className="font-mono text-sm font-medium">{t.name}</code><span className="ml-3 text-sm text-slate-500">{t.description}</span></span>
                      <span className="text-xs text-slate-400 group-open:hidden">Show payload</span>
                    </summary>
                    {t.example && <div className="px-4 pb-4"><CodeBlock code={JSON.stringify({ id: 'msg_…', type: t.name, created_at: '2026-01-01T00:00:00.000Z', data: t.example }, null, 2)} /></div>}
                  </details>
                ))}
              </div>
            </section>
          )}

          <section id="errors" className="mt-14 scroll-mt-20">
            <h2 className="text-xl font-semibold">Errors &amp; limits</h2>
            <p className="mt-2 text-slate-600">
              Errors return JSON as <code className="font-mono text-sm">{'{ "error": { "code", "message", "requestId" } }'}</code>. Rate-limited responses (429) include <code className="font-mono text-sm">retry-after</code> and <code className="font-mono text-sm">x-ratelimit-*</code> headers. Quote the <code className="font-mono text-sm">x-nexus-request-id</code> header when you contact support.
            </p>
          </section>

          <footer className="mt-20 flex items-center gap-2 border-t border-slate-200 pt-6 text-xs text-slate-400">
            <LogoMark className="size-4" /> Powered by NexusAPI
          </footer>
        </main>
      </div>
    </div>
  );
}
