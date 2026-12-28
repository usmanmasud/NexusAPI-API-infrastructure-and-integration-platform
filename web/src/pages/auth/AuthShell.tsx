import type { ReactNode } from 'react';
import { Logo } from '../../components/Logo';

export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col justify-center px-6 py-12 sm:px-12 lg:px-20">
        <div className="mx-auto w-full max-w-sm">
          <Logo />
          <h1 className="mt-10 text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-2 text-sm text-slate-500">{subtitle}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-8 text-sm text-slate-500">{footer}</div>}
        </div>
      </div>
      <div className="relative hidden overflow-hidden bg-ink-950 lg:block">
        <div className="bg-grid absolute inset-0" />
        <div className="glow absolute inset-0" />
        <div className="relative flex h-full flex-col justify-end p-16 text-white">
          <blockquote className="max-w-md text-xl leading-relaxed font-medium">
            “Gateway, orchestration, webhooks and monitoring in one place. Our integration backlog finally moves faster than our partners do.”
          </blockquote>
          <p className="mt-4 text-sm text-slate-400">The goal we design NexusAPI around</p>
          <div className="mt-10 grid grid-cols-3 gap-4 text-sm">
            {[['Signed', 'webhooks'], ['Encrypted', 'secrets at rest'], ['Audited', 'every change']].map(([a, b]) => (
              <div key={a} className="rounded-xl bg-white/5 p-4 ring-1 ring-white/10">
                <p className="font-semibold">{a}</p>
                <p className="text-slate-400">{b}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
