export const fmtNumber = (n: number | null | undefined) => (n == null ? '—' : new Intl.NumberFormat('en-US').format(n));

export const fmtCompact = (n: number | null | undefined) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

export const fmtMoney = (n: number | null | undefined) =>
  n == null ? 'Custom' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: n % 1 ? 2 : 0 }).format(n);

export const fmtMs = (n: number | null | undefined) => (n == null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(2)}s` : `${Math.round(n)}ms`);

export const fmtBytes = (n: number | null | undefined) => {
  if (n == null) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i ? 1 : 0)} ${units[i]}`;
};

export const fmtDate = (ts: number | null | undefined) =>
  ts ? new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

export const fmtDateTime = (ts: number | null | undefined) =>
  ts ? new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';

export function timeAgo(ts: number | null | undefined): string {
  if (!ts) return 'never';
  const diff = Date.now() - ts;
  const future = diff < 0;
  const s = Math.abs(diff) / 1000;
  const [v, u] = s < 60 ? [s, 'second'] : s < 3600 ? [s / 60, 'minute'] : s < 86400 ? [s / 3600, 'hour'] : [s / 86400, 'day'];
  const n = Math.floor(v);
  if (u === 'second' && n < 5) return future ? 'in a moment' : 'just now';
  const label = `${n} ${u}${n === 1 ? '' : 's'}`;
  return future ? `in ${label}` : `${label} ago`;
}

export const pct = (n: number | null | undefined, digits = 1) => (n == null ? '—' : `${n.toFixed(digits)}%`);

export function statusTone(status: number | null | undefined): 'green' | 'yellow' | 'red' | 'blue' | 'gray' {
  if (!status) return 'red';
  if (status < 300) return 'green';
  if (status < 400) return 'blue';
  if (status < 500) return 'yellow';
  return 'red';
}

export function fmtDuration(ms: number | null | undefined): string {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}
