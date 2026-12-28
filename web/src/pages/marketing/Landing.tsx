import { Link } from 'react-router-dom';
import {
  Activity, ArrowRight, BookOpen, Boxes, Building2, CheckCircle2, KeyRound, Landmark, Lock, ShieldCheck,
  ShoppingCart, Sparkles, Webhook, Workflow, Zap, Cloud,
} from 'lucide-react';

const features = [
  { icon: Boxes, title: 'API Gateway', body: 'Put every internal and third-party API behind one secure endpoint. Credential injection, retries, timeouts, route allow-lists and per-key rate limits.' },
  { icon: Workflow, title: 'Flow orchestration', body: 'Compose multi-step workflows across services: KYC then charge, or fetch and merge. Declarative steps with templating and conditional logic.' },
  { icon: Webhook, title: 'Webhooks as a service', body: 'Send signed, retried, idempotent webhooks to your customers. Fan-out by event type, delivery logs, replay and auto-recovery.' },
  { icon: Activity, title: 'Integration monitoring', body: 'Request analytics, p95 latency, error budgets and uptime checks with incidents. Alerts flow straight into your webhooks.' },
  { icon: KeyRound, title: 'Authentication & keys', body: 'Scoped API keys with service allow-lists, expiry, rolling and revocation. Hashed at rest, audit-logged, and enforced at the edge.' },
  { icon: BookOpen, title: 'Developer portal', body: 'A branded public portal with an auto-generated OpenAPI 3.1 spec, code samples and an event catalogue, kept in sync automatically.' },
];

const solutions = [
  { icon: Landmark, title: 'Fintech', body: 'Orchestrate KYC, ledgers, card processors and payouts. Signed webhooks and full audit trails for compliance reviews.' },
  { icon: Cloud, title: 'SaaS platforms', body: 'Ship a public API and webhooks to your customers in days, with usage analytics per consumer out of the box.' },
  { icon: ShoppingCart, title: 'E-commerce', body: 'Connect storefronts, inventory, logistics and payments. Absorb third-party flakiness with retries and monitoring.' },
  { icon: Building2, title: 'Enterprise IT', body: 'Unify fragmented internal systems behind governed APIs with RBAC, SSO-ready teams and dedicated deployments.' },
];

const curl = `$ curl https://api.nexusapi.dev/gw/acme-pay/flows/onboard-and-charge \\
    -H "x-api-key: nx_live_••••••••" \\
    -d '{"customer":"cus_1002","amount":900}'

{
  "kyc":    { "result": "clear", "score": 0.97 },
  "charge": { "id": "ch_mxuhg8pz", "status": "succeeded" }
}`;

