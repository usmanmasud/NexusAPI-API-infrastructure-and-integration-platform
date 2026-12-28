import { useState } from 'react';
import { Button, Field, Input, Select, Textarea, Toggle } from '../../components/ui';

export interface ServiceFormValue {
  name: string;
  slug: string;
  description: string;
  baseUrl: string;
  authType: 'none' | 'header' | 'bearer' | 'basic' | 'query';
  authName: string;
  authValue: string;
  timeoutMs: number;
  retries: number;
  rateLimitPerMin: string;
  strictRoutes: boolean;
  isPublic: boolean;
  enabled: boolean;
}

export const emptyService: ServiceFormValue = {
  name: '', slug: '', description: '', baseUrl: '', authType: 'none', authName: '', authValue: '',
  timeoutMs: 15000, retries: 1, rateLimitPerMin: '', strictRoutes: false, isPublic: true, enabled: true,
};

export function toPayload(v: ServiceFormValue, editing: boolean) {
  return {
    name: v.name,
    slug: v.slug,
    description: v.description,
    baseUrl: v.baseUrl,
    authType: v.authType,
    authName: v.authName || null,
    ...(v.authValue || !editing ? { authValue: v.authValue || null } : {}),
    timeoutMs: Number(v.timeoutMs),
    retries: Number(v.retries),
    rateLimitPerMin: v.rateLimitPerMin ? Number(v.rateLimitPerMin) : null,
    strictRoutes: v.strictRoutes,
    isPublic: v.isPublic,
    enabled: v.enabled,
  };
}

export function ServiceForm({ initial, editing, hasAuthValue, onSubmit, onCancel, submitLabel }: {
  initial: ServiceFormValue;
  editing?: boolean;
  hasAuthValue?: boolean;
  onSubmit: (v: ServiceFormValue) => Promise<void>;
  onCancel?: () => void;
  submitLabel: string;
}) {
  const [v, setV] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [slugTouched, setSlugTouched] = useState(editing);
  const set = <K extends keyof ServiceFormValue>(k: K, val: ServiceFormValue[K]) => setV((p) => ({ ...p, [k]: val }));

  return (
    <form
      className="space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setLoading(true);
        try {
          await onSubmit(v);
        } finally {
          setLoading(false);
        }
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name">
          <Input required value={v.name} placeholder="Payments API" onChange={(e) => {
            set('name', e.target.value);
            if (!slugTouched) set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
          }} />
        </Field>
        <Field label="Slug" hint="Used in the gateway URL">
          <Input required pattern="[a-z0-9][a-z0-9-]*" value={v.slug} onChange={(e) => { setSlugTouched(true); set('slug', e.target.value); }} className="font-mono" />
        </Field>
      </div>
      <Field label="Upstream base URL" hint="Requests to /gw/{org}/{slug}/* are forwarded to this URL">
        <Input required type="url" value={v.baseUrl} placeholder="https://api.internal.example.com/v2" onChange={(e) => set('baseUrl', e.target.value)} className="font-mono" />
      </Field>
      <Field label="Description">
        <Textarea rows={2} value={v.description} onChange={(e) => set('description', e.target.value)} placeholder="What this API does (shown in the developer portal)" />
      </Field>
      <div className="rounded-lg bg-slate-50 p-4 ring-1 ring-slate-200">
        <p className="mb-3 text-sm font-medium text-slate-800">Upstream authentication</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Type">
            <Select value={v.authType} onChange={(e) => set('authType', e.target.value as ServiceFormValue['authType'])}>
              <option value="none">None</option>
              <option value="bearer">Bearer token</option>
              <option value="basic">Basic (user:pass)</option>
              <option value="header">Custom header</option>
              <option value="query">Query parameter</option>
            </Select>
          </Field>
          {(v.authType === 'header' || v.authType === 'query') && (
            <Field label={v.authType === 'header' ? 'Header name' : 'Parameter name'}>
              <Input required value={v.authName} onChange={(e) => set('authName', e.target.value)} placeholder={v.authType === 'header' ? 'X-Api-Key' : 'api_key'} />
            </Field>
          )}
          {v.authType !== 'none' && (
            <Field label="Secret value" hint={editing && hasAuthValue ? 'Leave blank to keep the current secret' : 'Encrypted at rest; never shown to consumers'}>
              <Input type="password" required={!editing || !hasAuthValue} value={v.authValue} onChange={(e) => set('authValue', e.target.value)} autoComplete="off" />
            </Field>
          )}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Timeout (ms)"><Input type="number" min={100} max={120000} value={v.timeoutMs} onChange={(e) => set('timeoutMs', Number(e.target.value))} /></Field>
        <Field label="Retries" hint="Idempotent methods only"><Input type="number" min={0} max={5} value={v.retries} onChange={(e) => set('retries', Number(e.target.value))} /></Field>
        <Field label="Rate limit / min" hint="Across all consumers"><Input type="number" min={1} value={v.rateLimitPerMin} placeholder="Unlimited" onChange={(e) => set('rateLimitPerMin', e.target.value)} /></Field>
      </div>
      <div className="flex flex-wrap gap-6">
        <Toggle checked={v.strictRoutes} onChange={(x) => set('strictRoutes', x)} label="Strict routes (only declared routes)" />
        <Toggle checked={v.isPublic} onChange={(x) => set('isPublic', x)} label="Show in developer portal" />
        <Toggle checked={v.enabled} onChange={(x) => set('enabled', x)} label="Enabled" />
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" loading={loading}>{submitLabel}</Button>
      </div>
    </form>
  );
}
