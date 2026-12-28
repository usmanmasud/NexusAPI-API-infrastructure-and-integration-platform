import { useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { del, get, patch, post, setOrgId } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime } from '../../lib/format';
import { Badge, Button, Card, ConfirmModal, Field, Input, Loading, PageHeader, Table, Tabs, Td, Th, notifyError } from '../../components/ui';

type Tab = 'general' | 'profile' | 'audit';

function General() {
  const { org, can, refresh } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['org'], queryFn: () => get('/org') });
  const [name, setName] = useState<string | null>(null);
  const [billingEmail, setBillingEmail] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  if (q.isLoading) return <Loading />;
  const o = q.data.org;
  const admin = can('admin');
  return (
    <div className="space-y-6">
      <Card title="Organization">
        <form
          className="max-w-lg space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await patch('/org', { name: name ?? o.name, billingEmail: billingEmail ?? o.billingEmail ?? undefined });
              await Promise.all([qc.invalidateQueries({ queryKey: ['org'] }), refresh()]);
              toast.success('Organization updated');
            } catch (err) {
              notifyError(err);
            }
          }}
        >
          <Field label="Name"><Input disabled={!admin} value={name ?? o.name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Slug" hint="Used in gateway URLs. Contact support to change it."><Input disabled value={o.slug} className="font-mono" /></Field>
          <Field label="Billing email"><Input disabled={!admin} type="email" value={billingEmail ?? o.billingEmail ?? ''} onChange={(e) => setBillingEmail(e.target.value)} /></Field>
          <Field label="Organization ID"><Input disabled value={o.id} className="font-mono" /></Field>
          {admin && <Button type="submit">Save</Button>}
        </form>
      </Card>
      {can('owner') && (
        <Card title="Danger zone">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="max-w-xl text-sm text-slate-600">Permanently delete <b>{org?.name}</b> with all of its services, keys, webhooks, logs and members. This cannot be undone.</p>
            <Button variant="danger" onClick={() => setConfirm(true)}>Delete organization</Button>
          </div>
        </Card>
      )}
      <ConfirmModal
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Delete organization"
        confirmLabel="Delete permanently"
        description={
          <div className="space-y-3">
            <p>Type <b className="font-mono">{o.slug}</b> to confirm.</p>
            <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} className="font-mono" />
          </div>
        }
        onConfirm={async () => {
          try {
            await del('/org', { confirm: confirmText });
            setOrgId(null);
            window.location.href = '/app';
          } catch (err) {
            notifyError(err);
          }
        }}
      />
    </div>
  );
}

function Profile() {
  const { user, refresh } = useAuth();
  const [name, setName] = useState(user?.name ?? '');
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  return (
    <div className="space-y-6">
      <Card title="Profile">
        <form
          className="max-w-lg space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await patch('/auth/me', { name });
              await refresh();
              toast.success('Profile updated');
            } catch (err) {
              notifyError(err);
            }
          }}
        >
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Email"><Input disabled value={user?.email} /></Field>
          <Button type="submit">Save</Button>
        </form>
      </Card>
      <Card title="Change password" description="Changing your password signs you out of all other sessions.">
        <form
          className="max-w-lg space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await post('/auth/password', pw);
              setPw({ currentPassword: '', newPassword: '' });
              toast.success('Password changed');
            } catch (err) {
              notifyError(err);
            }
          }}
        >
          <Field label="Current password"><Input type="password" required autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></Field>
          <Field label="New password" hint="At least 8 characters"><Input type="password" required minLength={8} autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></Field>
          <Button type="submit">Update password</Button>
        </form>
      </Card>
    </div>
  );
}

function Audit() {
  const q = useInfiniteQuery({
    queryKey: ['audit'],
    queryFn: ({ pageParam }) => get('/audit-logs', { limit: 50, before: pageParam ?? undefined }),
    initialPageParam: null as number | null,
    getNextPageParam: (last: any) => last.nextCursor,
  });
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Card><p className="text-sm text-slate-500">Only admins can view the audit log.</p></Card>;
  const rows = q.data?.pages.flatMap((p: any) => p.data) ?? [];
  return (
    <Card padded={false} title="Audit log" description="A tamper-evident record of every change made in this organization.">
      <Table>
        <thead><tr><Th>Time</Th><Th>Actor</Th><Th>Action</Th><Th>Target</Th><Th>IP</Th></tr></thead>
        <tbody>
          {rows.map((r: any) => (
            <tr key={r.id}>
              <Td className="text-xs whitespace-nowrap text-slate-500">{fmtDateTime(r.createdAt)}</Td>
              <Td className="text-sm">
                {r.actorLabel}
                {r.actorType !== 'user' && <Badge className="ml-1.5">{r.actorType}</Badge>}
              </Td>
              <Td><code className="font-mono text-xs text-brand-700">{r.action}</code></Td>
              <Td className="max-w-xs truncate font-mono text-xs text-slate-500" >{r.target}</Td>
              <Td className="text-xs text-slate-500">{r.ip ?? '—'}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      {q.hasNextPage && (
        <div className="flex justify-center border-t border-slate-100 p-3">
          <Button variant="secondary" size="sm" onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>Load more</Button>
        </div>
      )}
    </Card>
  );
}

export default function Settings() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('general');
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'general', label: 'Organization' },
          { id: 'profile', label: 'Your profile' },
          ...(can('admin') ? [{ id: 'audit' as Tab, label: 'Audit log' }] : []),
        ]}
      />
      {tab === 'general' && <General />}
      {tab === 'profile' && <Profile />}
      {tab === 'audit' && <Audit />}
    </>
  );
}
