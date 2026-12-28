import { CodeBlock } from '../../components/ui';

const sections = [
  { id: 'quickstart', title: 'Quickstart' },
  { id: 'auth', title: 'Authentication' },
  { id: 'gateway', title: 'API gateway' },
  { id: 'flows', title: 'Flows' },
  { id: 'webhooks', title: 'Sending webhooks' },
  { id: 'verify', title: 'Verifying signatures' },
  { id: 'sources', title: 'Inbound sources' },
  { id: 'monitoring', title: 'Monitoring & alerts' },
  { id: 'errors', title: 'Errors & limits' },
  { id: 'api', title: 'API reference' },
];

const H = ({ id, children }: { id: string; children: React.ReactNode }) => (
  <h2 id={id} className="mt-14 scroll-mt-24 border-t border-slate-200 pt-10 text-2xl font-semibold tracking-tight first:mt-0 first:border-0 first:pt-0">
    {children}
  </h2>
);
const P = ({ children }: { children: React.ReactNode }) => <p className="mt-4 leading-relaxed text-slate-600">{children}</p>;
const C = ({ children }: { children: React.ReactNode }) => <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[13px] text-slate-800">{children}</code>;

const reference: [string, string, string][] = [
  ['GET', '/api/v1/services', 'List services'],
  ['POST', '/api/v1/services', 'Create a service'],
  ['POST', '/api/v1/services/:id/routes', 'Add a route'],
  ['GET', '/api/v1/flows', 'List flows'],
  ['POST', '/api/v1/flows/:id/run', 'Test-run a flow'],
  ['POST', '/api/v1/webhooks/events', 'Publish an event (scope: events)'],
  ['GET', '/api/v1/webhooks/events', 'List events'],
  ['GET', '/api/v1/webhooks/endpoints', 'List endpoints'],
  ['POST', '/api/v1/webhooks/endpoints', 'Create an endpoint'],
  ['POST', '/api/v1/webhooks/deliveries/:id/retry', 'Retry a delivery'],
  ['GET', '/api/v1/logs', 'Query request logs'],
  ['GET', '/api/v1/metrics/overview', 'Traffic, latency and webhook metrics'],
  ['GET', '/api/v1/monitors', 'List monitors with uptime'],
  ['GET', '/api/v1/billing', 'Plan, usage and invoice preview'],
  ['GET', '/api/public/portal/:slug/openapi.json', 'OpenAPI 3.1 spec of your public APIs'],
];

