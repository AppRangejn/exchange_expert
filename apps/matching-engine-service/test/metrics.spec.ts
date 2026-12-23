import { count, renderMetrics } from '../src/monitoring/metrics';

describe('metrics', () => {
  it('prints counters and gauges in the Prometheus format', () => {
    count('test_orders_total');
    count('test_orders_total');

    const text = renderMetrics(['test_orders_total', 'test_errors_total'], { test_waiting: 3 });

    expect(text).toContain('# TYPE test_orders_total counter\ntest_orders_total 2\n');
    expect(text).toContain('test_errors_total 0\n');
    expect(text).toContain('# TYPE test_waiting gauge\ntest_waiting 3\n');
  });
});
