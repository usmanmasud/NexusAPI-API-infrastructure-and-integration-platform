import type { ReactNode } from 'react';

export function ChartTooltip({ active, payload, label, labelFormatter, valueFormatter }: {
  active?: boolean;
  payload?: { name: string; value: number; color: string; dataKey: string }[];
  label?: any;
  labelFormatter?: (l: any) => ReactNode;
  valueFormatter?: (v: number, key: string) => ReactNode;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg bg-white px-3 py-2 text-xs shadow-lg ring-1 ring-slate-200">
      <p className="mb-1.5 font-medium text-slate-900">{labelFormatter ? labelFormatter(label) : label}</p>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-6 py-0.5">
          <span className="flex items-center gap-1.5 text-slate-600">
            <span className="size-2 rounded-full" style={{ background: p.color }} /> {p.name}
          </span>
          <span className="font-medium text-slate-900 tabular-nums">{valueFormatter ? valueFormatter(p.value, p.dataKey) : p.value.toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}
