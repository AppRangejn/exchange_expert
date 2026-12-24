import { ServiceUnavailableException } from '@nestjs/common';
import { MonitoringController } from '../src/monitoring/monitoring.controller';
import { TradeConsumerService } from '../src/trades/trade-consumer.service';
import { TradesController } from '../src/trades/trades.controller';
import { TradesService } from '../src/trades/trades.service';

// anybody can call these two, so calls must not add heavy queries
describe('reconciliation under many requests', () => {
  const answer = { ok: true, trades: 5 };
  let finish: () => void;
  const reconcile = jest.fn(
    () => new Promise((resolve) => (finish = () => resolve(answer))),
  );
  const trades = { reconcile } as unknown as TradesService;
  const consumer = { queueState: async () => ({ notProcessed: 0, dead: 0 }) };

  beforeEach(() => reconcile.mockClear());

  it('/status runs one check for many callers and keeps the result', async () => {
    const status = new MonitoringController(consumer as unknown as TradeConsumerService, trades);
    const calls = [status.status(), status.status(), status.status()];
    finish();
    await Promise.all(calls);
    const later = await status.status();

    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(later.reconciliation).toMatchObject(answer);
  });

  it('/status shows what it can when the queue and the database are down', async () => {
    const broken = { reconcile: async () => Promise.reject(new Error('db is down')) };
    const status = new MonitoringController(
      { queueState: async () => null } as unknown as TradeConsumerService,
      broken as unknown as TradesService,
    );

    expect(await status.status()).toEqual({ queue: null, reconciliation: null });
    expect(await status.metrics()).not.toContain('trades_in_queue');
  });

  it('/trades/reconciliation runs only one check at a time', async () => {
    const controller = new TradesController(trades);
    const first = controller.reconcile('2026-01-01');
    const same = controller.reconcile('2026-01-01');

    expect(() => controller.reconcile('2025-01-01')).toThrow(ServiceUnavailableException);
    finish();
    expect(await same).toBe(await first);
    expect(reconcile).toHaveBeenCalledTimes(1);

    const next = controller.reconcile('2025-01-01');
    finish();
    await expect(next).resolves.toBe(answer);
  });
});
