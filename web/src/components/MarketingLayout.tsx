import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import clsx from 'clsx';
import { Logo } from './Logo';
import { useAuth } from '../lib/auth';

const nav = [
  { to: '/#platform', label: 'Platform' },
  { to: '/#solutions', label: 'Solutions' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/docs', label: 'Docs' },
];

export function MarketingLayout() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-ink-950/85 backdrop-blur-lg">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
          <Logo dark />
          <nav className="hidden items-center gap-8 md:flex">
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} className="text-sm text-slate-300 transition hover:text-white">
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="hidden items-center gap-3 md:flex">
            {user ? (
              <Link to="/app" className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100">
                Open dashboard
              </Link>
            ) : (
              <>
                <Link to="/login" className="text-sm text-slate-300 hover:text-white">
                  Sign in
                </Link>
                <Link to="/signup" className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-brand-500/25 hover:bg-brand-400">
                  Start free
                </Link>
              </>
            )}
          </div>
          <button className="text-slate-300 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu">
            {open ? <X /> : <Menu />}
          </button>
        </div>
        <div className={clsx('border-t border-white/10 px-6 py-4 md:hidden', !open && 'hidden')}>
          {nav.map((n) => (
            <Link key={n.to} to={n.to} onClick={() => setOpen(false)} className="block py-2 text-slate-300">
              {n.label}
            </Link>
          ))}
          <Link to={user ? '/app' : '/signup'} className="mt-2 block rounded-lg bg-brand-500 px-4 py-2 text-center font-medium text-white">
            {user ? 'Open dashboard' : 'Start free'}
          </Link>
        </div>
      </header>
      <Outlet />
      <footer className="border-t border-white/10 bg-ink-950 text-slate-400">
        <div className="mx-auto grid max-w-7xl gap-10 px-6 py-14 md:grid-cols-5">
          <div className="md:col-span-2">
            <Logo dark />
            <p className="mt-4 max-w-xs text-sm leading-relaxed">The API infrastructure layer for teams that connect fragmented systems: gateway, orchestration, webhooks, monitoring and developer portals.</p>
          </div>
          {[
            ['Platform', [['API Gateway', '/#platform'], ['Flows', '/#platform'], ['Webhooks', '/#platform'], ['Monitoring', '/#platform']]],
            ['Company', [['Pricing', '/pricing'], ['Solutions', '/#solutions'], ['Contact sales', 'mailto:sales@nexusapi.dev'], ['Terms', '/terms'], ['Privacy', '/privacy']]],
            ['Developers', [['Documentation', '/docs'], ['API reference', '/docs#api'], ['Status', '/healthz']]],
          ].map(([title, links]) => (
            <div key={title as string}>
              <h4 className="text-sm font-semibold text-white">{title as string}</h4>
              <ul className="mt-4 space-y-2.5 text-sm">
                {(links as string[][]).map(([label, href]) => (
                  <li key={label}>
                    <a href={href} className="hover:text-white">
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="border-t border-white/10">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-6 text-xs">
            <p>© {new Date().getFullYear()} NexusAPI, Inc. All rights reserved.</p>
            <p>SOC 2-ready architecture · Encryption at rest · GDPR-friendly data handling</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
