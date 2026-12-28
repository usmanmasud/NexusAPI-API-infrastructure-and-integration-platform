/**
 * Minimal, safe template engine for flow orchestration.
 * - "{{ path.to.value }}" as the entire string returns the raw value (objects/arrays preserved)
 * - Otherwise placeholders are interpolated as strings.
 * - Only dotted/bracket property lookup is supported: no code execution.
 * - Fallbacks: "{{ input.query.limit ?? 10 }}"
 */
const FULL = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/;
const ANY = /\{\{\s*([^{}]+?)\s*\}\}/g;
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);

export function lookup(ctx: unknown, expr: string): unknown {
  const [pathExpr, fallbackExpr] = expr.split('??').map((s) => s.trim());
  const parts = pathExpr.replace(/\[(\w+)\]/g, '.$1').split('.').filter(Boolean);
  let cur: any = ctx;
  for (const part of parts) {
    if (FORBIDDEN.has(part) || cur == null) {
      cur = undefined;
      break;
    }
    cur = cur[part];
  }
  if (cur === undefined && fallbackExpr !== undefined) {
    try {
      return JSON.parse(fallbackExpr);
    } catch {
      return fallbackExpr.replace(/^['"]|['"]$/g, '');
    }
  }
  return cur;
}

export function render(value: unknown, ctx: unknown): unknown {
  if (typeof value === 'string') {
    const full = value.match(FULL);
    if (full) return lookup(ctx, full[1]);
    return value.replace(ANY, (_, expr) => {
      const v = lookup(ctx, expr);
      if (v === undefined || v === null) return '';
      return typeof v === 'object' ? JSON.stringify(v) : String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => render(v, ctx));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = render(v, ctx);
    return out;
  }
  return value;
}
