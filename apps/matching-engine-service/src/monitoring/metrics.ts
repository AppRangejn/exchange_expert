// Counters of this instance, kept in memory: they start from 0 after a restart,
// which is what Prometheus expects from a counter.
const counters = new Map<string, number>();

export function count(name: string): void {
  counters.set(name, (counters.get(name) ?? 0) + 1);
}

// Prometheus text format; names listed here are shown even while they are 0
export function renderMetrics(counterNames: string[], gauges: Record<string, number>): string {
  const lines: string[] = [];
  for (const name of counterNames) {
    lines.push(`# TYPE ${name} counter`, `${name} ${counters.get(name) ?? 0}`);
  }
  for (const [name, value] of Object.entries(gauges)) {
    lines.push(`# TYPE ${name} gauge`, `${name} ${value}`);
  }
  return `${lines.join('\n')}\n`;
}
