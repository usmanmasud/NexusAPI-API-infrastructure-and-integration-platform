import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { post, setOrgId } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Field, Input } from '../../components/ui';
import { AuthShell } from './AuthShell';

export default function Signup() {
  const [params] = useSearchParams();
  const next = params.get('next');
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', company: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  if (user) return <Navigate to={next ?? '/app'} replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await post('/auth/signup', form);
      if (!next) setOrgId(res.currentOrgId);
      await qc.invalidateQueries({ queryKey: ['me'] });
      navigate(next && next.startsWith('/') ? next : '/app');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Create your account"
      subtitle="Free forever on Starter. No credit card required."
      footer={
        <>
          Already have an account?{' '}
          <Link to={`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`} className="font-medium text-brand-600 hover:text-brand-700">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Full name">
            <Input required autoComplete="name" value={form.name} onChange={set('name')} />
          </Field>
          <Field label="Company">
            <Input required autoComplete="organization" value={form.company} onChange={set('company')} />
          </Field>
        </div>
        <Field label="Work email">
          <Input type="email" required autoComplete="email" value={form.email} onChange={set('email')} placeholder="you@company.com" />
        </Field>
        <Field label="Password" hint="At least 8 characters">
          <Input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={set('password')} />
        </Field>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <Button type="submit" className="w-full" size="lg" loading={loading}>
          Create account
        </Button>
        <p className="text-center text-xs text-slate-400">By creating an account you agree to the{' '}
          <Link to="/terms" className="underline hover:text-slate-600">Terms of Service</Link> and{' '}
          <Link to="/privacy" className="underline hover:text-slate-600">Privacy Policy</Link>.</p>
      </form>
    </AuthShell>
  );
}