export default function Docs() {
  return (
    <div className="mx-auto flex max-w-7xl gap-12 px-6 py-14">
      <aside className="sticky top-24 hidden h-fit w-56 shrink-0 lg:block">
        <p className="text-xs font-semibold tracking-wider text-slate-400 uppercase">Documentation</p>
        <nav className="mt-4 space-y-1">
          {sections.map((s) => (
            <a key={s.id} href={`#${s.id}`} className="block rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              {s.title}
            </a>
          ))}
        </nav>
      </aside>
      <article className="min-w-0 max-w-3xl flex-1">
        <H id="quickstart">Quickstart</H>
        <P>NexusAPI sits between your consumers and your upstream systems. In five minutes you can expose an API through the gateway, protect it with keys and start sending webhooks.</P>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-slate-600">
          <li>Create a free account. An organization is created for you.</li>
          <li>Under <b>Services</b>, register an upstream API: its base URL and the credentials NexusAPI should inject.</li>
          <li>Under <b>API keys</b>, create a key with the <C>gateway</C> scope.</li>
          <li>Call your service through the gateway:</li>
        </ol>
        <CodeBlock className="mt-4" language="bash" code={`curl https://YOUR_HOST/gw/{org-slug}/{service-slug}/customers \\
  -H "x-api-key: nx_live_..."`} />

        <H id="auth">Authentication</H>
        <P>API keys authenticate both gateway traffic and the management API. Send them as <C>x-api-key</C> or <C>Authorization: Bearer</C>. Each key carries scopes:</P>
        <ul className="mt-4 space-y-1.5 text-slate-600">
          <li><C>gateway</C> calls services and flows through <C>/gw</C></li>
          <li><C>events</C> publishes webhook events</li>
          <li><C>read</C> / <C>write</C> read or manage resources through <C>/api/v1</C></li>
          <li><C>admin</C> gives full management access, including keys and team</li>
        </ul>
        <P>Keys can be restricted to specific services, given a per-minute rate limit and an expiry, rolled without downtime, and revoked instantly. Secrets are shown once and stored only as SHA-256 hashes.</P>

        <H id="gateway">API gateway</H>
        <P>Every service is available at <C>/gw/{'{org}'}/{'{service}'}/*path</C>. The gateway does the following:</P>
        <ul className="mt-4 list-disc space-y-1.5 pl-5 text-slate-600">
          <li>validates the consumer key, its scopes and its service allow-list</li>
          <li>enforces per-key and per-service rate limits, returning <C>x-ratelimit-*</C> headers</li>
          <li>blocks paths not declared as routes when <b>strict routes</b> is on</li>
          <li>injects upstream credentials (bearer, basic, header or query) that consumers never see</li>
          <li>applies timeouts and retries idempotent requests on 502/503/504 or network errors</li>
          <li>logs method, path, status, latency and consumer for analytics</li>
        </ul>
        <P>Responses include <C>x-nexus-request-id</C>. You can search for it in Request logs.</P>

        <H id="flows">Flows</H>
        <P>A flow is a declarative, multi-step orchestration exposed at <C>/gw/{'{org}'}/flows/{'{slug}'}</C>. Steps run in order. Each step can reference the request input and the outputs of earlier steps with <C>{'{{ }}'}</C> templates.</P>
        <CodeBlock className="mt-4" language="json" code={`{
  "steps": [
    { "id": "kyc", "service": "kyc", "method": "POST", "path": "/verify",
      "body": { "customer": "{{ input.body.customer }}" } },
    { "id": "charge", "service": "payments", "method": "POST", "path": "/charges",
      "when": "steps.kyc.body.result",
      "body": { "customer": "{{ input.body.customer }}",
                "amount": "{{ input.body.amount }}",
                "currency": "{{ input.body.currency ?? \\"USD\\" }}" } }
  ],
  "responseTemplate": { "kyc": "{{ steps.kyc.body }}", "charge": "{{ steps.charge.body }}" }
}`} />
        <P>Templates follow these rules:</P>
        <ul className="mt-4 list-disc space-y-1.5 pl-5 text-slate-600">
          <li>A string that is exactly one <C>{'{{ expr }}'}</C> keeps the raw value: objects stay objects.</li>
          <li><C>??</C> provides a fallback value.</li>
          <li><C>when</C> skips the step if its value is falsy.</li>
          <li>A failed step (non-2xx) stops the flow with a <C>502</C> unless that step sets <C>continueOnError</C>.</li>
        </ul>
        <P>Available values: <C>input.body</C>, <C>input.query</C>, <C>input.headers</C> (x-* headers), and <C>steps.{'<id>'}.status|body|headers</C>.</P>

        <H id="webhooks">Sending webhooks</H>
        <P>Register customer endpoints and choose which event types each one receives (<C>*</C>, an exact type, or a prefix such as <C>payment.*</C>). Then publish events:</P>
        <CodeBlock className="mt-4" language="bash" code={`curl -X POST https://YOUR_HOST/api/v1/webhooks/events \\
  -H "Authorization: Bearer nx_live_..." \\
  -H "Idempotency-Key: ch_123" \\
  -H "Content-Type: application/json" \\
  -d '{"eventType":"payment.succeeded","payload":{"id":"ch_123","amount":5000}}'`} />
        <P>Delivery is asynchronous. Failed attempts (non-2xx, timeouts) are retried after 5s, 30s, 2m, 10m, 30m, 1h, 2h and 4h. An endpoint is disabled automatically after 50 consecutive failures, and NexusAPI emits <C>nexus.endpoint.disabled</C>. Use <b>Recover</b> to re-enable the endpoint and requeue its failed messages.</P>

        <H id="verify">Verifying signatures</H>
        <P>Payloads are signed with the <a className="text-brand-600 underline" href="https://www.standardwebhooks.com/" target="_blank" rel="noreferrer">Standard Webhooks</a> scheme. Each request carries <C>webhook-id</C>, <C>webhook-timestamp</C> and <C>webhook-signature</C> headers.</P>
        <CodeBlock className="mt-4" language="javascript (node)" code={`import crypto from 'node:crypto';

export function verifyNexusWebhook(secret, headers, rawBody) {
  const id = headers['webhook-id'];
  const ts = headers['webhook-timestamp'];
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // replay protection
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = 'v1,' + crypto.createHmac('sha256', key).update(\`\${id}.\${ts}.\${rawBody}\`).digest('base64');
  return headers['webhook-signature'].split(' ').some((sig) =>
    sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)));
}`} />

        <H id="sources">Inbound sources</H>
        <P>An inbound source gives you a unique URL (<C>/in/in_…</C>) for receiving webhooks from third parties such as payment processors, carriers or CRMs. NexusAPI checks the signature (shared secret, or HMAC-SHA256 in hex or base64), converts the request into an event, and fans it out to your endpoints. You get the same retries and logs as for outbound webhooks.</P>

        <H id="monitoring">Monitoring &amp; alerts</H>
        <P>Monitors probe any HTTP endpoint at a fixed interval. After two consecutive failures a monitor goes <b>down</b>, an incident opens, and a <C>nexus.monitor.down</C> event is published to your webhook endpoints. When it recovers, NexusAPI publishes <C>nexus.monitor.recovered</C>. Subscribe a Slack or PagerDuty webhook to route these alerts.</P>

        <H id="errors">Errors &amp; limits</H>
        <P>Errors use one consistent shape:</P>
        <CodeBlock className="mt-4" language="json" code={`{ "error": { "code": "rate_limited", "message": "Rate limit of 600 requests per minute exceeded", "requestId": "req_…" } }`} />
        <div className="mt-4 overflow-hidden rounded-lg ring-1 ring-slate-200">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {[
                ['401', 'missing_api_key / invalid_api_key'],
                ['402', 'plan_limit: resource limit for your plan reached'],
                ['403', 'insufficient_scope / service_not_allowed / forbidden'],
                ['404', 'service_not_found / route_not_found'],
                ['422', 'validation_error, with per-field details'],
                ['429', 'rate_limited (see retry-after) / quota_exceeded'],
                ['502 / 504', 'upstream_unavailable / upstream_timeout / flow_step_failed'],
              ].map(([s, d]) => (
                <tr key={s}>
                  <td className="w-28 px-4 py-2.5 font-mono text-slate-800">{s}</td>
                  <td className="px-4 py-2.5 text-slate-600">{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <H id="api">API reference</H>
        <P>The management API is served from <C>/api/v1</C>. The dashboard uses the same API. Authenticate with an API key that has the right scopes.</P>
        <div className="mt-4 overflow-hidden rounded-lg ring-1 ring-slate-200">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {reference.map(([m, p, d]) => (
                <tr key={m + p}>
                  <td className="w-20 px-4 py-2.5 font-mono text-xs font-semibold text-brand-700">{m}</td>
                  <td className="px-4 py-2.5 font-mono text-[13px] text-slate-800">{p}</td>
                  <td className="hidden px-4 py-2.5 text-slate-500 sm:table-cell">{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  );
}
