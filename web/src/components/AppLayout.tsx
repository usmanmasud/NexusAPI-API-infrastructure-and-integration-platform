import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import {
  Activity, BookOpen, Boxes, ChevronsUpDown, CreditCard, Gauge, Inbox, KeyRound, LogOut, Menu, Plus, ScrollText,
  Settings, Users, Webhook, Workflow, X, Check, ExternalLink,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { LogoMark } from './Logo';
import { Loading, Badge } from './ui';
import { CreateOrgModal } from './CreateOrgModal';

const sections = [
  {
    title: null,
    items: [{ to: '/app', label: 'Overview', icon: Gauge, end: true }],
  },
  {
    title: 'Build',
    items: [
      { to: '/app/services', label: 'Services', icon: Boxes },
      { to: '/app/flows', label: 'Flows', icon: Workflow },
      { to: '/app/webhooks', label: 'Webhooks', icon: Webhook },
      { to: '/app/sources', label: 'Inbound sources', icon: Inbox },
    ],
  },
  {
    title: 'Operate',
    items: [
      { to: '/app/logs', label: 'Request logs', icon: ScrollText },
      { to: '/app/monitors', label: 'Monitors', icon: Activity },
      { to: '/app/keys', label: 'API keys', icon: KeyRound },
      { to: '/app/portal', label: 'Developer portal', icon: BookOpen },
    ],
  },
  {
    title: 'Organization',
    items: [
      { to: '/app/team', label: 'Team', icon: Users },
      { to: '/app/billing', label: 'Billing & usage', icon: CreditCard },
      { to: '/app/settings', label: 'Settings', icon: Settings },
    ],
  },
];

function OrgSwitcher({ onCreate }: { onCreate: () => void }) {
  const { org, orgs, switchOrg } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2.5 rounded-lg p-2 text-left hover:bg-white/5">
        <span className="flex size-8 items-center justify-center rounded-md bg-gradient-to-br from-brand-400 to-brand-700 text-sm font-semibold text-white">
          {org?.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-white">{org?.name}</span>
          <span className="block text-xs text-slate-400 capitalize">{org?.plan === 'free' ? 'Starter' : org?.plan} plan</span>
        </span>
        <ChevronsUpDown className="size-4 text-slate-500" />
      </button>
      {open && (
        <div className="animate-fade-in absolute inset-x-0 top-full z-50 mt-1 rounded-lg bg-white p-1 shadow-xl ring-1 ring-slate-200">
          {orgs.map((o) => (
            <button
              key={o.id}
              onClick={() => {
                switchOrg(o.id);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
            >
              <span className="truncate">{o.name}</span>
              {o.id === org?.id && <Check className="size-4 text-brand-600" />}
            </button>
          ))}
          <div className="my-1 border-t border-slate-100" />
          <button
            onClick={() => {
              setOpen(false);
              onCreate();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-sm text-slate-600 hover:bg-slate-50"
          >
            <Plus className="size-4" /> New organization
          </button>
        </div>
      )}
    </div>
  );
}

export function AppLayout() {
  const { user, org, loading, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => setMobileOpen(false), [location.pathname]);

  if (loading) return <Loading />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (!org)
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="max-w-sm text-center">
          <p className="text-sm text-slate-600">You are not a member of any organization yet.</p>
          <button className="mt-4 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white" onClick={() => setCreateOpen(true)}>
            Create organization
          </button>
          <CreateOrgModal open={createOpen} onClose={() => setCreateOpen(false)} />
        </div>
      </div>
    );

  const sidebar = (
    <div className="flex h-full flex-col bg-ink-950">
      <div className="flex h-14 items-center gap-2 px-5">
        <Link to="/app" className="flex items-center gap-2">
          <LogoMark className="size-6" />
          <span className="font-semibold tracking-tight text-white">
            Nexus<span className="text-brand-400">API</span>
          </span>
        </Link>
      </div>
      <div className="px-3 pb-3">
        <OrgSwitcher onCreate={() => setCreateOpen(true)} />
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {sections.map((s, i) => (
          <div key={i}>
            {s.title && <p className="mb-1.5 px-2.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{s.title}</p>}
            <div className="space-y-0.5">
              {s.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={'end' in item ? item.end : false}
                  className={({ isActive }) =>
                    clsx(
                      'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                      isActive ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200',
                    )
                  }
                >
                  <item.icon className="size-4" />
                  {item.label}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3">
        <a href={`/portal/${org.slug}`} target="_blank" rel="noreferrer" className="mb-2 flex items-center justify-between rounded-lg px-2.5 py-2 text-xs text-slate-400 hover:bg-white/5 hover:text-slate-200">
          View public portal <ExternalLink className="size-3.5" />
        </a>
        <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
          <span className="flex size-8 items-center justify-center rounded-full bg-slate-700 text-xs font-semibold text-white">
            {user.name
              .split(' ')
              .map((p) => p[0])
              .join('')
              .slice(0, 2)
              .toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-white">{user.name}</p>
            <p className="truncate text-xs text-slate-400">{user.email}</p>
          </div>
          <button onClick={logout} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" title="Sign out">
            <LogOut className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-950/50" onClick={() => setMobileOpen(false)} />
          <div className="relative h-full w-72">{sidebar}</div>
          <button className="absolute top-3 right-3 rounded-md bg-white/10 p-2 text-white" onClick={() => setMobileOpen(false)}>
            <X className="size-5" />
          </button>
        </div>
      )}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/85 px-4 backdrop-blur sm:px-8">
          <button className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Menu className="size-5" />
          </button>
          <div className="hidden items-center gap-2 text-sm text-slate-500 lg:flex">
            <span className="font-medium text-slate-800">{org.name}</span>
            <span>/</span>
            <span className="font-mono text-xs">{org.slug}</span>
            <Badge tone="brand" className="ml-1 capitalize">
              {org.role}
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/docs" className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">
              Docs
            </Link>
            {org.plan === 'free' && (
              <button onClick={() => navigate('/app/billing')} className="rounded-lg bg-brand-50 px-3 py-1.5 text-sm font-medium text-brand-700 ring-1 ring-brand-200 hover:bg-brand-100">
                Upgrade
              </button>
            )}
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-8">
          <Outlet />
        </main>
      </div>
      <CreateOrgModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}