export default function Landing() {
  return (
    <div>
      {/* Hero */}
      <section className="relative overflow-hidden bg-ink-950 text-white">
        <div className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />
        <div className="glow absolute inset-x-0 top-0 h-[600px]" />
        <div className="relative mx-auto grid max-w-7xl gap-14 px-6 pt-20 pb-24 lg:grid-cols-2 lg:pt-28">
          <div>
            <Link to="/docs" className="inline-flex items-center gap-2 rounded-full bg-white/5 px-3 py-1 text-xs text-brand-200 ring-1 ring-white/10 hover:bg-white/10">
              <Sparkles className="size-3.5" /> New: declarative Flow orchestration <ArrowRight className="size-3" />
            </Link>
            <h1 className="mt-6 text-4xl font-semibold tracking-tight sm:text-6xl">
              The integration layer for <span className="bg-gradient-to-r from-brand-300 to-fuchsia-300 bg-clip-text text-transparent">connected businesses</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-300">
              NexusAPI unifies API orchestration, webhook delivery, monitoring, authentication and developer portals in one platform, so your team ships integrations instead of maintaining glue code.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/signup" className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-5 py-3 text-sm font-medium shadow-lg shadow-brand-500/30 hover:bg-brand-400">
                Start building free <ArrowRight className="size-4" />
              </Link>
              <Link to="/pricing" className="rounded-lg bg-white/5 px-5 py-3 text-sm font-medium ring-1 ring-white/15 hover:bg-white/10">
                View pricing
              </Link>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-400">
              {['50k requests free every month', 'No credit card required', 'Production-ready in minutes'].map((t) => (
                <span key={t} className="flex items-center gap-1.5">
                  <CheckCircle2 className="size-4 text-emerald-400" /> {t}
                </span>
              ))}
            </div>
          </div>
          <div className="relative">
            <div className="absolute -inset-4 rounded-3xl bg-gradient-to-tr from-brand-500/20 to-fuchsia-500/10 blur-2xl" />
            <div className="relative overflow-hidden rounded-2xl bg-ink-900/90 ring-1 ring-white/10">
              <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-3">
                <span className="size-2.5 rounded-full bg-red-400/70" />
                <span className="size-2.5 rounded-full bg-amber-400/70" />
                <span className="size-2.5 rounded-full bg-emerald-400/70" />
                <span className="ml-3 font-mono text-xs text-slate-500">terminal</span>
              </div>
              <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-relaxed text-slate-300">{curl}</pre>
              <div className="border-t border-white/10 p-5">
                <p className="mb-3 text-xs font-medium tracking-wider text-slate-500 uppercase">Live webhook deliveries</p>
                <div className="space-y-2 font-mono text-xs">
                  {[
                    ['payment.succeeded', 'ledger.acme.io', '200', '38ms'],
                    ['customer.created', 'crm.acme.io', '200', '61ms'],
                    ['payment.failed', 'risk.acme.io', '503 → retry in 30s', '—'],
                    ['invoice.paid', 'ledger.acme.io', '200', '44ms'],
                  ].map(([evt, host, status, ms]) => (
                    <div key={evt + host} className="flex items-center justify-between gap-3 rounded-md bg-white/[0.03] px-3 py-2">
                      <span className="text-brand-200">{evt}</span>
                      <span className="hidden text-slate-500 sm:inline">{host}</span>
                      <span className={status.startsWith('2') ? 'text-emerald-400' : 'text-amber-400'}>{status}</span>
                      <span className="w-10 text-right text-slate-500">{ms}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Problem */}
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto grid max-w-7xl gap-10 px-6 py-20 lg:grid-cols-3">
          <div className="lg:col-span-1">
            <p className="text-sm font-semibold text-brand-600">The problem</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight">Integrations are where engineering time goes to die</h2>
          </div>
          <div className="grid gap-6 sm:grid-cols-3 lg:col-span-2">
            {[
              ['Fragmented systems', 'Payments, CRM, ERP, logistics and partner APIs, each with its own auth, rate limits and failure modes.'],
              ['Brittle glue code', 'Hand-rolled retries, signature checks and cron jobs, scattered across services nobody wants to own.'],
              ['Zero visibility', 'When a partner integration breaks, you find out from a customer, not from a dashboard.'],
            ].map(([t, b]) => (
              <div key={t} className="rounded-xl bg-slate-50 p-5 ring-1 ring-slate-200">
                <h3 className="font-semibold">{t}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{b}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Platform */}
      <section id="platform" className="scroll-mt-16 bg-slate-50">
        <div className="mx-auto max-w-7xl px-6 py-24">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold text-brand-600">One platform</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Everything between your systems and your customers</h2>
            <p className="mt-4 text-slate-600">Replace six point solutions and a pile of internal tooling with a single control plane and data plane.</p>
          </div>
          <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((f) => (
              <div key={f.title} className="group rounded-2xl bg-white p-6 shadow-xs ring-1 ring-slate-200 transition hover:shadow-md hover:ring-brand-200">
                <div className="flex size-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600 ring-1 ring-brand-100 group-hover:bg-brand-600 group-hover:text-white">
                  <f.icon className="size-5" />
                </div>
                <h3 className="mt-5 font-semibold">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="bg-white">
        <div className="mx-auto grid max-w-7xl items-center gap-14 px-6 py-24 lg:grid-cols-2">
          <div>
            <p className="text-sm font-semibold text-brand-600">How it works</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight">From fragmented to orchestrated in three steps</h2>
            <ol className="mt-8 space-y-6">
              {[
                ['Connect your services', 'Register upstream APIs once. NexusAPI stores their credentials encrypted and injects them at the edge.'],
                ['Compose and expose', 'Publish routes and multi-step flows through a single gateway, protected by scoped API keys.'],
                ['Ship, observe, notify', 'Emit signed webhooks, watch latency and errors live, and get alerted the moment something drifts.'],
              ].map(([t, b], i) => (
                <li key={t} className="flex gap-4">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white">{i + 1}</span>
                  <div>
                    <h3 className="font-semibold">{t}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-slate-600">{b}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <div className="overflow-hidden rounded-2xl bg-ink-900 ring-1 ring-slate-800">
            <div className="border-b border-white/10 px-5 py-3 font-mono text-xs text-slate-500">publish-event.js</div>
            <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-relaxed text-slate-300">{`// Send a webhook to every subscribed customer endpoint
await fetch('https://api.nexusapi.dev/api/v1/webhooks/events', {
  method: 'POST',
  headers: {
    Authorization: \`Bearer \${process.env.NEXUS_KEY}\`,
    'Content-Type': 'application/json',
    'Idempotency-Key': payment.id,
  },
  body: JSON.stringify({
    eventType: 'payment.succeeded',
    payload: { id: payment.id, amount: 5000, currency: 'NGN' },
  }),
});

// NexusAPI signs (Standard Webhooks), delivers,
// retries with backoff and logs every attempt.`}</pre>
          </div>
        </div>
      </section>

      {/* Solutions */}
      <section id="solutions" className="scroll-mt-16 bg-ink-950 text-white">
        <div className="mx-auto max-w-7xl px-6 py-24">
          <div className="max-w-2xl">
            <p className="text-sm font-semibold text-brand-300">Solutions</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Built for teams where integrations are the product</h2>
          </div>
          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {solutions.map((s) => (
              <div key={s.title} className="rounded-2xl bg-white/[0.04] p-6 ring-1 ring-white/10">
                <s.icon className="size-6 text-brand-300" />
                <h3 className="mt-4 font-semibold">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">{s.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Security */}
      <section className="bg-white">
        <div className="mx-auto max-w-7xl px-6 py-24">
          <div className="grid gap-12 lg:grid-cols-2">
            <div>
              <p className="text-sm font-semibold text-brand-600">Security by default</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight">Infrastructure you can put in front of regulators</h2>
              <p className="mt-4 text-slate-600">Every design decision assumes the data passing through is sensitive, because for our customers it is.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                [Lock, 'AES-256-GCM encryption', 'Upstream credentials and webhook secrets are encrypted at rest.'],
                [ShieldCheck, 'SSRF protection', 'Outbound calls to private and metadata networks are blocked.'],
                [KeyRound, 'Hashed API keys', 'Keys are shown once and stored only as SHA-256 hashes.'],
                [Zap, 'Full audit trail', 'Every change records who did it, from where, and when.'],
              ].map(([Icon, t, b]: any) => (
                <div key={t} className="rounded-xl p-5 ring-1 ring-slate-200">
                  <Icon className="size-5 text-brand-600" />
                  <h3 className="mt-3 text-sm font-semibold">{t}</h3>
                  <p className="mt-1 text-sm text-slate-600">{b}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="bg-slate-50 px-6 pb-24">
        <div className="relative mx-auto max-w-5xl overflow-hidden rounded-3xl bg-gradient-to-br from-brand-600 to-brand-800 px-8 py-16 text-center text-white shadow-xl">
          <div className="bg-grid absolute inset-0 opacity-40" />
          <div className="relative">
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Stop writing glue code.</h2>
            <p className="mx-auto mt-4 max-w-xl text-brand-100">Start free with 50,000 requests a month. Pay only for what you use as you grow, or talk to us about enterprise plans.</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link to="/signup" className="rounded-lg bg-white px-5 py-3 text-sm font-medium text-brand-700 hover:bg-brand-50">
                Create free account
              </Link>
              <a href="mailto:sales@nexusapi.dev" className="rounded-lg px-5 py-3 text-sm font-medium ring-1 ring-white/30 hover:bg-white/10">
                Talk to sales
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
