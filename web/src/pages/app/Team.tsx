import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { del, get, patch, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate } from '../../lib/format';
import { Badge, Button, Card, ConfirmModal, ErrorState, Field, Input, Loading, Modal, PageHeader, SecretReveal, Select, Table, Td, Th, notifyError } from '../../components/ui';

const ROLES = [
  { id: 'owner', label: 'Owner', description: 'Full access, including billing and deleting the organization' },
  { id: 'admin', label: 'Admin', description: 'Manage team, API keys, portal and billing' },
  { id: 'developer', label: 'Developer', description: 'Create and change services, flows, webhooks and monitors' },
  { id: 'viewer', label: 'Viewer', description: 'Read-only access to dashboards and logs' },
];

function InviteModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('developer');
  const [loading, setLoading] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await post('/invites', { email, role });
      setLink(res.link);
      qc.invalidateQueries({ queryKey: ['members'] });
    } catch (err) {
      notifyError(err);
    } finally {
      setLoading(false);
    }
  };
  if (link)
    return (
      <Modal open onClose={onClose} title="Invitation sent" footer={<Button onClick={onClose}>Done</Button>}>
        <p className="mb-3 text-sm text-slate-600">We emailed <b>{email}</b>. You can also share this link with them directly. It expires in 7 days.</p>
        <SecretReveal secret={link} />
      </Modal>
    );
  return (
    <Modal open onClose={onClose} title="Invite a teammate">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><Input required type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@company.com" /></Field>
        <Field label="Role" hint={ROLES.find((r) => r.id === role)?.description}>
          <Select value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLES.filter((r) => r.id !== 'owner').map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </Select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={loading}>Send invite</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Team() {
  const { can, user, org, refresh } = useAuth();
  const qc = useQueryClient();
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<any>(null);
  const q = useQuery({ queryKey: ['members'], queryFn: () => get('/members') });
  const admin = can('admin');
  const owner = can('owner');

  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} />;

  return (
    <>
      <PageHeader
        title="Team"
        description={`Manage who can access ${org?.name} and what they can do.`}
        actions={admin && <Button icon={<UserPlus className="size-4" />} onClick={() => setInviting(true)}>Invite member</Button>}
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card padded={false} title={`Members (${q.data.members.length})`}>
            <Table>
              <thead><tr><Th>Member</Th><Th>Role</Th><Th>Joined</Th><Th /></tr></thead>
              <tbody>
                {q.data.members.map((m: any) => {
                  const self = m.id === user?.id;
                  const canEdit = admin && !self && (m.role !== 'owner' || owner);
                  return (
                    <tr key={m.id}>
                      <Td>
                        <div className="flex items-center gap-3">
                          <span className="flex size-8 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">{m.name.slice(0, 2).toUpperCase()}</span>
                          <div>
                            <p className="font-medium text-slate-900">{m.name} {self && <span className="text-xs font-normal text-slate-400">(you)</span>}</p>
                            <p className="text-xs text-slate-500">{m.email}</p>
                          </div>
                        </div>
                      </Td>
                      <Td>
                        {canEdit ? (
                          <Select
                            className="h-8 w-36 text-xs"
                            value={m.role}
                            onChange={async (e) => {
                              try {
                                await patch(`/members/${m.id}`, { role: e.target.value });
                                qc.invalidateQueries({ queryKey: ['members'] });
                                toast.success('Role updated');
                              } catch (err) {
                                notifyError(err);
                              }
                            }}
                          >
                            {ROLES.filter((r) => owner || r.id !== 'owner').map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                          </Select>
                        ) : (
                          <Badge tone={m.role === 'owner' ? 'brand' : 'gray'} className="capitalize">{m.role}</Badge>
                        )}
                      </Td>
                      <Td className="text-xs text-slate-500">{fmtDate(m.joinedAt)}</Td>
                      <Td className="text-right">
                        {(canEdit || self) && (
                          <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50" onClick={() => setRemoving(m)}>
                            {self ? 'Leave' : 'Remove'}
                          </Button>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>
          {q.data.invites.length > 0 && (
            <Card padded={false} title="Pending invitations">
              <Table>
                <thead><tr><Th>Email</Th><Th>Role</Th><Th>Expires</Th><Th /></tr></thead>
                <tbody>
                  {q.data.invites.map((i: any) => (
                    <tr key={i.id}>
                      <Td>{i.email}</Td>
                      <Td><Badge className="capitalize">{i.role}</Badge></Td>
                      <Td className="text-xs text-slate-500">{fmtDate(i.expiresAt)}</Td>
                      <Td className="text-right">
                        {admin && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              await del(`/invites/${i.id}`);
                              qc.invalidateQueries({ queryKey: ['members'] });
                            }}
                          >
                            Revoke
                          </Button>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
        </div>
        <Card title="Roles & permissions">
          <dl className="space-y-4">
            {ROLES.map((r) => (
              <div key={r.id}>
                <dt className="text-sm font-medium text-slate-900">{r.label}</dt>
                <dd className="text-xs text-slate-500">{r.description}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
      {inviting && <InviteModal onClose={() => setInviting(false)} />}
      <ConfirmModal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={removing?.id === user?.id ? `Leave ${org?.name}?` : `Remove ${removing?.name}?`}
        description={removing?.id === user?.id ? 'You will lose access to this organization.' : 'They will immediately lose access to this organization.'}
        confirmLabel={removing?.id === user?.id ? 'Leave' : 'Remove'}
        onConfirm={async () => {
          try {
            await del(`/members/${removing.id}`);
            const self = removing.id === user?.id;
            setRemoving(null);
            if (self) {
              await refresh();
              window.location.href = '/app';
            } else qc.invalidateQueries({ queryKey: ['members'] });
          } catch (err) {
            notifyError(err);
          }
        }}
      />
    </>
  );
}
