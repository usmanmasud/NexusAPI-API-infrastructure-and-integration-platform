/** Minimal Prometheus text-format metrics registry (no external dependency). */
type Labels = Record<string, string | number>;

const key = (labels: Labels) =>
  Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}="${String(v).replace(/["\\\n]/g, '_')}"`)
    .join(',');

class Counter {
  values = new Map<string, number>();
  name: string;
  help: string;
  constructor(name: string, help: string) {
    this.name = name;
    this.help = help;
  }
  inc(labels: Labels = {}, n = 1) {
    const k = key(labels);
    this.values.set(k, (this.values.get(k) ?? 0) + n);
  }
  render() {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    if (!this.values.size) lines.push(`${this.name} 0`);
    for (const [k, v] of this.values) lines.push(`${this.name}${k ? `{${k}}` : ''} ${v}`);
    return lines.join('\n');
  }
}

class Histogram {
  name: string;
  help: string;
  buckets: number[];
  series = new Map<string, { counts: number[]; sum: number; count: number }>();
  constructor(name: string, help: string, buckets: number[]) {
    this.name = name;
    this.help = help;
    this.buckets = buckets;
  }
  observe(labels: Labels, value: number) {
    const k = key(labels);
    let s = this.series.get(k);
    if (!s) {
      s = { counts: this.buckets.map(() => 0), sum: 0, count: 0 };
      this.series.set(k, s);
    }
    this.buckets.forEach((b, i) => value <= b && s!.counts[i]++);
    s.sum += value;
    s.count++;
  }
  render() {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const [k, s] of this.series) {
      const sep = k ? `${k},` : '';
      this.buckets.forEach((b, i) => lines.push(`${this.name}_bucket{${sep}le="${b}"} ${s.counts[i]}`));
      lines.push(`${this.name}_bucket{${sep}le="+Inf"} ${s.count}`);
      lines.push(`${this.name}_sum${k ? `{${k}}` : ''} ${s.sum}`);
      lines.push(`${this.name}_count${k ? `{${k}}` : ''} ${s.count}`);
    }
    return lines.join('\n');
  }
}

const gauges: { name: string; help: string; read: () => number | Record<string, number> }[] = [];

export const metrics = {
  httpRequests: new Counter('nexus_http_requests_total', 'HTTP requests handled, by plane and status class'),
  gatewayDuration: new Histogram('nexus_gateway_request_duration_ms', 'End-to-end gateway latency in milliseconds', [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]),
  gatewayRequests: new Counter('nexus_gateway_requests_total', 'Gateway requests by kind and outcome'),
  webhookDeliveries: new Counter('nexus_webhook_delivery_attempts_total', 'Webhook delivery attempts by result'),
  webhookPublished: new Counter('nexus_webhook_messages_published_total', 'Webhook messages published'),
  monitorChecks: new Counter('nexus_monitor_checks_total', 'Monitor checks by result'),
  flushedLogs: new Counter('nexus_request_logs_flushed_total', 'Request log rows written'),
  droppedLogs: new Counter('nexus_request_logs_dropped_total', 'Request log rows dropped because the buffer was full'),
  gauge(name: string, help: string, read: () => number | Record<string, number>) {
    gauges.push({ name, help, read });
  },
  render(): string {
    const out = [
      this.httpRequests, this.gatewayRequests, this.gatewayDuration, this.webhookDeliveries,
      this.webhookPublished, this.monitorChecks, this.flushedLogs, this.droppedLogs,
    ].map((m) => m.render());
    for (const g of gauges) {
      const v = g.read();
      const lines = [`# HELP ${g.name} ${g.help}`, `# TYPE ${g.name} gauge`];
      if (typeof v === 'number') lines.push(`${g.name} ${v}`);
      else for (const [k, n] of Object.entries(v)) lines.push(`${g.name}{type="${k}"} ${n}`);
      out.push(lines.join('\n'));
    }
    return out.join('\n\n') + '\n';
  },
};

metrics.gauge('process_resident_memory_bytes', 'Resident memory size', () => process.memoryUsage().rss);
metrics.gauge('process_uptime_seconds', 'Process uptime', () => Math.round(process.uptime()));
