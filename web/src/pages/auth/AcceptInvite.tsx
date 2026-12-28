import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, setOrgId } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Loading } from '../../components/ui';
import { AuthShell } from './AuthShell';

export default function AcceptInvite() {
  const { token } = useParams();
  const { user, loading: authLoading } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const invite = useQuery({ queryKey: ['invite', token], queryFn: () => get(`/invites/lookup/${token}`), retry: false });

  if (invite.isLoading || authLoading) return <Loading />;
  if (invite.isError)
    return (
      <AuthShell title="Invitation unavailable" subtitle="This invitation link is invalid, expired or has already been used.">
        <Link to="/" className="text-sm font-medium text-brand-600">Go to homepage</Link>
      </AuthShell>
    );

  const here = `/invite/${token}`;
  const accept = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await post('/invites/accept', { token });
      setOrgId(res.orgId);
      await qc.invalidateQueries();
      navigate('/app');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title={`Join ${invite.data.orgName}`} subtitle={<>You’ve been invited as <b className="capitalize">{invite.data.role}</b> ({invite.data.email}).</>}>
      {user ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">Signed in as <b>{user.email}</b>.</p>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <Button size="lg" className="w-full" onClick={accept} loading={busy}>Accept invitation</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Link to={`/signup?next=${encodeURIComponent(here)}`} className="block rounded-lg bg-brand-600 px-4 py-2.5 text-center text-sm font-medium text-white hover:bg-brand-700">Create an account to accept</Link>
          <Link to={`/login?next=${encodeURIComponent(here)}`} className="block rounded-lg px-4 py-2.5 text-center text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">I already have an account</Link>
        </div>
      )}
    </AuthShell>
  );
}
