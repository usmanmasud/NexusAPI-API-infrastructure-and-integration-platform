import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Field, Input } from '../../components/ui';
import { AuthShell } from './AuthShell';

export default function Login() {
  const [params] = useSearchParams();
  const next = params.get('next') || '/app';
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (user) return <Navigate to={next} replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await post('/auth/login', { email, password });
      await qc.invalidateQueries({ queryKey: ['me'] });
      navigate(next.startsWith('/') ? next : '/app');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to your NexusAPI workspace."
      footer={
        <>
          New to NexusAPI?{' '}
          <Link to={`/signup${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`} className="font-medium text-brand-600 hover:text-brand-700">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
        </Field>
        <Field
          label={
            <span className="flex w-full items-center justify-between">
              Password
              <Link to="/forgot-password" className="text-xs font-medium text-brand-600 hover:text-brand-700">
                Forgot password?
              </Link>
            </span>
          }
        >
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <Button type="submit" className="w-full" size="lg" loading={loading}>
          Sign in
        </Button>
        {import.meta.env.DEV && (
          <button type="button" onClick={() => { setEmail('demo@nexusapi.dev'); setPassword('demo12345'); }} className="w-full text-center text-xs text-slate-400 hover:text-slate-600">
            Fill demo credentials (run <code>npm run seed</code> first)
          </button>
        )}
      </form>
    </AuthShell>
  );
}
