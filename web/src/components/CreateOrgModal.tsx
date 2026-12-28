import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { post, setOrgId } from '../lib/api';
import { Button, Field, Input, Modal, notifyError } from './ui';

export function CreateOrgModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await post('/orgs', { name });
      setOrgId(res.org.id);
      await qc.invalidateQueries();
      onClose();
      setName('');
    } catch (err) {
      notifyError(err);
    } finally {
      setLoading(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Create organization" description="Organizations isolate services, keys, webhooks, team members and billing." size="sm">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Organization name">
          <Input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Inc." />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            Create
          </Button>
        </div>
      </form>
    </Modal>
  );
}
