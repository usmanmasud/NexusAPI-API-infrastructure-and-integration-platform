import type { ReactNode } from 'react';

/*
 * Starter legal pages. Replace the bracketed contact details and have counsel review
 * these before taking paying customers: they are a sensible baseline, not legal advice.
 */
const UPDATED = 'December 28, 2026';
const CONTACT = 'legal@nexusapi.dev';

function LegalPage({ title, intro, sections }: { title: string; intro: ReactNode; sections: [string, ReactNode][] }) {
  return (
    <main className="bg-white">
      <div className="mx-auto max-w-3xl px-6 py-20">
        <p className="text-sm font-medium text-brand-600">Legal</p>
        <h1 className="mt-2 text-4xl font-semibold tracking-tight text-slate-900">{title}</h1>
        <p className="mt-3 text-sm text-slate-500">Last updated {UPDATED}</p>
        <div className="mt-8 text-[15px] leading-relaxed text-slate-600">{intro}</div>
        <nav className="mt-10 rounded-xl bg-slate-50 p-5 ring-1 ring-slate-200">
          <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Contents</p>
          <ol className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2">
            {sections.map(([h], i) => (
              <li key={h}>
                <a href={`#s${i + 1}`} className="text-slate-700 hover:text-brand-600">
                  {i + 1}. {h}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        <div className="mt-12 space-y-10">
          {sections.map(([h, body], i) => (
            <section key={h} id={`s${i + 1}`} className="scroll-mt-24">
              <h2 className="text-lg font-semibold text-slate-900">
                {i + 1}. {h}
              </h2>
              <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-slate-600">{body}</div>
            </section>
          ))}
        </div>
        <p className="mt-16 border-t border-slate-200 pt-6 text-sm text-slate-500">
          Questions? Contact <a className="text-brand-600" href={`mailto:${CONTACT}`}>{CONTACT}</a>.
        </p>
      </div>
    </main>
  );
}

export function Terms() {
  return (
    <LegalPage
      title="Terms of Service"
      intro={<p>These terms govern your use of NexusAPI, including the dashboard, API gateway, webhook delivery, monitoring and developer portal services (the "Service"). By creating an account you agree to them on behalf of yourself and the organization you represent.</p>}
      sections={[
        ['Accounts', <><p>You must provide accurate information and keep your credentials and API keys confidential. You are responsible for all activity under your organization, including requests made with your API keys.</p><p>Organization owners and admins control membership and roles. You must promptly revoke access for people who should no longer have it.</p></>],
        ['Acceptable use', <><p>You may not use the Service to send unsolicited messages, attack or probe systems you do not own or have permission to test, circumvent rate limits or quotas, or transmit content that is unlawful or infringes the rights of others.</p><p>We may suspend traffic that threatens the stability or security of the Service or of third parties.</p></>],
        ['Your data', <><p>You keep all rights to the data you send through the Service ("Customer Data"). You grant us the limited rights needed to operate the Service: to route, store, log, retry and display Customer Data according to your configuration and plan retention.</p><p>Upstream credentials and signing secrets are encrypted at rest. Request logs and events are deleted automatically after your plan's retention period.</p></>],
        ['Plans, usage and billing', <><p>Paid plans are billed monthly in advance. Usage beyond included volumes is billed in arrears at the rates on our pricing page. The free plan stops serving gateway requests and accepting events when its monthly quota is reached.</p><p>You can change or cancel your plan at any time; cancellation takes effect at the end of the current billing period. Fees are non-refundable except where required by law.</p></>],
        ['Availability and support', <p>We work to keep the Service available and to deliver webhooks reliably, with automatic retries. Unless you have a signed enterprise agreement with a service level commitment, the Service is provided on an "as is" and "as available" basis.</p>],
        ['Liability', <p>To the maximum extent permitted by law, neither party is liable for indirect, incidental or consequential damages, and our total liability for any claim is limited to the fees you paid for the Service in the 12 months before the claim.</p>],
        ['Termination', <p>You may stop using the Service and delete your organization at any time from Settings. We may suspend or terminate accounts that materially breach these terms after notice where practicable. On termination we delete Customer Data within 30 days, except where retention is legally required.</p>],
        ['Changes', <p>We may update these terms. If a change is material we will notify organization owners by email at least 30 days before it takes effect.</p>],
      ]}
    />
  );
}

export function Privacy() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro={<p>This policy explains what personal information NexusAPI collects, why, and the choices you have. We act as a controller for account data and as a processor for the Customer Data you route through the Service.</p>}
      sections={[
        ['Information we collect', <><p><strong>Account data:</strong> your name, email, hashed password, organization memberships and billing contact.</p><p><strong>Usage data:</strong> request metadata (method, path, status, latency, IP address, user agent), API key usage and audit-log events, used to provide analytics, enforce quotas and secure the Service.</p><p><strong>Customer Data:</strong> payloads you send through the gateway or webhooks. We process it only to deliver the Service as you configure it.</p></>],
        ['How we use information', <p>To operate, secure and improve the Service; to bill for usage; to send transactional emails such as invitations and password resets; and to comply with legal obligations. We do not sell personal information and do not use Customer Data to train models.</p>],
        ['Sharing', <p>We share information only with subprocessors that help us run the Service (such as cloud hosting, payment processing and email delivery), under contracts that require them to protect it, or when required by law.</p>],
        ['Security', <p>Passwords are hashed with scrypt, session tokens and API keys are stored only as hashes, secrets are encrypted with AES-256-GCM, and all webhook deliveries are signed. Access to production systems is restricted and logged.</p>],
        ['Retention', <p>Request logs, events and monitor checks are deleted automatically after your plan's retention period (7 to 365 days). Account data is kept while your account is active and deleted within 30 days of account deletion.</p>],
        ['Your rights', <p>Depending on where you live, you may have the right to access, correct, export or delete your personal information, or to object to certain processing. Contact us to exercise these rights; we respond within 30 days.</p>],
        ['International transfers', <p>Where data is transferred across borders we rely on appropriate safeguards such as Standard Contractual Clauses.</p>],
        ['Contact', <p>Questions about privacy can be sent to {CONTACT}.</p>],
      ]}
    />
  );
}
