// Validated categorical palette (dataviz reference instance, light mode).
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const STATUS = { good: '#008a17', warning: '#f2a600', critical: '#ec4647' };
export const AXIS = { stroke: '#94a3b8', fontSize: 11, tickLine: false, axisLine: false } as const;
export const GRID = { stroke: '#eef2f7', vertical: false } as const;

export function bucketLabel(t: number, range: string) {
  const d = new Date(t);
  if (range === '1h' || range === '24h') return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  if (range === '7d') return d.toLocaleString('en-US', { weekday: 'short', hour: '2-digit' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
