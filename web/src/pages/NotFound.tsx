import { Link, useRouteError } from 'react-router-dom';
import { LogoMark } from '../components/Logo';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-6 text-center">
      <LogoMark className="size-10" />
      <p className="mt-6 font-mono text-sm text-brand-600">404 · route_not_found</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">This page doesn’t exist</h1>
      <p className="mt-2 text-sm text-slate-500">The link may be broken, or the page may have moved.</p>
      <div className="mt-6 flex gap-3">
        <Link to="/" className="rounded-lg px-4 py-2 text-sm font-medium ring-1 ring-slate-300 hover:bg-white">Homepage</Link>
        <Link to="/app" className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">Dashboard</Link>
      </div>
    </div>
  );
}

export function RouteError() {
  const error = useRouteError() as Error | undefined;
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center p-6 text-center">
      <LogoMark className="size-10" />
      <h1 className="mt-6 text-xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="mt-2 max-w-md text-sm text-slate-500">{error?.message ?? 'An unexpected error occurred while rendering this page.'}</p>
      <div className="mt-6 flex gap-3">
        <button onClick={() => window.location.reload()} className="rounded-lg px-4 py-2 text-sm font-medium ring-1 ring-slate-300 hover:bg-white">Reload</button>
        <a href="/app" className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">Back to dashboard</a>
      </div>
    </div>
  );
}
